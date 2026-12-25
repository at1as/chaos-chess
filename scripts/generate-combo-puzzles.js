#!/usr/bin/env node
"use strict";

// Generate verified multi-rule Combo Mate-in-1 (Tier 2) and Chaos Mate-in-2 (Tier 3)
// puzzles for the Daily Chaos Ladder using FastSearcher.

const fs = require("node:fs");
const path = require("node:path");
const engine = require("../src/engine.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");
const ffTactics = require("../experiments/friendly-fire-tactics.json");

const OUT_PATH = path.join(__dirname, "..", "assets", "combo-puzzles.json");
const TARGET_M1 = 30;
const TARGET_M2 = 30;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodePieces(state) {
  const parts = [];
  for (let sq = 0; sq < 64; sq += 1) {
    const p = state.board[sq];
    if (!p) continue;
    parts.push(p.color + p.type + engine.coordToAlgebraic(sq & 7, sq >>> 3));
  }
  return parts.join(" ");
}

function decodePieces(str, mask, turn = "w") {
  const pieces = str.split(" ").map(code => ({
    color: code[0],
    type: code[1],
    square: code.slice(2)
  }));
  return engine.createStateFromPieces(pieces, {
    turn,
    rules: challenges.rulesFor(mask),
    castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } }
  });
}

// Flip a Black-to-move position vertically and swap colors so White is to move.
function flipToWhite(piecesStr, uci) {
  const flipSq = sq => sq[0] + String(9 - Number(sq[1]));
  const flippedPieces = piecesStr.split(" ").map(code => {
    const color = code[0] === "w" ? "b" : "w";
    return color + code[1] + flipSq(code.slice(2));
  }).join(" ");
  const flippedUci = flipSq(uci.slice(0, 2)) + flipSq(uci.slice(2, 4)) + uci.slice(4);
  return { pieces: flippedPieces, uci: flippedUci };
}

// Verify exact unique Mate-in-1 (returns winning UCI or null)
function findUniqueMateIn1(state) {
  const fb = new fast.FastBoard().loadState(state);
  if (fb.isInCheck(fb.turn ^ 1)) return null; // opponent king cannot already be in check
  const buf = new Int32Array(256);
  const replyBuf = new Int32Array(256);
  const n = fb.generateLegalMoves(buf, 0, false);
  if (n < 2) return null; // nontrivial choice

  let winner = null;
  for (let i = 0; i < n; i += 1) {
    const m = buf[i];
    fb.makeMove(m);
    if (fb.isInCheck(fb.turn) && fb.generateLegalMoves(replyBuf, 0, false) === 0) {
      if (winner !== null) { fb.unmakeMove(m); return null; } // not unique
      winner = m;
    }
    fb.unmakeMove(m);
  }
  return winner !== null ? fast.moveToUci(winner) : null;
}

// Verify exact unique Mate-in-2 (no M1, exactly 1 move forces M2 against ALL Black replies)
function findUniqueMateIn2(state) {
  const fb = new fast.FastBoard().loadState(state);
  if (fb.isInCheck(fb.turn ^ 1)) return null;
  const buf = new Int32Array(256);
  const rBuf = new Int32Array(256);
  const w2Buf = new Int32Array(256);
  const b2Buf = new Int32Array(256);
  const n = fb.generateLegalMoves(buf, 0, false);
  if (n < 3) return null;

  let winner = null;
  for (let i = 0; i < n; i += 1) {
    const m = buf[i];
    fb.makeMove(m);
    const rn = fb.generateLegalMoves(rBuf, 0, false);
    if (rn === 0) {
      // Mate in 1 exists -> reject (we want strict M2)
      fb.unmakeMove(m);
      return null;
    }
    // Check if EVERY Black reply allows White a mate in 1
    let forcesMate = true;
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
      if (!hasM1) {
        forcesMate = false;
        break;
      }
    }
    fb.unmakeMove(m);
    if (forcesMate) {
      if (winner !== null) return null; // multiple M2 solutions
      winner = m;
    }
  }
  return winner !== null ? fast.moveToUci(winner) : null;
}

// Check if winning move is illegal or doesn't mate under classic rules (so the variant rules actually matter!)
function requiresVariantRules(state, answerUci) {
  const classicState = { ...state, rules: engine.DEFAULT_RULES };
  const classicM1 = findUniqueMateIn1(classicState);
  if (classicM1 === answerUci) return false;
  // Also ensure the answer move itself uses at least one variant rule (or fails under classic)
  const fbClassic = new fast.FastBoard().loadState(classicState);
  const buf = new Int32Array(256);
  const n = fbClassic.generateLegalMoves(buf, 0, false);
  for (let i = 0; i < n; i += 1) {
    if (fast.moveToUci(buf[i]) === answerUci) {
      // Move is legal in classic: check if classic also mates
      const rBuf = new Int32Array(256);
      fbClassic.makeMove(buf[i]);
      const mates = fbClassic.isInCheck(fbClassic.turn) && fbClassic.generateLegalMoves(rBuf, 0, false) === 0;
      fbClassic.unmakeMove(buf[i]);
      if (mates) return false;
    }
  }
  return true;
}

function generateRandomComboM1(targetCount) {
  // Two-rule masks: FF+Wrap (5), Kamikaze+Wrap (6), FF+TwoWay (9), FF+Jump (17),
  // Kamikaze+Jump (18), Wrap+TwoWay (12), Wrap+Jump (20), FF+Kamikaze (3)
  const masks = [5, 6, 9, 17, 18, 12, 20, 3];
  const rand = mulberry32(99001);
  const puzzles = [];
  const seen = new Set();
  const piecePool = ["q", "r", "r", "b", "n", "n", "p", "p"];

  let attempts = 0;
  while (puzzles.length < targetCount && attempts < 200000) {
    attempts += 1;
    const mask = masks[puzzles.length % masks.length];
    const used = new Set();
    const pickSq = (minY = 0, maxY = 7) => {
      for (let t = 0; t < 20; t += 1) {
        const x = Math.floor(rand() * 8);
        const y = minY + Math.floor(rand() * (maxY - minY + 1));
        const sq = (y << 3) | x;
        if (!used.has(sq)) { used.add(sq); return sq; }
      }
      return -1;
    };

    // Place Black king near edge for crisp mates
    const bkEdge = rand() < 0.7;
    const bkX = bkEdge && rand() < 0.5 ? (rand() < 0.5 ? 0 : 7) : Math.floor(rand() * 8);
    const bkY = bkEdge ? (rand() < 0.5 ? 0 : 7) : Math.floor(rand() * 8);
    const bkSq = (bkY << 3) | bkX;
    used.add(bkSq);

    // Place White king at distance >= 2
    let wkSq = -1;
    for (let t = 0; t < 30; t += 1) {
      const wx = Math.max(0, Math.min(7, bkX + Math.floor(rand() * 5) - 2));
      const wy = Math.max(0, Math.min(7, bkY + Math.floor(rand() * 5) - 2));
      if (Math.max(Math.abs(wx - bkX), Math.abs(wy - bkY)) >= 2) {
        wkSq = (wy << 3) | wx;
        used.add(wkSq);
        break;
      }
    }
    if (wkSq < 0) continue;

    const pieces = [
      { color: "b", type: "k", square: engine.coordToAlgebraic(bkX, bkY) },
      { color: "w", type: "k", square: engine.coordToAlgebraic(wkSq & 7, wkSq >>> 3) }
    ];

    const numW = 2 + Math.floor(rand() * 3); // 2..4 extra white pieces
    const numB = 1 + Math.floor(rand() * 2); // 1..2 extra black pieces
    for (let i = 0; i < numW; i += 1) {
      const t = piecePool[Math.floor(rand() * piecePool.length)];
      const sq = t === "p" ? pickSq(1, 6) : pickSq(0, 7);
      if (sq >= 0) pieces.push({ color: "w", type: t, square: engine.coordToAlgebraic(sq & 7, sq >>> 3) });
    }
    for (let i = 0; i < numB; i += 1) {
      const t = piecePool[Math.floor(rand() * piecePool.length)];
      const sq = t === "p" ? pickSq(1, 6) : pickSq(0, 7);
      if (sq >= 0) pieces.push({ color: "b", type: t, square: engine.coordToAlgebraic(sq & 7, sq >>> 3) });
    }

    const state = engine.createStateFromPieces(pieces, {
      turn: "w",
      rules: challenges.rulesFor(mask),
      castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } }
    });

    const ans = findUniqueMateIn1(state);
    if (!ans) continue;
    if (!requiresVariantRules(state, ans)) continue;

    const encoded = encodePieces(state);
    if (seen.has(encoded)) continue;
    seen.add(encoded);
    puzzles.push([mask, encoded, ans]);
  }
  return puzzles;
}

function generateComboM2(targetCount) {
  // Curate verified unique Mate-in-2 positions from friendly-fire-tactics.json (both win & loss boards!),
  // normalized to White-to-move so the Daily Ladder is consistently "White to move".
  const puzzles = [];
  const seen = new Set();

  for (const pair of ffTactics) {
    if (puzzles.length >= targetCount) break;
    // Use the winning friendly-fire+kamikaze sacrifice board (always mask with bit 0 & 1 set!)
    let piecesStr = pair.pieces + " " + pair.win;
    let ansUci = pair.capture;
    if (pair.turn === "b") {
      const flipped = flipToWhite(piecesStr, ansUci);
      piecesStr = flipped.pieces;
      ansUci = flipped.uci;
    }
    const state = decodePieces(piecesStr, pair.mask, "w");
    const verified = findUniqueMateIn2(state);
    if (verified === ansUci) {
      const encoded = encodePieces(state);
      if (!seen.has(encoded)) {
        seen.add(encoded);
        puzzles.push([pair.mask, encoded, verified]);
      }
    }
  }
  return puzzles;
}

function main() {
  const m1 = generateRandomComboM1(TARGET_M1);
  const m2 = generateComboM2(TARGET_M2);
  const payload = { m1, m2 };
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + "\n");
  console.log(`Generated ${m1.length} Combo M1 and ${m2.length} Chaos M2 puzzles -> ${OUT_PATH}`);
}

main();
