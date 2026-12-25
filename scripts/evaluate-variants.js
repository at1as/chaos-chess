#!/usr/bin/env node
"use strict";

// Score the exported networks with the same encoder, clamp and evaluator as the game.
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {isDeepStrictEqual} = require("node:util");
const {decodeGame, rulesFor} = require("../src/challenges.js");
const {evaluateState, createValueModelEvaluator} = require("../src/computer-engines.js");
const {createSeededRandom, normalizeSearchScore, rulesKeyFromRules} = require("./ml-data.js");

const root = path.resolve(__dirname, "..");
const data = path.join(root, "ml/experiments/friendly-fire-kamikaze");
const checksums = fs.readFileSync(path.join(root, "experiments/friendly-fire-kamikaze.sha256"), "utf8");
const methods = ["mean", "heuristic", "blind", "masked", "rules"];
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function checked(file, digest) {
  const bytes = fs.readFileSync(file);
  if (sha(bytes) !== digest) throw new Error("Checksum mismatch for " + file);
  return bytes.toString("utf8");
}

function* rows(split) {
  const file = path.join(data, split + ".jsonl");
  const line = checksums.split("\n").find(s => s.endsWith("/" + split + ".jsonl"));
  const text = checked(file, line.split(" ")[0]);
  for (const row of text.trimEnd().split("\n")) yield JSON.parse(row);
}

function loadModels(dir, training) {
  if (training.dataset !== sha(checksums)) throw new Error("Wrong dataset for these models");
  const pairs = new Map();
  for (const run of training.runs) {
    const {mode, seed, bestEpoch, epochs} = run.config;
    const spec = JSON.parse(checked(path.join(dir, run.file), run.sha256));
    if (!isDeepStrictEqual(spec.trainingConfig, run.config) ||
        !["rules", "blind"].includes(mode) || run.validationMse.length !== epochs ||
        bestEpoch !== 1 + run.validationMse.indexOf(Math.min(...run.validationMse))) {
      throw new Error("Unexpected checkpoint for " + run.file);
    }
    if (mode === "blind" && spec.model.hiddenWeights.some(row => row.slice(-5).some(Boolean))) {
      throw new Error("Control model still uses rule inputs");
    }
    if (!pairs.has(seed)) pairs.set(seed, {seed});
    const pair = pairs.get(seed);
    if (pair[mode]) throw new Error("Duplicate model for seed " + seed);
    pair[mode] = createValueModelEvaluator(spec);
  }
  if (!pairs.size || [...pairs.values()].some(p => !p.rules || !p.blind)) {
    throw new Error("Expected a rules model and a control for each seed");
  }
  return [...pairs.values()];
}

function predictions(state, pair, mean, heuristic) {
  const side = state.turn;
  return {
    mean, heuristic,
    blind: normalizeSearchScore(pair.blind(state, side)),
    masked: normalizeSearchScore(pair.rules({...state, rules: rulesFor(0)}, side)),
    rules: normalizeSearchScore(pair.rules(state, side))
  };
}

function emptyScores() {
  return Object.fromEntries(methods.map(key => [key, 0]));
}

function scoreGames(split, games, pairs, mean) {
  const scores = new Map();
  let previous, replay;
  for (const row of rows(split)) {
    const {gameId, ply} = row.source;
    const game = games.get(gameId);
    if (!game || game.split !== split) throw new Error("Unexpected game in " + split);
    if (previous !== game) {
      if (scores.has(gameId)) throw new Error("Expected consecutive rows for " + gameId);
      previous = game;
      replay = decodeGame(game.replay);
      scores.set(gameId, {mask: game.mask, positions: 0, squared: pairs.map(emptyScores)});
    }
    const state = replay.history[ply].state;
    const heuristic = normalizeSearchScore(evaluateState(state, state.turn));
    const result = scores.get(gameId);
    result.positions++;
    for (const [i, pair] of pairs.entries()) {
      const values = predictions(state, pair, mean, heuristic);
      for (const method of methods) {
        if (!Number.isFinite(values[method])) throw new Error("Invalid " + method + " score");
        result.squared[i][method] += (values[method] - row.targetValue) ** 2;
      }
    }
  }
  return [...scores.values()];
}

// Pool squared errors across positions and seeds, not predictions across models.
function summarize(games, seedIndex) {
  const sums = emptyScores();
  let positions = 0;
  for (const game of games) {
    positions += game.positions;
    const runs = seedIndex === undefined ? game.squared : [game.squared[seedIndex]];
    for (const run of runs) {
      for (const key of methods) sums[key] += run[key] / runs.length;
    }
  }
  if (!positions) throw new Error("No test positions");
  for (const key of methods) sums[key] = Math.sqrt(sums[key] / positions);
  return {games: games.length, positions, rmse: sums};
}

// Each draw keeps every ply of a game and every model's prediction together.
function pairedIntervals(groups, draws = 2000) {
  const random = createSeededRandom("chaos-chess-holdout-01/bootstrap");
  const deltas = {blind: [], masked: [], heuristic: []};
  for (let i = 0; i < draws; i++) {
    const sample = groups.flatMap(group => group.map(() => group[Math.floor(random() * group.length)]));
    const {rmse} = summarize(sample);
    for (const key of Object.keys(deltas)) deltas[key].push(rmse.rules - rmse[key]);
  }
  for (const values of Object.values(deltas)) values.sort((a, b) => a - b);
  return Object.fromEntries(Object.entries(deltas).map(([name, values]) =>
    [name, [values[Math.floor(draws * 0.025)], values[Math.ceil(draws * 0.975) - 1]]]));
}

function evaluate(dir) {
  const training = JSON.parse(fs.readFileSync(path.join(dir, "training.json"), "utf8"));
  const pairs = loadModels(dir, training);
  const games = new Map();
  for (const game of rows("games")) games.set(game.gameId, game);
  // Check the Python to JavaScript export, perspective and scaling before scoring either test.
  const validation = scoreGames("validation", games, pairs, training.trainingMean);
  for (const run of training.runs) {
    const {seed, mode, bestEpoch} = run.config;
    const rmse = summarize(validation, pairs.findIndex(pair => pair.seed === seed)).rmse[mode];
    if (Math.abs(rmse ** 2 - run.validationMse[bestEpoch - 1]) > 1e-6) {
      throw new Error("JavaScript validation loss differs from PyTorch for " + run.file);
    }
  }
  console.log("Verified JavaScript validation scores for", training.runs.length, "models");
  const results = {};
  for (const split of ["familiar", "unseen"]) {
    const scores = scoreGames(split, games, pairs, training.trainingMean);
    const masks = [...new Set(scores.map(game => game.mask))];
    const groups = masks.map(mask => scores.filter(game => game.mask === mask));
    results[split] = {
      ...summarize(scores),
      rulesMinusBaseline95: pairedIntervals(groups),
      bySeed: pairs.map(({seed}, index) => ({seed, ...summarize(scores, index).rmse})),
      byVariant: groups.map((group, i) => ({
        mask: masks[i], rulesKey: rulesKeyFromRules(rulesFor(masks[i])), ...summarize(group)
      }))
    };
    const {positions, rmse} = results[split];
    console.log(split, positions, rmse);
  }
  fs.writeFileSync(path.join(dir, "evaluation.json"), JSON.stringify(results, null, 2) + "\n");
}

if (require.main === module) evaluate(process.argv[2] || data + "-models");

module.exports = {loadModels, predictions, summarize, pairedIntervals};
