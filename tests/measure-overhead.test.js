const test = require("node:test");
const assert = require("node:assert/strict");
const {ChessGame} = require("../src/engine.js");
const {createValueModelEvaluator} = require("../src/computer-engines.js");
const {playMove, rulesFor} = require("../src/challenges.js");
const {matchStatus} = require("../scripts/match-play.js");
const {inputs, positions, order, measure, verifyRow} = require("../scripts/measure-overhead.js");
const {summarize, median, report, format} = require("../scripts/report-overhead.js");

test("the browser model gives identical sparse and dense scores for every turn of the 16 games", () => {
  const spec = require("../assets/models/variant-ml-hybrid-v1.json");
  const {hiddenWeights, hiddenBiases, outputWeights, outputBias} = spec.model;
  // The general dense evaluator takes a list of layers. Give it exactly
  // the same one hidden layer as the sparse position evaluator.
  const dense = createValueModelEvaluator({...spec, model: {
    modelType: "dense", layerWeights: [hiddenWeights], layerBiases: [hiddenBiases], outputWeights, outputBias
  }});
  const sparse = createValueModelEvaluator(spec);
  const {all} = positions(inputs().report);
  for (const {state} of all) {
    for (const side of ["w", "b"]) assert.equal(sparse(state, side), dense(state, side));
  }
});

test("six distinct positions per game restore the board, side and full repetition history", () => {
  const {report} = inputs();
  const {all, samples} = positions(report);
  assert.equal(all.length, 1521);
  assert.equal(samples.length, 96);
  for (const row of report.games) {
    const selected = samples.filter(sample => sample.gameId === row.gameId);
    assert.equal(selected.length, 6);
    assert.equal(selected.filter(s => s.state.turn === "w").length, 3);
    assert.equal(selected.filter(s => s.original === "hybrid").length, 3);
    const game = new ChessGame(rulesFor(row.mask));
    const visits = new Map();
    for (const [i, uci] of row.replay.split(".").slice(1).entries()) {
      assert.equal(matchStatus(game, visits, 240), "active");
      const sample = selected.find(s => s.ply === i + 1);
      if (sample) {
        assert.deepEqual(sample.state, game.state);
        assert.deepEqual(sample.visits, visits);
        assert.equal(sample.move, uci);
      }
      playMove(game, uci);
    }
  }
});

test("each player goes first, second and third once on every board", () => {
  const modes = ["control", "hybrid", "search"];
  for (let i = 0; i < 6; i++) {
    const rounds = [0, 1, 2].map(round => order(i, round));
    for (let j = 0; j < 3; j++) {
      assert.deepEqual(rounds[j].slice().sort(), modes);
      assert.deepEqual(rounds.map(round => round[j]).sort(), modes);
    }
  }
});

test("zero weight incurs inference work and preserves the exact search result", () => {
  const game = new ChessGame(rulesFor(22));
  const visits = new Map();
  matchStatus(game, visits, 240);
  const sample = {gameId: "test", ply: 1, state: game.state, visits, original: "search"};
  const settings = {maxDepth: 1, modelBlendWeight: 0.1, bareKingsDraw: true};
  let calls = 0;
  const row = measure(sample, 0, settings, () => { calls++; return 200; });
  assert.ok(row.control.calls > 0);
  assert.equal(calls, 3 * (row.control.calls + row.hybrid.calls));
  sample.move = row.search.move;
  verifyRow(row, sample);
  for (const change of [{move: "x"}, {nodes: 0}, {score: row.control.score + 1}, {ms: [1, 2, NaN]}]) {
    assert.throws(() => verifyRow({...row, control: {...row.control, ...change}}, sample));
  }
  assert.throws(() => verifyRow(row, {...sample, move: "x"}));
});

test("the typical slowdown and the slowdown over all positions weight long searches differently", () => {
  const mode = (ms, move = "g1f3") => ({ms: [ms, ms * 10, ms], nodes: 5, calls: 1, move});
  const rows = [10, 20, 500].map(ms => ({search: mode(ms), control: mode(ms * 2),
    hybrid: ms === 500 ? mode(750, "b1c3") : mode(ms * 3)}));
  const {control, hybrid} = summarize(rows);
  assert.equal(median([3, 1, 2, 4]), 2.5);
  assert.equal(control.totalRatio, 2);
  assert.equal(hybrid.medianRatio, 3);
  assert.equal(hybrid.totalRatio, 1.5849);
  assert.equal(hybrid.changedMoves, 1);
  assert.equal(hybrid.over600msOnlyWithModel, 1);
});

test("the recorded overhead report recomputes from all three timings on all 96 boards", () => {
  const saved = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json");
  assert.deepEqual(report(saved), saved);
  assert.deepEqual(JSON.parse(format(saved)), saved);
  assert.equal(saved.totals.positions, 96);
  assert.equal(saved.totals.search.nodes, saved.totals.control.nodes);
  assert.equal(saved.totals.control.changedMoves, 0);
  assert.ok(saved.rows.every(row => row.control.calls > 0 && row.hybrid.calls > 0));
  assert.equal(saved.features.width, 842);
  for (const group of saved.byThird) assert.equal(group.positions, 32);
  for (const group of Object.values(saved.byMask)) assert.equal(group.positions, 48);
});

test("the sparse run preserves every fixed-depth move, score, node count and network call count", () => {
  const dense = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json");
  const sparse = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3-sparse.json");
  assert.equal(sparse.plan.inference, "sparse");
  assert.deepEqual(report(sparse), sparse);
  for (const key of ["gamesSha256", "model", "settings", "perGame", "rounds"]) {
    assert.deepEqual(sparse.plan[key], dense.plan[key]);
  }
  const withoutTimes = ({ms, ...result}) => result;
  for (const [i, row] of sparse.rows.entries()) {
    const previous = dense.rows[i];
    assert.equal(row.gameId, previous.gameId);
    assert.equal(row.ply, previous.ply);
    for (const mode of ["search", "control", "hybrid"]) {
      assert.deepEqual(withoutTimes(row[mode]), withoutTimes(previous[mode]));
    }
  }
});
