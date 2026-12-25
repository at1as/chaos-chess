"use strict";

const assert = require("node:assert/strict");
const {createSeededRandom} = require("./ml-data.js");
const {tally, checkPlan, unseenInputs, candidateOptions} = require("./match-pilot.js");
const {decodeGame, playMove} = require("../src/challenges.js");

function points(game) {
  if (game.status === "checkmate") return Number(game.winner === game.side);
  if (game.status === "stalemate" || game.status === "bareKings") return 0.5;
  assert.ok(["repetition", "moveLimit"].includes(game.status));
  return null;
}

// Pair games before excluding any unfinished ones. Both searches are
// deterministic, so only the hybrid can change the first move that differs.
function pairGames(games) {
  const pairs = new Map();
  for (const game of games) {
    const {mask, opening, side, seed, mode} = game;
    assert.ok(mode === "rules" || mode === "masked");
    const key = JSON.stringify([mask, opening, side, seed]);
    if (!pairs.has(key)) pairs.set(key, {});
    const pair = pairs.get(key);
    assert.ok(!pair[mode], "Duplicate game " + game.gameId);
    pair[mode] = game;
  }
  for (const pair of pairs.values()) {
    const {rules, masked} = pair;
    assert.ok(rules && masked, "Missing game in input comparison");
    const a = points(rules), b = points(masked);
    pair.delta = a === null || b === null ? null : a - b;
    if (rules.replay === masked.replay) {
      assert.equal(rules.status, masked.status);
      assert.equal(rules.winner, masked.winner);
      continue;
    }
    const left = rules.replay.split(".");
    const right = masked.replay.split(".");
    const ply = left.findIndex((move, i) => move !== right[i]);
    assert.ok(ply > rules.opening.length && ply < right.length, "Unmatched opening or premature stop");
    assert.equal(ply % 2 ? "w" : "b", rules.side, "Plain search diverged in " + rules.gameId);
    pair.first = {ply, rules: left[ply], masked: right[ply]};
  }
  return [...pairs.values()];
}

function pairedScores(pairs) {
  const matched = pairs.filter(p => p.delta !== null);
  const better = matched.filter(p => p.delta > 0).length;
  const worse = matched.filter(p => p.delta < 0).length;
  const net = matched.reduce((sum, p) => sum + p.delta, 0);
  function scores(mode) {
    const wins = matched.filter(p => points(p[mode]) === 1).length;
    const losses = matched.filter(p => points(p[mode]) === 0).length;
    return {wins, losses, draws: matched.length - wins - losses};
  }
  return {gamesPerMode: matched.length, rules: scores("rules"), masked: scores("masked"),
    better, worse, same: matched.length - better - worse,
    net, difference: matched.length ? net / matched.length : null};
}

function breakdown(pairs, settings) {
  const count = mode => tally(pairs.map(p => ({job: p[mode], summary: p[mode]})), settings);
  const rules = count("rules"), masked = count("masked");
  const matched = pairedScores(pairs);
  const completion = {both: matched.gamesPerMode, rulesOnly: rules.finished - matched.gamesPerMode,
    maskedOnly: masked.finished - matched.gamesPerMode,
    neither: pairs.length - rules.finished - masked.finished + matched.gamesPerMode};
  return {rules, masked, completion, changedLine: pairs.filter(p => p.first).length, matched};
}

// Resample whole openings. Keep all eight variants, both colours and both
// versions of the network together. Only the choice of opening varies.
function openingInterval(pairs, draws = 10000) {
  const groups = new Map();
  for (const pair of pairs) {
    const key = pair.rules.opening.join(".");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pair);
  }
  const blocks = [...groups.values()].map(pairedScores);
  const random = createSeededRandom("chaos-chess-holdout-01/match-openings");
  const values = [];
  for (let i = 0; i < draws; i++) {
    let points = 0, games = 0;
    for (let j = 0; j < blocks.length; j++) {
      const sample = blocks[Math.floor(random() * blocks.length)];
      points += sample.net;
      games += sample.gamesPerMode;
    }
    if (games) values.push(points / games);
  }
  values.sort((a, b) => a - b);
  const n = values.length;
  return {openings: blocks.length, draws, scoredDraws: n, difference95: n ?
    [values[Math.floor(n * 0.025)], values[Math.ceil(n * 0.975) - 1]] : null};
}

function compareInputs(games, settings) {
  const pairs = pairGames(games);
  const masks = [...new Set(pairs.map(p => p.rules.mask))].sort((a, b) => a - b);
  const openings = new Set(pairs.map(p => p.rules.opening.join(" ")));
  const groups = new Map();
  for (const p of pairs) {
    const key = JSON.stringify([p.rules.mask, p.rules.opening, p.rules.seed]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const complete = [];
  for (const group of groups.values()) {
    assert.deepEqual(group.map(p => p.rules.side).sort(), ["b", "w"]);
    if (group.every(p => p.delta !== null)) complete.push(...group);
  }
  return {
    ...breakdown(pairs, settings),
    bothColours: breakdown(complete, settings),
    bootstrap: openingInterval(pairs),
    byOpening: [...openings].map(opening => {
      const sameLine = p => p.rules.opening.join(" ") === opening;
      return {opening, matched: pairedScores(pairs.filter(sameLine)),
        differenceWithout: pairedScores(pairs.filter(p => !sameLine(p))).difference};
    }),
    byMask: Object.fromEntries(masks.map(mask =>
      [mask, breakdown(pairs.filter(p => p.rules.mask === mask), settings)]))
  };
}

// Count decisions with at least one legal capture of an allied piece.
// A turn with ten ways to do it still counts once. Skip prescribed moves.
function friendlyFireUsage(games) {
  const stats = () => ({turns: 0, available: 0, played: 0});
  const counts = {rules: stats(), masked: stats(), search: stats()};
  for (const {opening, side, mode, replay} of games) {
    const moves = replay.split(".");
    const game = decodeGame(moves.slice(0, opening.length + 1).join("."));
    for (const uci of moves.slice(opening.length + 1)) {
      const group = counts[game.state.turn === side ? mode : "search"];
      group.turns++;
      if (game.analysis.legalMoves.some(m => m.isFriendlyCapture)) group.available++;
      if (playMove(game, uci).move.isFriendlyCapture) group.played++;
    }
  }
  return counts;
}

// Both engines have exactly the same history at this point. Score both
// candidate moves under both input settings before the games split.
function replayChange({rules, first}, model, settings) {
  const {searchPosition} = require("../src/computer-engines.js");
  const {simpleMoveToUci} = require("./ai-common.js");
  const {matchStatus} = require("./match-play.js");
  const game = decodeGame(String(rules.mask));
  const visits = new Map();
  const active = () => matchStatus(game, visits, settings.maxPlies, settings.bareKingsDraw);
  assert.equal(active(), "active");
  for (const uci of rules.replay.split(".").slice(1, first.ply)) {
    playMove(game, uci);
    assert.equal(active(), "active");
  }
  assert.equal(game.state.turn, rules.side);
  const scores = {};
  for (const mode of ["rules", "masked"]) {
    const result = searchPosition(game.state, {...candidateOptions(model, mode), ...settings,
      positionCounts: visits, includeRootScores: true});
    assert.equal(result.depth, settings.maxDepth);
    assert.equal(result.fallback, null);
    assert.equal(simpleMoveToUci(result.move), first[mode], rules.gameId + " " + mode);
    scores[mode] = Object.fromEntries([first.rules, first.masked].map(move =>
      [move, result.rootCandidates.find(c => c.uci === move).score]));
  }
  return {gameId: rules.gameId, ...first, scores};
}

if (require.main === module) {
  const fs = require("node:fs");
  const path = require("node:path");
  const {loadModels} = require("./evaluate-variants.js");
  const report = JSON.parse(fs.readFileSync(process.argv[2] ||
    path.join(__dirname, "../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json"), "utf8"));
  const jobs = report.games.map(({status, winner, plies, replay, ...job}) => job);
  checkPlan({...report, jobs}, unseenInputs());
  assert.deepEqual(compareInputs(report.games, report.settings), report.inputComparison);
  const models = loadModels(path.join(__dirname, "../ml/experiments/friendly-fire-kamikaze-models"),
    require("../experiments/results/friendly-fire-kamikaze-v1/training.json"));
  for (const pair of pairGames(report.games)) {
    if (!pair.first) continue;
    const model = models.find(m => m.seed === pair.rules.seed);
    console.log(JSON.stringify(replayChange(pair, model, report.settings)));
  }
}

module.exports = {pairGames, pairedScores, openingInterval, compareInputs, replayChange, friendlyFireUsage};
