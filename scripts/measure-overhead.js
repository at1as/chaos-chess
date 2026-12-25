#!/usr/bin/env node
"use strict";

// Use the saved depth-three games as inputs. Never time two searches at once.
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {performance} = require("node:perf_hooks");
const {ChessGame} = require("../src/engine.js");
const {playMove, rulesFor} = require("../src/challenges.js");
const {createValueModelEvaluator, repetitionKey, scoreHeuristicState, searchPosition} = require("../src/computer-engines.js");
const {encodeActiveStateIndices} = require("../src/position-encoder.js");
const {simpleMoveToUci} = require("./ai-common.js");
const {checkPlan, inputsForPlan} = require("./match-pilot.js");
const {matchStatus} = require("./match-play.js");

const root = path.resolve(__dirname, "..");
const source = path.join(root, "experiments/results/friendly-fire-kamikaze-v1/depth3-wrap.json");
const output = path.join(root, "ml/experiments/overhead-depth3-sparse");
const digest = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const modes = ["search", "control", "hybrid"];
const perGame = 6;

function inputs() {
  const report = require(source);
  const input = inputsForPlan(report);
  const jobs = report.games.map(({status, winner, plies, replay, ...job}) => job);
  checkPlan({...report, jobs}, input);
  assert.equal(report.settings.maxDepth, 3);
  const model = report.models.find(m => m.file === "rules-55.json");
  assert.ok(model && jobs.every(j => j.seed === 55 && j.mode === "rules"));
  return {report, model};
}

function positions(report) {
  const all = [];
  const samples = [];
  const unique = new Set();
  for (const [index, row] of report.games.entries()) {
    const [mask, ...moves] = row.replay.split(".");
    assert.equal(Number(mask), row.mask);
    assert.deepEqual(moves.slice(0, row.opening.length), row.opening);
    assert.equal(moves.length, row.plies);
    const game = new ChessGame(rulesFor(row.mask));
    const visits = new Map();
    const status = () => matchStatus(game, visits, report.settings.maxPlies, report.settings.bareKingsDraw);
    // Take the full move at each sixth's midpoint. Alternate which side
    // plays so that each game contributes three White and three Black turns.
    const count = moves.length - row.opening.length;
    const selected = new Set();
    for (let i = 0; i < perGame; i++) {
      const offset = Math.floor((i + 0.5) * count / perGame);
      selected.add(row.opening.length + offset - offset % 2 + (i + index) % 2);
    }
    for (const [i, move] of moves.entries()) {
      assert.equal(status(), "active");
      if (i >= row.opening.length) {
        const {state, analysis} = game;
        all.push({state, analysis});
        if (selected.has(i)) {
          unique.add(repetitionKey(state, analysis));
          samples.push({gameId: row.gameId, ply: i + 1, state, visits: new Map(visits),
            original: state.turn === row.side ? "hybrid" : "search", move});
        }
      }
      playMove(game, move);
    }
    assert.equal(status(), row.status);
    assert.equal(game.analysis.winner, row.winner);
  }
  assert.equal(samples.length, report.games.length * perGame);
  assert.equal(unique.size, samples.length);
  return {all, samples};
}

// Rotate the first search through all three modes, reversing the order on
// alternate boards. Every mode goes first, second and last once per board.
function order(index, round) {
  const sequence = index % 2 ? modes.slice().reverse() : modes;
  const start = (Math.floor(index / 2) + round) % modes.length;
  return sequence.slice(start).concat(sequence.slice(0, start));
}

function trial(sample, settings, predict, mode) {
  let calls = 0;
  const options = {positionCounts: sample.visits, bareKingsDraw: settings.bareKingsDraw,
    moveTime: 0, maxDepth: settings.maxDepth};
  if (mode !== "search") {
    // evaluateLeafState calls the network even when the blend is zero.
    options.modelBlendWeight = mode === "control" ? 0 : settings.modelBlendWeight;
    options.leafEvaluator = (state, side) => {
      calls++;
      return predict(state, side);
    };
  }
  const start = performance.now();
  const result = searchPosition(sample.state, options);
  const ms = performance.now() - start;
  assert.equal(result.depth, settings.maxDepth);
  assert.equal(result.fallback, null);
  return {move: simpleMoveToUci(result.move), score: result.score, nodes: result.nodes, calls, ms};
}

function measure(sample, index, settings, predict) {
  const row = {gameId: sample.gameId, ply: sample.ply};
  for (let round = 0; round < modes.length; round++) {
    for (const mode of order(index, round)) {
      const {ms, ...result} = trial(sample, settings, predict, mode);
      if (!row[mode]) row[mode] = {...result, ms: []};
      const {ms: timings, ...first} = row[mode];
      assert.deepEqual(result, first);
      timings.push(ms);
    }
  }
  return row;
}

function verifyRow(row, sample) {
  assert.equal(row.gameId, sample.gameId);
  assert.equal(row.ply, sample.ply);
  assert.equal(row[sample.original].move, sample.move);
  for (const mode of modes) {
    const {ms, score, nodes, calls} = row[mode];
    assert.ok(Number.isFinite(score) && Number.isInteger(nodes) && nodes > 0);
    assert.ok(Number.isInteger(calls) && calls >= 0 && calls <= nodes);
    assert.equal(ms.length, modes.length);
    assert.ok(ms.every(t => Number.isFinite(t) && t > 0));
  }
  assert.equal(row.search.calls, 0);
  for (const key of ["move", "score", "nodes"]) assert.equal(row.search[key], row.control[key]);
}

// Batch the cheap operations so the timer itself doesn't dominate them.
function evaluateAll(all, predict) {
  const encoding = {encoding: "canonical"};
  const operations = {
    heuristic: ({state, analysis}) => scoreHeuristicState(state, state.turn, analysis),
    encode: ({state}) => encodeActiveStateIndices(state, encoding).length,
    network: ({state}) => predict(state, state.turn)
  };
  const times = {heuristic: [], encode: [], network: []};
  for (let round = -2; round < 6; round++) {
    const keys = Object.keys(operations);
    if (round % 2) keys.reverse();
    for (const key of keys) {
      const evaluate = operations[key];
      let sum = 0;
      const start = performance.now();
      for (const position of all) sum += evaluate(position);
      const ms = performance.now() - start;
      assert.ok(Number.isFinite(sum));
      if (round >= 0) times[key].push(ms);
    }
  }
  return {positions: all.length, batchMs: times};
}

function write(file, data) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
}

function run(dir) {
  const {report, model} = inputs();
  const {samples, all} = positions(report);
  const weights = path.join(root, "ml/experiments/friendly-fire-kamikaze-models", model.file);
  assert.equal(digest(weights), model.sha256);
  const spec = JSON.parse(fs.readFileSync(weights, "utf8"));
  assert.equal(spec.trainingConfig.featureEncoding, "canonical");
  const predict = createValueModelEvaluator(spec);
  const files = ["scripts/measure-overhead.js", "scripts/match-pilot.js", "scripts/match-play.js",
    "scripts/ai-common.js", "src/engine.js", "src/challenges.js", "src/computer-engines.js", "src/position-encoder.js"];
  const plan = {gamesSha256: digest(source), model, inference: "sparse", node: process.version, platform: process.platform,
    arch: process.arch, cpu: os.cpus()[0].model, settings: report.settings, perGame, rounds: modes.length,
    files: Object.fromEntries(files.map(file => [file, digest(path.join(root, file))]))};
  fs.mkdirSync(dir, {recursive: true});
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const planFile = path.join(dir, "plan.json");
  if (!fs.readdirSync(dir).length) write(planFile, plan);
  assert.deepEqual(read(planFile), plan, "Cannot mix runs with different code, inputs or hardware");
  const batchFile = path.join(dir, "evaluation.json");
  if (!fs.existsSync(batchFile)) write(batchFile, evaluateAll(all, predict));
  const rows = [];
  let warmed = false;
  for (const [i, sample] of samples.entries()) {
    const file = path.join(dir, sample.gameId + "-" + sample.ply + ".json");
    if (!fs.existsSync(file)) {
      const {bavail, bsize} = fs.statfsSync(dir);
      if (bavail * bsize < 5 * 2 ** 30) throw new Error("Less than 5 GiB free");
      if (!warmed) {
        for (const mode of modes) trial(samples[0], report.settings, predict, mode);
        warmed = true;
      }
      const row = measure(sample, i, report.settings, predict);
      verifyRow(row, sample);
      write(file, row);
    }
    const saved = read(file);
    verifyRow(saved, sample);
    rows.push(saved);
    if (rows.length % perGame === 0) {
      console.log(new Date().toISOString(), rows.length + "/" + samples.length, sample.gameId,
        "peak", Math.ceil(process.resourceUsage().maxRSS / 1024), "MiB");
    }
  }
  assert.ok(rows.some(row => row.control.calls > 0 && row.hybrid.calls > 0));
  write(path.join(dir, "measurements.json"), {plan, evaluations: read(batchFile), rows});
}

if (require.main === module) run(process.argv[2] || output);
module.exports = {source, output, inputs, positions, order, measure, verifyRow};
