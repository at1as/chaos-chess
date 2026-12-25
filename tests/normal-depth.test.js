const test = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const {firstChanges, order, summarize} = require("../scripts/measure-normal-depth.js");
const {inputs, positions} = require("../scripts/measure-overhead.js");
const {wrapInputs} = require("../scripts/match-pilot.js");
const {matchStatus} = require("../scripts/match-play.js");
const {decodeGame, playMove} = require("../src/challenges.js");
const {analyzeState, applyMove, isInCheck, moveToUci} = require("../src/engine.js");
const {bareKings, expandMoveCandidates, repetitionKey} = require("../src/computer-engines.js");

test("both evaluators get the same number of first searches in every round", () => {
  for (const [count, replay] of [[96, false], [14, true]]) {
    for (let round = 0; round < 3; round++) {
      const sequence = Array.from({length: count}, (_, i) => order(i, round, replay));
      for (const [i, row] of sequence.entries()) {
        assert.deepEqual(row.slice().sort(), ["full", "sparse"]);
        assert.notEqual(row[0], order(i, round + 1, replay)[0]);
      }
      assert.equal(sequence.filter(([first]) => first === "full").length, count / 2);
    }
  }
});

test("the comparison uses median depth, including moves that stay the same at a new depth", () => {
  const trial = (depth, move = "c2c4") => ({depth, move, nodes: 230, ms: 600});
  const a = trial(1);
  const b = trial(2);
  const c = trial(3, "d2d4");
  const rows = [
    {gameId: "a", ply: 5, full: [a, a, b], sparse: [b, b, b]},
    {gameId: "b", ply: 5, full: [b, b, b], sparse: [b, c, b]},
    {gameId: "c", ply: 5, full: [c, c, c], sparse: [b, b, c]}
  ];
  const samples = rows.map(({gameId, ply}) => ({gameId, ply}));
  assert.deepEqual(summarize(rows, samples), {
    positions: 3, deeper: 1, same: 1, shallower: 1, changedMove: 1,
    full: {depths: {1: 1, 2: 1, 3: 1}, variedDepth: 1},
    sparse: {depths: {2: 3}, variedDepth: 2}
  });
  assert.throws(() => summarize(rows, samples.slice().reverse()));
  rows[0].sparse[1] = trial(2, "e2e4");
  assert.throws(() => summarize(rows, samples));
  rows[0].sparse.pop();
  assert.throws(() => summarize(rows, samples));
});

test("all timed searches use the original boards, model and Normal budget", () => {
  const {plan, rows, totals} = require("../experiments/results/friendly-fire-kamikaze-v1/normal-depth.json");
  const full = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json");
  const sparse = require("../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3-sparse.json");
  const {samples} = positions(inputs().report);
  const {moveTime, modelBlendWeight, bareKingsDraw} = wrapInputs().settings;
  assert.deepEqual(plan.limits, {moveTime, modelBlendWeight, bareKingsDraw});
  assert.equal(plan.rounds, 3);
  for (const reference of [full, sparse]) {
    assert.equal(plan.gamesSha256, reference.plan.gamesSha256);
    assert.deepEqual(plan.model, reference.plan.model);
  }
  assert.equal(plan.fullEngine, full.plan.files["src/computer-engines.js"]);
  assert.equal(plan.sparseEngine, sparse.plan.files["src/computer-engines.js"]);
  assert.deepEqual(summarize(rows, samples), totals);
  for (const [i, row] of rows.entries()) {
    const legal = expandMoveCandidates(samples[i].state).map(c => moveToUci(c.move, c.promotion));
    for (const {move, depth} of [...row.full, ...row.sparse]) {
      assert.ok(legal.includes(move));
      if (depth === 3) assert.equal(move, full.rows[i].hybrid.move);
    }
  }
});

test("the first changes replay at depths one and two, keeping plain search out of the timing sample", () => {
  const saved = require("../experiments/results/friendly-fire-kamikaze-v1/normal-first-changes.json");
  const reference = require("../experiments/results/friendly-fire-kamikaze-v1/normal-depth.json");
  const digest = file => createHash("sha256").update(fs.readFileSync(require.resolve(file))).digest("hex");
  assert.deepEqual(saved.plan, {...reference.plan,
    beforeSha256: digest("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json"),
    afterSha256: digest("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap-sparse.json")});
  const changes = firstChanges();
  assert.equal(changes.length, 15);
  assert.equal(saved.changes.length, changes.length);
  for (const [i, {gameId, ply, player, moves}] of changes.entries()) {
    const {depth1, depth2, ...row} = saved.changes[i];
    assert.deepEqual(row, {gameId, ply, player, moves});
    assert.ok(depth1[moves[0]] > depth1[moves[1]]);
    assert.ok(depth2[moves[0]] < depth2[moves[1]]);
  }
  const samples = changes.filter(c => c.player === "hybrid");
  assert.equal(samples.length, 14);
  assert.deepEqual(summarize(saved.rows, samples), saved.totals);
  for (const [i, row] of saved.rows.entries()) {
    const {state, moves} = samples[i];
    const legal = expandMoveCandidates(state).map(c => moveToUci(c.move, c.promotion));
    for (const {move, depth} of [...row.full, ...row.sparse]) {
      assert.ok(legal.includes(move));
      if (depth === 1 || depth === 2) assert.equal(move, moves[depth - 1]);
    }
  }
});

test("only three of the 25 mates could still be avoided on the loser's last turn", () => {
  const before = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json");
  const after = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap-sparse.json");
  function escapes({games, settings}) {
    const found = {};
    for (const {gameId, status, replay} of games) {
      if (status !== "checkmate") continue;
      const [mask, ...moves] = replay.split(".");
      const game = decodeGame(mask);
      const visits = new Map();
      matchStatus(game, visits, settings.maxPlies);
      for (const move of moves.slice(0, -2)) {
        playMove(game, move);
        assert.equal(matchStatus(game, visits, settings.maxPlies), "active");
      }
      const choices = expandMoveCandidates(game.state);
      const safe = choices.filter(({move, promotion}) => {
        const next = applyMove(game.state, move, promotion);
        const analysis = analyzeState(next);
        if (analysis.status !== "active" || bareKings(next) || visits.get(repetitionKey(next, analysis)) >= 2) return true;
        return !expandMoveCandidates(next).some(reply => {
          const end = applyMove(next, reply.move, reply.promotion);
          return isInCheck(end, end.turn) && analyzeState(end).status === "checkmate";
        });
      });
      if (safe.length) found[gameId] = [safe.length, choices.length];
    }
    return found;
  }
  assert.deepEqual(escapes(before), {"d2d4-18-55-rules-b": [12, 39]});
  assert.deepEqual(escapes(after), {"g1f3-18-55-rules-b": [1, 41], "d2d4-18-55-rules-b": [37, 40]});
});
