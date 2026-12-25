const test = require("node:test");
const assert = require("node:assert/strict");
const {ChessGame, createStateFromPieces, algebraicToCoord} = require("../src/engine.js");
const {playMove, rulesFor} = require("../src/challenges.js");
const {repetitionKey, searchPosition} = require("../src/computer-engines.js");
const {matchStatus, playMatch} = require("../scripts/match-play.js");
const {simpleMoveToUci} = require("../scripts/ai-common.js");

const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];

test("the search takes immediate mate on all 16 turns where it previously delayed", () => {
  const pilot = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-extended.json");
  for (const [id, first] of [["22-55-masked-w", 68], ["22-55-rules-w", 77]]) {
    const row = pilot.games.find(game => game.gameId === id);
    const game = new ChessGame(rulesFor(row.mask));
    const visits = new Map();
    for (const [i, uci] of row.replay.split(".").slice(1).entries()) {
      assert.equal(matchStatus(game, visits, 240), "active");
      const move = (i + 1) / 2;
      if (game.state.turn === "b" && move >= first && move < first + 8) {
        const result = searchPosition(game.state, {positionCounts: visits, bareKingsDraw: true,
          maxDepth: 3, includeRootScores: true});
        assert.equal(result.depth, 3);
        assert.equal(result.score, 999999);
        if (move === first) {
          const scores = Object.fromEntries(result.rootCandidates.map(m => [m.uci, m.score]));
          assert.equal(scores.g5f6, 999999); // Qf6#
          assert.equal(scores.g5f5, 999997); // Qf5+ forces mate two plies later.
        }
        playMove(game, simpleMoveToUci(result.move));
        assert.equal(game.analysis.status, "checkmate");
        game.undo();
      }
      playMove(game, uci);
    }
  }
});

function search(state, positionCounts, maxDepth, leafEvaluator) {
  const result = searchPosition(state, {positionCounts, maxDepth, leafEvaluator, includeRootScores: true});
  assert.equal(result.depth, maxDepth);
  return Object.fromEntries(result.rootCandidates.map(move => [move.uci, move.score]));
}

test("a third visit is neutral for either evaluator, a second visit plays on", () => {
  const game = new ChessGame();
  const visits = new Map();
  matchStatus(game, visits, 120);
  for (const [i, move] of cycle.concat(cycle.slice(0, 3)).entries()) {
    playMove(game, move);
    matchStatus(game, visits, 120);
    if (i === 2) assert.equal(search(game.state, visits, 1, () => 80).f6g8, 80);
  }
  const original = new Map(visits);
  assert.equal(search(game.state, visits, 1).f6g8, 0);
  assert.equal(search(game.state, visits, 2, () => 80).f6g8, 0);
  assert.deepEqual(visits, original);
  const play = value => playMatch({opening: cycle.concat(cycle.slice(0, 3)), maxPlies: 8,
    maxDepth: 1, repetitionAware: true, blackBot: "hybrid", blackOptions: {leafEvaluator: () => value}});
  assert.equal(play(80).summary.status, "moveLimit");
  assert.equal(play(-80).summary.status, "repetition");
});

test("the opponent can force a repeat even after a move with a wrap bonus", () => {
  const game = new ChessGame({wrapAround: true});
  game.state = createStateFromPieces([
    {color: "w", type: "k", square: "a1"}, {color: "b", type: "k", square: "e8"}
  ], {rules: game.state.rules, castlingRights: {w: {}, b: {}}});
  const start = game.state;
  playMove(game, "a1h1");
  const wrapped = repetitionKey(game.state);
  playMove(game, "e8e7");
  const reply = repetitionKey(game.state);
  assert.equal(search(start, new Map(), 2, () => 30).a1h1, 38);
  assert.equal(search(start, new Map([[wrapped, 2]]), 1, () => 30).a1h1, 0);
  assert.equal(search(start, new Map([[reply, 2]]), 2, () => 30).a1h1, 0);
});

test("visits within a line count, but cannot leak into transpositions or other depths", () => {
  const game = new ChessGame();
  game.state = createStateFromPieces([
    {color: "w", type: "k", square: "a1"}, {color: "b", type: "k", square: "h8"}
  ], {castlingRights: {w: {}, b: {}}});
  const start = game.state;
  playMove(game, "a1a2");
  const visits = new Map([[repetitionKey(start), 1], [repetitionKey(game.state), 1]]);
  const h8 = algebraicToCoord("h8");
  const evaluate = state => state.board[h8.y * 8 + h8.x] ? -100 : 100;
  // Black wants to return to h8. Only the line starting with Ka2 lets White
  // answer that return with a third visit to the position after Ka2.
  const scores = search(start, visits, 5, evaluate);
  assert.equal(scores.a1a2, 0);
  assert.equal(scores.a1b2, -100);
  assert.equal(search(start, undefined, 5, evaluate).a1a2, -100);
  assert.deepEqual([...visits.values()], [1, 1]);
});

test("the queen can leave the original Wrap around loop at the same search depth", () => {
  const original = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot.json");
  const rerun = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-repetition.json");
  const byId = g => g.gameId === "22-55-masked-b";
  const before = original.games.find(byId);
  const after = rerun.games.find(byId);
  const game = new ChessGame(rulesFor(before.mask));
  const visits = new Map();
  const opening = before.replay.split(".").slice(1, -1);
  assert.deepEqual(after.replay.split(".").slice(1, 63), opening);
  matchStatus(game, visits, 120);
  for (const uci of opening) {
    playMove(game, uci);
    assert.equal(matchStatus(game, visits, 120), "active");
  }
  assert.equal(game.state.turn, "w");
  const without = search(game.state, undefined, 2);
  const withHistory = search(game.state, visits, 2);
  assert.ok(without.h5a4 > without.h5a6);
  assert.equal(withHistory.h5a4, 0);
  assert.ok(withHistory.h5a6 > withHistory.h5a4);
});
