"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {ChessGame, analyzeState, moveToUci} = require("../src/engine.js");
const {expandMoveCandidates, searchPosition} = require("../src/computer-engines.js");
const {playMove} = require("../src/challenges.js");
const {encodeCanonicalStateVector} = require("../src/position-encoder.js");
const {simpleMoveToUci} = require("../scripts/ai-common.js");
const {candidateOptions} = require("../scripts/match-pilot.js");
const {provePair, verifySuite} = require("../scripts/tactical-positions.js");
const {scores, staticSummary, summaries} = require("../scripts/evaluate-tactics.js");
const pairs = require("../experiments/friendly-fire-tactics.json");
const report = require("../experiments/results/friendly-fire-kamikaze-v1/tactics.json");
const {unseen} = require("../experiments/results/friendly-fire-kamikaze-v1/evaluation.json");
const {runs} = require("../experiments/results/friendly-fire-kamikaze-v1/training.json");

test("every held-out variant gets both tactics and both colours equally often", () => {
  assert.equal(pairs.length, 128);
  for (const {mask} of unseen.byVariant) {
    for (const family of ["king", "rook"]) {
      for (const turn of ["w", "b"]) {
        assert.equal(pairs.filter(p => p.mask === mask && p.family === family && p.turn === turn).length, 4);
      }
    }
  }
});

test("every archived solution is unique within two moves and covers all replies", () => {
  assert.equal(report.positionsSha256, createHash("sha256").update(JSON.stringify(pairs)).digest("hex"));
  assert.deepEqual(report.models, Object.fromEntries(runs.map(r => [r.file, r.sha256])));
  assert.deepEqual(report.checked, {train: 77558, validation: 7905});
  const {verified, keys} = verifySuite(pairs);
  assert.equal(keys.size, 6 * pairs.length);
  assert.equal(report.uniqueBoards, keys.size);
  verified.forEach(({pair, win, loss}, i) => {
    const row = report.rows[i];
    assert.equal(row.id, pair.id);
    for (const [kind, board] of Object.entries({win, loss})) {
      assert.deepEqual(row[kind].proof, board.proof);
      const legal = expandMoveCandidates(board.state).map(c => moveToUci(c.move, c.promotion));
      for (const move of Object.values(row[kind].played)) assert.ok(legal.includes(move));
    }
  });
  assert.deepEqual(summaries(report.rows), report.summary);
});

test("the same bishop capture can open the file for mate or get White mated", () => {
  const pair = pairs.find(p => p.id === "rook-3-3");
  const {win, loss} = provePair(pair);
  function line(state, moves) {
    const game = new ChessGame(state.rules);
    game.state = state;
    game.analysis = analyzeState(state);
    for (const move of moves) playMove(game, move);
    assert.equal(game.analysis.status, "checkmate");
    return game.analysis.winner;
  }
  assert.equal(line(win.state, ["a6b7", "e1b4", "h7b7"]), "w");
  assert.equal(line(loss.state, ["a6b7", "e1b4"]), "b");
  assert.equal(line(loss.state, ["h7c7", "b8a7", "b7b8q"]), "w");
  for (const [board, answer] of [[win, pair.capture], [loss, pair.other]]) {
    const result = searchPosition(board.state, {maxDepth: 3, moveTime: 0});
    assert.equal(result.depth, 3);
    assert.equal(simpleMoveToUci(result.move), answer);
  }
  assert.throws(() => provePair({...pair, pieces: pair.pieces.replace(" bpa4", "")}), /Odd material/);
  assert.throws(() => provePair({...pair, pieces: pair.pieces.replace("bpa4", "bpb3")}), /Crossed pawns/);
  assert.throws(() => provePair({...pair, win: pair.loss, loss: pair.win}), /Expected mate/);
  assert.throws(() => provePair({...pair, capture: pair.other}), /own pawn/);
});

test("both post-move scores use the mover's perspective and only the network loses the flags", () => {
  for (const pair of pairs.slice(0, 2)) {
    const board = provePair(pair).win;
    const seen = [];
    const model = {rules(s, side) {
      assert.equal(side, pair.turn);
      assert.notEqual(side, s.turn);
      seen.push(encodeCanonicalStateVector(s));
      return s.board.filter(Boolean).length;
    }};
    const full = scores(board, candidateOptions(model, "rules").leafEvaluator);
    const masked = scores(board, candidateOptions(model, "masked").leafEvaluator);
    assert.deepEqual(full, masked);
    assert.equal(full[0], full[1] - 2);
    for (const i of [0, 1]) {
      assert.deepEqual(seen[i].slice(-5), [1, 1, 0, 0, 0]);
      assert.deepEqual(seen[i + 2], seen[i].slice(0, -5).concat([0, 0, 0, 0, 0]));
    }
  }
});

test("a tie or a fixed preference cannot solve a pair", () => {
  const entry = (a, b) => ({staticScores: {net: [a, b]}});
  const rows = [
    {win: entry(4, 0), loss: entry(1, 3)},
    {win: entry(1, 1), loss: entry(1, 1)},
    {win: entry(1, 3), loss: entry(0, 2)}
  ];
  assert.deepEqual(staticSummary(rows, "net"), {takeWins: 1, avoidLosses: 2, both: 1, ties: 2,
    higherAfterWinningCapture: 2, captureTies: 1, betterMargin: 1, marginTies: 2});
});
