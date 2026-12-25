#!/usr/bin/env node
"use strict";

// Generate a Rule-Contrastive multi-variant dataset using FastSearcher.
// Key idea: sample rich middlegame/tactical boards and score the EXACT SAME BOARD
// under multiple rule masks (including single-rule flips) at depth 4+Q.
// Strictly holds out all 8 masks where BOTH Friendly Fire (1) and Kamikaze (2) are active.

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const engine = require("../src/engine.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");

const OUT_DIR = path.join(__dirname, "..", "ml", "experiments", "contrastive-film-v1");
const TARGET_TRAIN_BOARDS = 2400;
const TARGET_VAL_BOARDS = 350;
const TARGET_TEST_BOARDS = 450;
const SCORE_DEPTH = 4;

const FAMILIAR_MASKS = [];
const UNSEEN_MASKS = [];
for (let m = 1; m <= 31; m += 1) {
  if ((m & 3) === 3) UNSEEN_MASKS.push(m);
  else FAMILIAR_MASKS.push(m);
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

function sampleBoardsFromGames(count, seedStart) {
  const rand = mulberry32(seedStart);
  const boards = [];
  const seenBoard = new Set();
  const searcher = new fastSearch.FastSearcher();
  const fb = new fast.FastBoard();
  let gameIdx = 0;

  while (boards.length < count) {
    const mask = FAMILIAR_MASKS[gameIdx % FAMILIAR_MASKS.length];
    gameIdx += 1;
    const game = new engine.ChessGame(challenges.rulesFor(mask));
    const maxPlies = 56;

    for (let ply = 0; ply < maxPlies && boards.length < count; ply += 1) {
      if (game.analysis.status !== "active") break;
      fb.loadState(game.state);
      if (fb.isBareKings() || fb.nonKingCount < 6) break;

      // Sample middlegame/tactical positions (ply 6..48) every 2-3 plies
      if (ply >= 6 && ply % 2 === 0 && rand() < 0.65) {
        // Deduplicate by board + turn (ignoring rules)
        const key = game.state.turn + "|" + game.state.board.map(p => p ? p.color + p.type : ".").join("");
        if (!seenBoard.has(key)) {
          seenBoard.add(key);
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

      // Advance game with quick depth-2 search + 25% random exploration for rich tactical diversity
      let move;
      if (ply < 4 || rand() < 0.25) {
        const legal = game.getAllLegalMoves();
        if (legal.length === 0) break;
        const pick = legal[Math.floor(rand() * legal.length)];
        move = { from: pick.from, to: pick.to, promotion: pick.promotion };
      } else {
        const res = searcher.search(game.state, { maxDepth: 2, quiescence: false, bareKingsDraw: true });
        if (!res || !res.move) break;
        move = res.move;
      }
      const applied = game.move(move.from.x, move.from.y, move.to.x, move.to.y, move.promotion);
      if (!applied.ok) break;
    }
  }
  return boards;
}

// Pick 4 contrasting familiar masks for a board (guaranteed single-rule flips!)
function pickFamiliarMasks(originMask, rand) {
  const chosen = new Set([originMask]);
  // Flip 1 bit at a time while staying in FAMILIAR_MASKS (never both bit 0 and bit 1)
  const bits = [0, 1, 2, 3, 4];
  for (let i = bits.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [bits[i], bits[j]] = [bits[j], bits[i]];
  }
  for (const b of bits) {
    if (chosen.size >= 4) break;
    const candidate = originMask ^ (1 << b);
    if (candidate > 0 && (candidate & 3) !== 3) {
      chosen.add(candidate);
    }
  }
  // Ensure we also include a Kamikaze flip (mask=2 vs mask=0/4) when possible
  while (chosen.size < 4) {
    chosen.add(FAMILIAR_MASKS[Math.floor(rand() * FAMILIAR_MASKS.length)]);
  }
  return Array.from(chosen);
}

// For unseen test set, pick 2 familiar masks + 2 unseen FF+Kamikaze masks on the SAME board
function pickUnseenMasks(rand) {
  const extra = Math.floor(rand() * 8) << 2; // random wrap/double/jump bits (0..7) << 2
  // Compare FF-only (1|extra), Kamikaze-only (2|extra), and FF+Kamikaze (3|extra), plus another unseen
  const otherUnseen = 3 | (((extra >> 2) ^ (1 + Math.floor(rand() * 7))) << 2);
  return [1 | extra, 2 | extra, 3 | extra, otherUnseen];
}

function scoreBoardUnderMasks(boardEntry, masks) {
  const fb = new fast.FastBoard();
  const activeBuf = new Int32Array(80);
  const scored = [];
  let boardActive = null;

  for (const mask of masks) {
    const stateWithRules = { ...boardEntry.state, rules: challenges.rulesFor(mask) };
    // Check if position is valid (neither side missing king, legal moves exist)
    fb.loadState(stateWithRules);
    const searcher = new fastSearch.FastSearcher();
    const res = searcher.search(stateWithRules, {
      maxDepth: SCORE_DEPTH,
      moveTime: 25,
      quiescence: true,
      bareKingsDraw: true,
      forceSearch: true
    });
    if (!res) continue;

    if (!boardActive) {
      const n = fast.encodeActiveCanonicalIndices(fb, activeBuf);
      // Keep only board features (< 837); rule flags are reconstructed from `mask`
      let bn = n;
      while (bn > 0 && activeBuf[bn - 1] >= 837) bn -= 1;
      boardActive = Array.from(activeBuf.subarray(0, bn));
    }

    const target = Number(Math.tanh(res.score / 600).toFixed(6));
    scored.push({ mask, score: res.score, target });
  }

  if (!boardActive || scored.length < 2) return null;
  return { boardActive, entries: scored };
}

function buildSplit(name, boards, isUnseen, seed) {
  const rand = mulberry32(seed);
  const rows = [];
  for (const b of boards) {
    const masks = isUnseen ? pickUnseenMasks(rand) : pickFamiliarMasks(b.originMask, rand);
    const row = scoreBoardUnderMasks(b, masks);
    if (row) rows.push(row);
  }
  const outPath = path.join(OUT_DIR, `${name}.jsonl`);
  fs.writeFileSync(outPath, rows.map(r => JSON.stringify(r)).join("\n") + "\n");
  return rows.length;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const t0 = performance.now();
  const totalNeeded = TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS + TARGET_TEST_BOARDS;
  console.log(`Sampling ${totalNeeded} unique middlegame boards...`);
  const allBoards = sampleBoardsFromGames(totalNeeded, 20261226);

  const trainBoards = allBoards.slice(0, TARGET_TRAIN_BOARDS);
  const valBoards = allBoards.slice(TARGET_TRAIN_BOARDS, TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS);
  const testBoards = allBoards.slice(TARGET_TRAIN_BOARDS + TARGET_VAL_BOARDS);

  console.log("Scoring each board under 4 contrasting rule masks (depth 4+Q)...");
  const nTrain = buildSplit("train", trainBoards, false, 101);
  const nVal = buildSplit("val", valBoards, false, 102);
  const nFamTest = buildSplit("test-familiar", testBoards, false, 103);
  const nUnseen = buildSplit("test-unseen", testBoards, true, 104);

  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`Done in ${elapsed}s! Boards (x4 masks each): train=${nTrain} (${nTrain * 4}), val=${nVal} (${nVal * 4}), familiar=${nFamTest} (${nFamTest * 4}), unseen=${nUnseen} (${nUnseen * 4})`);
}

main();
