"use strict";

const assert = require("node:assert/strict");
const {createStateFromPieces, applyMove, isInCheck, moveToUci, analyzeState} = require("../src/engine.js");
const {expandMoveCandidates} = require("../src/computer-engines.js");
const {rulesFor} = require("../src/challenges.js");
const {encodeCanonicalStateVector} = require("../src/position-encoder.js");

function position(pair, piece) {
  const {turn, mask} = pair;
  const pieces = (pair.pieces + " " + piece).split(" ").map(code => {
    assert.match(code, /^[wb][kqrbnp][a-h][1-8]$/);
    assert.doesNotMatch(code, /p.[18]$/);
    return {color: code[0], type: code[1], square: code.slice(2)};
  });
  assert.equal(new Set(pieces.map(p => p.square)).size, pieces.length, "Overlapping pieces");
  // Kamikaze starts with 32 pieces and every capture removes exactly two.
  assert.equal(pieces.length % 2, 0, "Odd material count under Kamikaze");
  // A capturing pawn disappears, so surviving pawns never change files
  // or pass each other, even with Wrap around or Jump pawns enabled.
  const pawns = new Map();
  for (const {type, color, square} of pieces) {
    if (type !== "p") continue;
    const file = pawns.get(square[0]) || {};
    assert.ok(!file[color], "Doubled pawns under Kamikaze");
    file[color] = Number(square[1]);
    assert.ok(!file.w || !file.b || file.w < file.b, "Crossed pawns under Kamikaze");
    pawns.set(square[0], file);
  }
  const state = createStateFromPieces(pieces, {turn, rules: rulesFor(mask), castlingRights: {w: {}, b: {}}});
  for (const color of ["w", "b"]) {
    assert.equal(pieces.filter(p => p.type === "k" && p.color === color).length, 1);
    assert.ok(!isInCheck(state, color), "Starting in check");
  }
  return state;
}

// No evaluation, pruning by score or clock. Include all four promotions.
const play = (state, c) => applyMove(state, c.move, c.promotion);
const uci = c => moveToUci(c.move, c.promotion);
const mate = state => isInCheck(state, state.turn) && analyzeState(state).status === "checkmate";

function mateInOne(state) {
  const finish = expandMoveCandidates(state).find(c => mate(play(state, c)));
  return finish ? uci(finish) : null;
}

// Keep one mating continuation for EVERY reply. A single escape refutes
// the line. No replies at all means the first move ended the game.
function mateAfterEveryReply(state) {
  const replies = expandMoveCandidates(state);
  if (!replies.length) return null;
  const lines = {};
  for (const reply of replies) {
    const finish = mateInOne(play(state, reply));
    if (!finish) return null;
    lines[uci(reply)] = finish;
  }
  return lines;
}

function proveBoard(pair, kind) {
  const state = position(pair, pair[kind]);
  const moves = expandMoveCandidates(state);
  const capture = moves.find(c => uci(c) === pair.capture);
  const other = moves.find(c => uci(c) === pair.other);
  assert.ok(capture?.move.isFriendlyCapture && capture.move.capture.piece.type === "p", "Expected own pawn");
  assert.ok(other && !other.move.capture, "Expected a legal non-capture");
  const take = play(state, capture), keep = play(state, other);
  assert.equal(take.board.filter(Boolean).length, state.board.filter(Boolean).length - 2);
  for (const child of [take, keep]) assert.equal(analyzeState(child).status, "active");

  const win = kind === "win";
  assert.equal(isInCheck(take, take.turn), win || pair.family === "rook", pair.id);
  assert.equal(isInCheck(keep, keep.turn), !win || pair.family === "rook", pair.id);
  const solution = win ? capture : other;
  const replies = mateAfterEveryReply(win ? take : keep);
  assert.ok(replies, "Expected mate in two after " + uci(solution));
  const punishment = mateInOne(win ? keep : take);
  if (!win || pair.family === "king") assert.ok(punishment, "Expected an immediate counter-mate");

  for (const move of moves) {
    if (move === solution) continue;
    const next = play(state, move);
    assert.ok(!mate(next) && !mateAfterEveryReply(next), "Another solution " + uci(move));
  }
  return {state, take, keep, proof: {replies, punishment}};
}

function provePair(pair) {
  assert.ok(["king", "rook"].includes(pair.family));
  assert.ok(["w", "b"].includes(pair.turn));
  const moved = (pair.turn === "w" ? "b" : "w") + pair.family[0];
  assert.ok(pair.win.startsWith(moved) && pair.loss.startsWith(moved) && pair.win !== pair.loss);
  return {win: proveBoard(pair, "win"), loss: proveBoard(pair, "loss")};
}

// Match the dataset's overlap check, irrespective of the rule flags.
function boardKey(features) {
  return Buffer.from(features.slice(0, 12 * 64)).toString("base64");
}

function verifySuite(pairs) {
  const masks = require("../experiments/results/friendly-fire-kamikaze-v1/evaluation.json")
    .unseen.byVariant.map(v => v.mask);
  const keys = new Set();
  const ids = new Set();
  const verified = pairs.map(pair => {
    assert.ok(masks.includes(pair.mask) && !ids.has(pair.id), pair.id);
    ids.add(pair.id);
    const boards = provePair(pair);
    for (const {state, take, keep} of Object.values(boards)) {
      for (const s of [state, take, keep]) {
        const key = boardKey(encodeCanonicalStateVector(s));
        assert.ok(!keys.has(key), "Repeated board in " + pair.id);
        keys.add(key);
      }
    }
    return {pair, ...boards};
  });
  return {verified, keys};
}

module.exports = {provePair, verifySuite, boardKey};
