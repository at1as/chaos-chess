const test = require("node:test");
const assert = require("node:assert/strict");
const chess = require("../src/engine.js");
const computer = require("../src/computer-engines.js");
const links = require("../src/challenges.js");
const puzzles = require("../assets/puzzles.json");

test("each daily position has one mate and the recorded move delivers it", () => {
  const seen = new Set();
  assert.equal(puzzles.length, 365);
  for (let i = 0; i < puzzles.length; i++) {
    const day = links.shiftDate("2026-12-13", i);
    const {game, answer, rule} = links.daily(puzzles, day);
    assert.ok(game.state.rules[rule]);
    assert.equal(chess.isInCheck(game.state, "b"), false, day);
    assert.equal(chess.isInCheck(game.state, "w"), false, day);
    const before = JSON.stringify(game.state);
    assert.ok(!seen.has(before), day);
    seen.add(before);
    const mates = computer.expandMoveCandidates(game.state).filter(({move, promotion}) => {
      const next = chess.applyMove(game.state, move, promotion);
      return chess.isInCheck(next,"b") && chess.analyzeState(next).status === "checkmate";
    });
    assert.equal(mates.length, 1, day);
    assert.equal(chess.moveToUci(mates[0].move, mates[0].promotion), answer, day);
    assert.equal(links.playMove(game,answer).analysis.status, "checkmate");
    game.undo();
    assert.equal(game.analysis.legalMoves.length, game.getAllLegalMoves().length);
    assert.equal(JSON.stringify(game.state),before);
  }
});

test("date links handle leap days, the rotation boundary and malformed dates", () => {
  assert.equal(links.shiftDate("2028-02-28",1), "2028-02-29");
  assert.equal(links.daily(puzzles,"2026-12-12").answer, puzzles.at(-1)[2]);
  assert.equal(links.daily(puzzles,"2027-12-13").answer, "h1h2");
  assert.throws(() => links.daily(puzzles,"2026-02-30"));
  assert.throws(() => links.daily(puzzles,"garbage"));
});

test("all rule sets round-trip and shuffling always changes the rules", () => {
  for (let mask=0; mask<32; mask++) {
    const rules = links.rulesFor(mask);
    assert.equal(links.maskFor(rules),mask);
    const shuffled = links.randomRules(rules, () => 0);
    assert.notDeepEqual(shuffled,rules);
    assert.ok(!chess.isClassicRules(shuffled));
    assert.deepEqual(links.decodeGame(String(mask)).state.rules,rules);
  }
});

test("challenges and replays restore turn, en passant, castling, friendly fire and promotion", () => {
  for (const value of ["0.e2e4.a7a6.e4e5.d7d5","0.e2e4.e7e5.g1f3.b8c6.f1c4.g8f6.e1g1",
    "1.d1d2","9.e2f1","0.a2a4.b7b5.a4b5.a7a6.b5a6.h7h6.a6a7.h6h5.a7b8n"]) {
    const game = links.decodeGame(value);
    assert.equal(links.encodeGame(game),value);
    assert.deepEqual(links.decodeGame(links.encodeGame(game)).state,game.state);
  }
  assert.equal(links.decodeGame("0.e2e4.a7a6.e4e5.d7d5").state.enPassant.color,"b");
  assert.equal(links.decodeGame("9.e2f1").getPieceAt(5,7).type,"p");
});

test("illegal or oversized links don't create playable positions", () => {
  for (const invalid of ["", "32", "-1", "2.", "0.e2e5", "1.e2e4r", "1.a3z9", "0" + ".e2e4".repeat(513)]) {
    assert.throws(() => links.decodeGame(invalid));
  }
});

test("retreats and kamikaze captures are never expanded into promotions", () => {
  for (const [color, start, end, rules] of [
    ["w","a2","a1",{doubleDirectionPawns:true}],
    ["b","a7","a8",{doubleDirectionPawns:true}],
    ["w","a7","b8",{kamikaze:true}],
    ["b","a2","b1",{kamikaze:true}]
  ]) {
    const pieces = [{color:"w",type:"k",square:"e1"},{color:"b",type:"k",square:"e8"},{color,type:"p",square:start}];
    if (rules.kamikaze) pieces.push({color:color==="w"?"b":"w",type:"n",square:end});
    const state = chess.createStateFromPieces(pieces,{turn:color,rules});
    const matches = computer.expandMoveCandidates(state).filter(c=>chess.moveToUci(c.move) === start+end);
    assert.deepEqual(matches.map(c=>c.promotion),[null]);
  }
});
