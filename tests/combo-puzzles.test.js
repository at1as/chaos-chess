const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/engine.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const comboPuzzles = require("../assets/combo-puzzles.json");

test("every Combo Mate-in-1 puzzle has a unique checkmate solution", () => {
  assert.equal(comboPuzzles.m1.length, 30);
  const buf = new Int32Array(256);
  const replyBuf = new Int32Array(256);

  for (let i = 0; i < comboPuzzles.m1.length; i += 1) {
    const [mask, pieces, answer] = comboPuzzles.m1[i];
    const state = engine.createStateFromPieces(
      pieces.split(" ").map(c => ({ color: c[0], type: c[1], square: c.slice(2) })),
      { rules: challenges.rulesFor(mask), castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } } }
    );
    const fb = new fast.FastBoard().loadState(state);
    const n = fb.generateLegalMoves(buf, 0, false);
    const mates = [];
    for (let j = 0; j < n; j += 1) {
      fb.makeMove(buf[j]);
      if (fb.isInCheck(fb.turn) && fb.generateLegalMoves(replyBuf, 0, false) === 0) {
        mates.push(fast.moveToUci(buf[j]));
      }
      fb.unmakeMove(buf[j]);
    }
    assert.deepEqual(mates, [answer], `Combo M1 #${i} (mask=${mask}) expected unique mate ${answer}, got ${mates}`);
  }
});

test("every Chaos Mate-in-2 puzzle has no M1 and a unique forcing M2 solution", () => {
  assert.equal(comboPuzzles.m2.length, 30);
  const buf = new Int32Array(256);
  const rBuf = new Int32Array(256);
  const w2Buf = new Int32Array(256);
  const b2Buf = new Int32Array(256);

  for (let i = 0; i < comboPuzzles.m2.length; i += 1) {
    const [mask, pieces, answer] = comboPuzzles.m2[i];
    const state = engine.createStateFromPieces(
      pieces.split(" ").map(c => ({ color: c[0], type: c[1], square: c.slice(2) })),
      { rules: challenges.rulesFor(mask), castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } } }
    );
    const fb = new fast.FastBoard().loadState(state);
    const n = fb.generateLegalMoves(buf, 0, false);
    const forcing = [];
    for (let j = 0; j < n; j += 1) {
      fb.makeMove(buf[j]);
      const rn = fb.generateLegalMoves(rBuf, 0, false);
      assert.ok(rn > 0, `Chaos M2 #${i} unexpectedly has a mate in 1: ${fast.moveToUci(buf[j])}`);
      let allMate = true;
      for (let r = 0; r < rn; r += 1) {
        fb.makeMove(rBuf[r]);
        const wn2 = fb.generateLegalMoves(w2Buf, 0, false);
        let hasM1 = false;
        for (let w2 = 0; w2 < wn2; w2 += 1) {
          fb.makeMove(w2Buf[w2]);
          if (fb.isInCheck(fb.turn) && fb.generateLegalMoves(b2Buf, 0, false) === 0) {
            hasM1 = true;
            fb.unmakeMove(w2Buf[w2]);
            break;
          }
          fb.unmakeMove(w2Buf[w2]);
        }
        fb.unmakeMove(rBuf[r]);
        if (!hasM1) { allMate = false; break; }
      }
      fb.unmakeMove(buf[j]);
      if (allMate) forcing.push(fast.moveToUci(buf[j]));
    }
    assert.deepEqual(forcing, [answer], `Chaos M2 #${i} (mask=${mask}) expected unique M2 ${answer}, got ${forcing}`);
  }
});

test("comboDaily loads both Combo M1 and Chaos M2 tiers deterministically", () => {
  const c1 = challenges.comboDaily(comboPuzzles, "2026-12-26", 1);
  const c2 = challenges.comboDaily(comboPuzzles, "2026-12-26", 2);
  assert.equal(c1.matesIn, 1);
  assert.equal(c2.matesIn, 2);
  assert.equal(c1.game.analysis.status, "active");
  assert.equal(c2.game.analysis.status, "active");
});
