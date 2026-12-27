#!/usr/bin/env node
"use strict";

// Generate a Residual-over-Static Rule-Contrastive dataset:
// For each rich middlegame board, score under 4 contrasting rule masks at depth 4+Q,
// and record BOTH `searchScore` AND `staticScore` so the network trains on the pure
// residual `residual = searchScore - staticScore` (what the static heuristic misses!).
// Strictly holds out all 8 Friendly Fire + Kamikaze masks from training.

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const engine = require("../src/engine.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");

const OUT_DIR = path.join(__dirname, "..", "ml", "experiments", "residual-film-v1");
const TARGET_TRAIN_BOARDS = 3200; // 3200 * 4 = 12,800 contrastive positions
const TARGET_VAL_BOARDS = 400;    // 1,600 positions
const TARGET_TEST_BOARDS = 450;   // 1,800 familiar + 1,800 unseen positions
const SCORE_DEPTH = 4;
const RESIDUAL_SCALE = 350;

const FAMILIAR_MASKS = [];
for (let m = 1; m <= 31; m += 1) {
  if ((m & 3) !== 3) FAMILIAR_MASKS.push(m);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleBoards(count, seedStart) {
  const rand = mulberry32(seedStart);
  const boards = [];
  const seen = new Set();
  const searcher = new fastSearch.FastSearcher();
  const fb = new fast.FastBoard();
  let gameIdx = 0;

  while (boards.length < count) {
    const mask = FAMILIAR_MASKS[gameIdx % FAMILIAR_MASKS.length];
    gameIdx += 1;
    const game = new engine.ChessGame(challenges.rulesFor(mask));

    for (let ply = 0; ply < 64 && boards.length < count; ply += 1) {
      if (game.analysis.status !== "active") break;
      fb.loadState(game.state);
      if (fb.isBareKings() || fb.nonKingCount < 5) break;

      if (ply >= 6 && ply % 2 === 0 && rand() < 0.65) {
        const key = game.state.turn + "|" + game.state.board.map(p => p ? p.color + p.type : ".").join("");
        if (!seen.has(key)) {
          seen.add(key);
          boards.push({
            state: {
              board: game.state.board.map(p => p ? { color: p.color, type: p.type } : null),
              turn: game.state.turn,
              castlingRights: {
                w: { ...game.state.castlingRights.w },
                b: { ...game.state.castlingRights.b }
              },
              enPassant: game.state.enPassant ? { ...game.state.enPassant } : null,
              fullmoveNumber: game.state.fullmoveNumber
            },
            originMask: mask
          });
        }
      }

      let move;
      if (ply < 4 || rand() < 0.22) {
        const legal = game.getAllLegalMoves();
        if (legal.length === 0) break;
        const pick = legal[Math.floor(rand() * legal.length)];
        move = { from: pick.from, to: pick.to, promotion: pick.promotion };
      } else {
        const res = searcher.search(game.state, { maxDepth: 2, quiescence: false, bareKingsDraw: true });
        if (!res || !res.move) break;
        move = res.move;
      }
      if (!game.move(move.from.x, move.from.y, move.to.x, move.to.y, move.promotion).ok) break;
    }
  }
  return boards;
}

function pickFamiliarMasks(originMask, rand) {
  const chosen = new Set([originMask]);
  const bits = [0, 1, 2, 3, 4];
  for (let i = bits.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [bits[i], bits[j]] = [bits[j], bits[i]];
  }
  for (const b of bits) {
    if (chosen.size >= 4) break;
    const cand = originMask ^ (1 << b);
    if (cand > 0 && (cand & 3) !== 3) chosen.add(cand);
  }
  while (chosen.size < 4) {
    chosen.add(FAMILIAR_MASKS[Math.floor(rand() * FAMILIAR_MASKS.length)]);
  }
  return Array.from(chosen);
}

function pickUnseenMasks(rand) {
  const extra = Math.floor(rand() * 8) << 2;
  const otherUnseen = 3 | (((extra >> 2) ^ (1 + Math.floor(rand() * 7))) << 2);
  return [1 | extra, 2 | extra, 3 | extra, otherUnseen];
}

function scoreBoard(boardEntry, masks) {
  const fb = new fast.FastBoard();
  const activeBuf = new Int32Array(80);
  const entries = [];
  let boardActive = null;

  for (const mask of masks) {
    const stateWithRules = { ...boardEntry.state, rules: challenges.rulesFor(mask) };
    fb.loadState(stateWithRules);
    const inCheck = fb.isInCheck(fb.turn);
    // Compute exact static eval via depth-0/static helper or evaluateStatic
    const searcher = new fastSearch.FastSearcher();
    const res = searcher.search(stateWithRules, {
      maxDepth: SCORE_DEPTH,
      moveTime: 20,
      quiescence: true,
      bareKingsDraw: true,
      forceSearch: true
    });
    if (!res) continue;

    // Also get exact static score for this (board, mask)
    const staticScore = fastSearch.evaluateStaticState(stateWithRules);

    if (!boardActive) {
      const n = fast.encodeActiveCanonicalIndices(fb, activeBuf);
      let bn = n;
      while (bn > 0 && activeBuf[bn - 1] >= 837) bn -= 1;
      boardActive = Array.from(activeBuf.subarray(0, bn));
    }

    // Clamp extreme forced-mate residuals smoothly via tanh
    const residual = res.score - staticScore;
    const target = Number(Math.tanh(residual / RESIDUAL_SCALE).toFixed(6));
    entries.push({ mask, staticScore, searchScore: res.score, residual, target });
  }

  if (!boardActive || entries.length !== 4) return null;
  return { boardActive, entries };
}

function buildSplit(name, boards, isUnseen, seed) {
  const rand = mulberry32(seed);
  const rows = [];
  for (const b of boards) {
    const masks = isUnseen ? pickUnseenMasks(rand) : pickFamiliarMasks(b.originMask, rand);
    const row = scoreBoard(b, masks);
    if (row) rows.push(row);
  }
  fs.writeFileSync(path.join(OUT_DIR, `${name}.jsonl`), rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  return rows.length;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const t0 = performance.now();
  const total = TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS + TARGET_TEST_BOARDS;
  console.log(`Sampling ${total} unique middlegame boards...`);
  const all = sampleBoards(total, 20261227);

  const nTrain = buildSplit("train", all.slice(0, TARGET_TRAIN_BOARDS), false, 201);
  const nVal = buildSplit("val", all.slice(TARGET_TRAIN_BOARDS, TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS), false, 202);
  const nFam = buildSplit("test-familiar", all.slice(TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS), false, 203);
  const nUnseen = buildSplit("test-unseen", all.slice(TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS), true, 204);

  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`Done in ${elapsed}s! Residual boards (x4 masks): train=${nTrain} (${nTrain * 4}), val=${nVal}, fam=${nFam}, unseen=${nUnseen}`);
}

main();
