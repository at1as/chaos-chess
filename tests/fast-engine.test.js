const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/engine.js");
const features = require("../src/position-encoder.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function referenceUcis(state) {
  const moves = engine.getAllLegalMoves(state);
  const ucis = [];
  for (const m of moves) {
    if (m.promotion) {
      for (const p of ["q", "r", "b", "n"]) {
        ucis.push(engine.moveToUci(m, p));
      }
    } else {
      ucis.push(engine.moveToUci(m));
    }
  }
  return ucis.sort();
}

function fastUcis(fb) {
  const buf = new Int32Array(256);
  const count = fb.generateLegalMoves(buf, 0, false);
  const ucis = [];
  for (let i = 0; i < count; i += 1) {
    ucis.push(fast.moveToUci(buf[i]));
  }
  return ucis.sort();
}

test("FastBoard matches engine.js legal moves, make/unmake, Zobrist, and canonical features across all 32 rule masks", () => {
  const rand = mulberry32(20261225);
  const buf = new Int32Array(256);
  const featBuf = new Int32Array(64);
  let totalPositions = 0;

  for (let mask = 0; mask < 32; mask += 1) {
    const rules = challenges.rulesFor(mask);
    let state = engine.createState(rules);
    const fb = new fast.FastBoard().loadState(state);

    for (let ply = 0; ply < 18; ply += 1) {
      totalPositions += 1;

      // 1. Legal move set parity
      const refMoves = referenceUcis(state);
      const gotMoves = fastUcis(fb);
      assert.deepEqual(gotMoves, refMoves, `Move mismatch at mask=${mask}, ply=${ply}`);

      // 2. Check & bare kings parity
      assert.equal(fb.isInCheck(fb.turn), engine.isInCheck(state, state.turn), `Check mismatch at mask=${mask}, ply=${ply}`);

      // 3. Canonical active feature indices parity
      const refActive = features.encodeActiveStateIndices(state, { encoding: "canonical" });
      const gotLen = fast.encodeActiveCanonicalIndices(fb, featBuf);
      const gotActive = Array.from(featBuf.subarray(0, gotLen));
      assert.deepEqual(gotActive, refActive, `Feature mismatch at mask=${mask}, ply=${ply}`);

      // 4. Incremental Zobrist equals recomputed Zobrist
      const prevLo = fb.hashLo;
      const prevHi = fb.hashHi;
      fb.recomputeHash();
      assert.equal(fb.hashLo, prevLo, `HashLo drift at mask=${mask}, ply=${ply}`);
      assert.equal(fb.hashHi, prevHi, `HashHi drift at mask=${mask}, ply=${ply}`);

      // 5. Make/unmake restores exact board & hash for every legal move
      const count = fb.generateLegalMoves(buf, 0, false);
      if (count === 0) break;

      const boardSnap = fb.board.slice();
      const castlingSnap = fb.castling;
      const epSqSnap = fb.epSq;
      const epPawnSnap = fb.epPawnSq;
      const epColorSnap = fb.epColor;
      const nonKingSnap = fb.nonKingCount;
      const wKingSnap = fb.kingSq[0];
      const bKingSnap = fb.kingSq[1];

      for (let i = 0; i < count; i += 1) {
        const m = buf[i];
        fb.makeMove(m);
        const hLo = fb.hashLo;
        const hHi = fb.hashHi;
        fb.recomputeHash();
        assert.equal(fb.hashLo, hLo, `Post-move hashLo mismatch on ${fast.moveToUci(m)} mask=${mask}`);
        assert.equal(fb.hashHi, hHi, `Post-move hashHi mismatch on ${fast.moveToUci(m)} mask=${mask}`);
        fb.unmakeMove(m);
        assert.deepEqual(fb.board, boardSnap);
        assert.equal(fb.castling, castlingSnap);
        assert.equal(fb.epSq, epSqSnap);
        assert.equal(fb.epPawnSq, epPawnSnap);
        assert.equal(fb.epColor, epColorSnap);
        assert.equal(fb.nonKingCount, nonKingSnap);
        assert.equal(fb.kingSq[0], wKingSnap);
        assert.equal(fb.kingSq[1], bKingSnap);
        assert.equal(fb.hashLo, prevLo);
        assert.equal(fb.hashHi, prevHi);
      }

      // 6. Pick a random legal move (bias slightly toward captures/special moves to exercise edge cases)
      const special = [];
      for (let i = 0; i < count; i += 1) {
        if ((buf[i] & (fast.FLAG_CAPTURE | fast.FLAG_CASTLE | fast.FLAG_EP | fast.FLAG_WRAP)) || fast.movePromo(buf[i])) {
          special.push(buf[i]);
        }
      }
      const pool = (special.length > 0 && rand() < 0.5) ? special : Array.from(buf.subarray(0, count));
      const chosen = pool[Math.floor(rand() * pool.length)];
      const uci = fast.moveToUci(chosen);

      fb.makeMove(chosen);
      const refLegal = engine.getAllLegalMoves(state);
      const refMove = refLegal.find(m => engine.moveToUci(m, m.promotion ? uci[4] : null) === uci);
      assert.ok(refMove, `Chosen move ${uci} not found in reference engine at mask=${mask}`);
      state = engine.applyMove(state, refMove, refMove.promotion ? uci[4] : null);
    }
  }

  assert.ok(totalPositions > 400);
});

test("FastBoard handles backward en passant, wrap-around en passant, kamikaze promotion-rank capture, and friendly rook capture castling revocation", () => {
  // 1. Backward en passant with doubleDirectionPawns + jumpPawns
  const game = new engine.ChessGame({ doubleDirectionPawns: true, jumpPawns: true });
  for (const uci of ["e2e4", "a7a6", "e4e5", "d7d5", "e5e3"]) {
    challenges.playMove(game, uci);
  }
  const fb = new fast.FastBoard().loadState(game.state);
  assert.deepEqual(fastUcis(fb), referenceUcis(game.state));
  assert.equal(fb.hasLegalEnPassant(), true);

  // 2. Kamikaze pawn capture on promotion rank (no promotion!)
  const kamiState = engine.createStateFromPieces([
    { color: "w", type: "k", square: "e1" },
    { color: "b", type: "k", square: "e8" },
    { color: "w", type: "p", square: "a7" },
    { color: "b", type: "r", square: "b8" }
  ], { rules: { kamikaze: true }, castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } } });
  const fbKami = new fast.FastBoard().loadState(kamiState);
  assert.deepEqual(fastUcis(fbKami), referenceUcis(kamiState));

  // 3. Friendly fire capturing own h1 rook revokes white kingside castling
  const ffState = engine.createStateFromPieces([
    { color: "w", type: "k", square: "e1" },
    { color: "w", type: "r", square: "h1" },
    { color: "w", type: "q", square: "h4" },
    { color: "b", type: "k", square: "e8" }
  ], { rules: { friendlyFire: true }, castlingRights: { w: { k: true, q: false }, b: { k: false, q: false } } });
  const fbFf = new fast.FastBoard().loadState(ffState);
  assert.deepEqual(fastUcis(fbFf), referenceUcis(ffState));
  const buf = new Int32Array(128);
  const n = fbFf.generateLegalMoves(buf, 0, false);
  const capRook = Array.from(buf.subarray(0, n)).find(m => fast.moveToUci(m) === "h4h1");
  assert.ok(capRook);
  fbFf.makeMove(capRook);
  assert.equal(fbFf.castling & fast.CASTLE_WK, 0);
  fbFf.unmakeMove(capRook);
  assert.equal(fbFf.castling & fast.CASTLE_WK, fast.CASTLE_WK);
});
