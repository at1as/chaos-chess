#!/usr/bin/env node
"use strict";

// Generate a high-quality, leak-free multi-variant dataset using FastSearcher
// (depth 4-5 with quiescence) + real game outcomes.
// Holds out all 8 variants where BOTH Friendly Fire and Kamikaze are active
// so we can measure true zero-shot rule-composition generalization.

const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const engine = require("../src/engine.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");

const OUT_DIR = path.join(__dirname, "..", "ml", "experiments", "fast-film-v1");
const GAMES_PER_FAMILIAR = 8;  // 23 familiar variants * 8 = 184 games
const GAMES_PER_UNSEEN = 6;    // 8 unseen FF+Kamikaze variants * 6 = 48 games
const SEARCH_DEPTH = 4;        // depth 4 + quiescence (~10-30x stronger than legacy depth 2!)
const MAX_PLIES = 96;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playSelfPlayGame(mask, seed) {
  const rand = mulberry32(seed);
  const rules = challenges.rulesFor(mask);
  const game = new engine.ChessGame(rules);
  const searcher = new fastSearch.FastSearcher();
  const fb = new fast.FastBoard();
  const activeBuf = new Int32Array(80);
  const samples = [];
  const visits = new Map();
  const histLo = new Uint32Array(MAX_PLIES + 4);
  const histHi = new Uint32Array(MAX_PLIES + 4);
  let histLen = 0;

  // Randomize 3-4 opening plies for opening diversity
  const randomOpeningPlies = 3 + Math.floor(rand() * 2);

  for (let ply = 0; ply < MAX_PLIES; ply += 1) {
    if (game.analysis.status !== "active") break;
    fb.loadState(game.state);
    if (fb.isBareKings()) {
      return { mask, outcome: 0, status: "bareKings", samples };
    }

    const repKey = fb.hashLo + ":" + fb.hashHi;
    const seen = (visits.get(repKey) || 0) + 1;
    visits.set(repKey, seen);
    if (seen >= 3) {
      return { mask, outcome: 0, status: "repetition", samples };
    }

    let chosenMove = null;
    let searchScore = null;

    if (ply < randomOpeningPlies) {
      const legal = game.getAllLegalMoves();
      if (legal.length === 0) break;
      const pick = legal[Math.floor(rand() * legal.length)];
      chosenMove = { from: pick.from, to: pick.to, promotion: pick.promotion };
    } else {
      const res = searcher.search(game.state, {
        maxDepth: SEARCH_DEPTH,
        moveTime: 35,
        quiescence: true,
        bareKingsDraw: true,
        historyHashes: { lo: histLo.subarray(0, histLen), hi: histHi.subarray(0, histLen) }
      });
      if (!res || !res.move) break;
      chosenMove = res.move;
      searchScore = res.score;

      // Record position (skip trivial forced-mate extremes if score is exact mate? Keep capped via tanh!)
      const nActive = fast.encodeActiveCanonicalIndices(fb, activeBuf);
      // Store compact active indices (sorted ints in 0..841) instead of 842 dense ints!
      samples.push({
        mask,
        ply,
        turn: game.state.turn,
        active: Array.from(activeBuf.subarray(0, nActive)),
        searchScore
      });

      if (ply < 14 && rand() < 0.08) {
        const legal = game.getAllLegalMoves();
        const alt = legal[Math.floor(rand() * legal.length)];
        chosenMove = { from: alt.from, to: alt.to, promotion: alt.promotion };
      }
    }

    histLo[histLen] = fb.hashLo;
    histHi[histLen] = fb.hashHi;
    histLen += 1;
    const applied = game.move(chosenMove.from.x, chosenMove.from.y, chosenMove.to.x, chosenMove.to.y, chosenMove.promotion);
    if (!applied.ok) break;
  }

  let outcome = 0; // from White's perspective
  let status = game.analysis.status;
  if (status === "checkmate") {
    outcome = game.analysis.winner === "w" ? 1 : -1;
  } else if (status === "active") {
    status = "limit";
    // Use final search score sign if game hit move limit
    if (samples.length > 0) {
      const last = samples[samples.length - 1];
      const whiteScore = last.turn === "w" ? last.searchScore : -last.searchScore;
      outcome = Math.tanh(whiteScore / 600);
    }
  }

  return { mask, outcome, status, samples };
}

function writeSplit(filePath, games) {
  const lines = [];
  for (const g of games) {
    for (const s of g.samples) {
      const sideOutcome = s.turn === "w" ? g.outcome : -g.outcome;
      const scoreTarget = Math.tanh(s.searchScore / 600);
      // Blend 70% depth-4+Q search score with 30% real game outcome
      const target = 0.70 * scoreTarget + 0.30 * sideOutcome;
      lines.push(JSON.stringify({
        mask: s.mask,
        active: s.active,
        target: Number(target.toFixed(6)),
        scoreTarget: Number(scoreTarget.toFixed(6)),
        outcome: Number(sideOutcome.toFixed(4))
      }));
    }
  }
  fs.writeFileSync(filePath, lines.join("\n") + "\n");
  return lines.length;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const t0 = performance.now();

  const familiarTrain = [];
  const familiarVal = [];
  const familiarTest = [];
  const unseenTest = [];

  let seed = 10001;
  let totalGames = 0;

  for (let mask = 1; mask <= 31; mask += 1) {
    const isUnseen = (mask & 3) === 3; // Both Friendly Fire (1) and Kamikaze (2)
    const count = isUnseen ? GAMES_PER_UNSEEN : GAMES_PER_FAMILIAR;

    for (let i = 0; i < count; i += 1) {
      const g = playSelfPlayGame(mask, seed++);
      totalGames += 1;
      if (isUnseen) {
        unseenTest.push(g);
      } else if (i < count - 2) {
        familiarTrain.push(g);
      } else if (i === count - 2) {
        familiarVal.push(g);
      } else {
        familiarTest.push(g);
      }
    }
  }

  const nTrain = writeSplit(path.join(OUT_DIR, "train.jsonl"), familiarTrain);
  const nVal = writeSplit(path.join(OUT_DIR, "val.jsonl"), familiarVal);
  const nFamTest = writeSplit(path.join(OUT_DIR, "test-familiar.jsonl"), familiarTest);
  const nUnseen = writeSplit(path.join(OUT_DIR, "test-unseen.jsonl"), unseenTest);

  const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
  console.log(`Generated ${totalGames} depth-${SEARCH_DEPTH}+Q games in ${elapsed}s`);
  console.log(`  train: ${nTrain} | val: ${nVal} | test-familiar: ${nFamTest} | test-unseen (FF+Kamikaze): ${nUnseen}`);
}

main();
