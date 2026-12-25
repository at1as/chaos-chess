#!/usr/bin/env node
"use strict";

// Timed games take different paths. Give both evaluators the same history
// and the same search code, and change only how the network makes a prediction.
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {performance} = require("node:perf_hooks");
const {ChessGame} = require("../src/engine.js");
const {playMove, rulesFor} = require("../src/challenges.js");
const {searchPosition, createValueModelEvaluator} = require("../src/computer-engines.js");
const {simpleMoveToUci} = require("./ai-common.js");
const {matchStatus} = require("./match-play.js");
const {inputs, positions, source} = require("./measure-overhead.js");
const {median} = require("./report-overhead.js");
const {wrapInputs} = require("./match-pilot.js");
const full = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json");
const sparse = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3-sparse.json");

const root = path.resolve(__dirname, "..");
const previous = path.join(root, "ml/experiments/full-vector");
const results = path.join(__dirname, "../experiments/results/friendly-fire-kamikaze-v1");
const beforeGames = path.join(results, "normal-wrap.json");
const afterGames = path.join(results, "normal-wrap-sparse.json");
const sha = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const rounds = 3;

function evaluators(model, all) {
  // Check the archived sources before loading the original evaluator.
  for (const name of ["src/engine.js", "src/position-encoder.js", "src/computer-engines.js"]) {
    assert.equal(sha(path.join(root, name)), sparse.plan.files[name], name);
    assert.equal(sha(path.join(previous, name)), full.plan.files[name], name);
  }
  // The move encoder is required at module load but unused by the value network.
  assert.equal(sha(path.join(previous, "src/move-encoder.js")), sha(path.join(root, "src/move-encoder.js")));
  const weights = path.join(root, "ml/experiments/friendly-fire-kamikaze-models", model.file);
  assert.equal(sha(weights), model.sha256);
  const spec = JSON.parse(fs.readFileSync(weights, "utf8"));
  const before = require(path.join(previous, "src/computer-engines.js"));
  const predict = {full: before.createValueModelEvaluator(spec), sparse: createValueModelEvaluator(spec)};
  for (const {state} of all) {
    assert.equal(predict.full(state, state.turn), predict.sparse(state, state.turn));
  }
  return predict;
}

function trial(sample, leafEvaluator, limits) {
  const options = {...limits, leafEvaluator, positionCounts: sample.visits};
  const start = performance.now();
  const result = searchPosition(sample.state, options);
  const ms = performance.now() - start;
  return {depth: result.depth, move: simpleMoveToUci(result.move), nodes: result.nodes,
    ms: Number(ms.toFixed(3))};
}

function order(index, round, replay = false) {
  // Keep adjacent White and Black turns together in the 96-board sample.
  const group = replay ? index : Math.floor(index / 2);
  return (group + round) % 2 ? ["sparse", "full"] : ["full", "sparse"];
}

function summarize(rows, samples) {
  assert.equal(rows.length, samples.length);
  const totals = {positions: rows.length, deeper: 0, same: 0, shallower: 0, changedMove: 0};
  const stats = () => ({depths: {}, variedDepth: 0});
  totals.full = stats();
  totals.sparse = stats();
  for (const [index, row] of rows.entries()) {
    assert.equal(row.gameId, samples[index].gameId);
    assert.equal(row.ply, samples[index].ply);
    const moves = new Map();
    const depths = {};
    for (const mode of ["full", "sparse"]) {
      assert.equal(row[mode].length, rounds);
      for (const {depth, move, nodes, ms} of row[mode]) {
        assert.ok(Number.isInteger(depth) && depth >= 0 && depth <= 4);
        assert.ok(Number.isInteger(nodes) && nodes > 0 && Number.isFinite(ms) && ms > 0);
        assert.match(move, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
        // At a given completed depth both versions must choose the same move.
        if (moves.has(depth)) assert.equal(move, moves.get(depth));
        moves.set(depth, move);
      }
      const values = row[mode].map(t => t.depth);
      const depth = median(values);
      depths[mode] = depth;
      const counts = totals[mode].depths;
      counts[depth] = (counts[depth] || 0) + 1;
      if (new Set(values).size > 1) totals[mode].variedDepth++;
    }
    if (depths.sparse > depths.full) totals.deeper++;
    else if (depths.sparse < depths.full) totals.shallower++;
    else totals.same++;
    if (moves.get(depths.full) !== moves.get(depths.sparse)) totals.changedMove++;
  }
  return totals;
}

// Keep these selected positions separate from the 96 chosen before the games.
function firstChanges() {
  const before = require(beforeGames);
  const after = require(afterGames);
  const changes = [];
  for (const [i, a] of before.games.entries()) {
    const b = after.games[i];
    assert.equal(a.gameId, b.gameId);
    if (a.replay === b.replay) continue;
    const left = a.replay.split(".").slice(1);
    const right = b.replay.split(".").slice(1);
    const index = left.findIndex((move, j) => move !== right[j]);
    assert.ok(index >= a.opening.length && index < right.length);
    const game = new ChessGame(rulesFor(a.mask));
    const visits = new Map();
    for (let j = 0; j <= index; j++) {
      assert.equal(matchStatus(game, visits, before.settings.maxPlies), "active");
      if (j < index) playMove(game, left[j]);
    }
    changes.push({gameId: a.gameId, ply: index + 1, player: game.state.turn === a.side ? "hybrid" : "search",
      state: game.state, visits, moves: [left[index], right[index]]});
  }
  return changes;
}

// Reproduce the two depths seen in the logs without a clock. Save the
// scores of both moves, including the move that lost out at each depth.
function replayChange({gameId, ply, player, state, visits, moves}, predict, limits) {
  const row = {gameId, ply, player, moves};
  for (const maxDepth of [1, 2]) {
    const options = {maxDepth, positionCounts: visits, bareKingsDraw: limits.bareKingsDraw, includeRootScores: true};
    const search = leafEvaluator => searchPosition(state, player === "hybrid"
      ? {...options, leafEvaluator, modelBlendWeight: limits.modelBlendWeight} : options);
    const result = search(predict.sparse);
    if (player === "hybrid") assert.deepEqual(result, search(predict.full));
    assert.equal(result.depth, maxDepth);
    assert.equal(simpleMoveToUci(result.move), moves[maxDepth - 1]);
    row["depth" + maxDepth] = Object.fromEntries(moves.map(move =>
      [move, result.rootCandidates.find(c => c.uci === move).score]));
  }
  return row;
}

function run() {
  const replay = process.argv[2] === "--replay";
  assert.equal(process.argv.length, replay ? 3 : 2, "Usage: node scripts/measure-normal-depth.js [--replay]");
  const {report, model} = inputs();
  const {all, samples: boards} = positions(report);
  const {moveTime, modelBlendWeight, bareKingsDraw} = wrapInputs().settings;
  const limits = {moveTime, modelBlendWeight, bareKingsDraw};
  assert.equal(sha(source), full.plan.gamesSha256);
  assert.equal(sha(source), sparse.plan.gamesSha256);
  assert.deepEqual(model, full.plan.model);
  assert.deepEqual(model, sparse.plan.model);
  const predict = evaluators(model, all);
  const plan = {gamesSha256: sha(source), model, limits, rounds, node: process.version, cpu: os.cpus()[0].model,
    fullEngine: full.plan.files["src/computer-engines.js"], sparseEngine: sparse.plan.files["src/computer-engines.js"]};
  const changes = replay ? firstChanges() : [];
  const samples = replay ? changes.filter(c => c.player === "hybrid") : boards;
  const output = {plan};
  if (replay) {
    plan.beforeSha256 = sha(beforeGames);
    plan.afterSha256 = sha(afterGames);
    output.changes = changes.map(change => replayChange(change, predict, limits));
  }
  for (const mode of ["full", "sparse"]) trial(samples[0], predict[mode], limits);
  const rows = [];
  for (const [index, sample] of samples.entries()) {
    const row = {gameId: sample.gameId, ply: sample.ply, full: [], sparse: []};
    for (let round = 0; round < rounds; round++) {
      for (const mode of order(index, round, replay)) row[mode].push(trial(sample, predict[mode], limits));
    }
    rows.push(row);
    if (rows.length % 12 === 0) console.error(rows.length + "/" + samples.length, "boards");
  }
  output.totals = summarize(rows, samples);
  const header = JSON.stringify(output, null, 2).slice(0, -2);
  console.log(header + ',\n  "rows": [\n' + rows.map(r => "    " + JSON.stringify(r)).join(",\n") + "\n  ]\n}");
}

if (require.main === module) run();
module.exports = {firstChanges, order, summarize};
