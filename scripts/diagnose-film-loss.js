#!/usr/bin/env node
"use strict";

// Controlled ablation to decompose why Fast+FiLM lost 46 of 51 completed games:
//   Arm 1 (Eval only, equal depth):   Fixed depth 3+Q, FiLM 15% blend vs Plain (no clock)
//   Arm 2 (Pure FiLM, equal depth):   Fixed depth 3+Q, FiLM 100% blend vs Plain (no clock)
//   Arm 3 (Depth/speed only, clocked): Equal clock (60ms/move), FiLM 0%-effect (1e-12 blend, full NNUE cost) vs Plain
//   Arm 4 (Combined, clocked):         Equal clock (60ms/move), FiLM 15% blend vs Plain
// All arms play the exact same 62 color-balanced starts (all 31 variants x White/Black).

const { performance } = require("node:perf_hooks");
const engine = require("../src/engine.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");
const filmSpec = require("../assets/models/variant-film-v1.json");

const MAX_PLIES = 140;
const OPENINGS = [
  ["e2e4", "e7e5"],
  ["d2d4", "d7d5"],
  ["c2c4", "e7e5"],
  ["g1f3", "d7d5"],
  ["b1c3", "d7d5"],
  ["e2e4", "c7c5"],
  ["d2d4", "g8f6"],
  ["g2g3", "d7d5"]
];

function estimateElo(pct) {
  if (pct <= 0) return -400;
  if (pct >= 1) return 400;
  return -400 * Math.log10((1 - pct) / pct);
}

function runArm(label, config, filmEval) {
  const t0 = performance.now();
  let wins = 0, losses = 0, draws = 0, limits = 0;
  let filmDepthSum = 0, filmMoves = 0, filmNpsSum = 0;
  let plainDepthSum = 0, plainMoves = 0, plainNpsSum = 0;

  for (let mask = 1; mask <= 31; mask += 1) {
    const opening = OPENINGS[(mask - 1) % OPENINGS.length];
    for (const filmColor of ["w", "b"]) {
      const game = new engine.ChessGame(challenges.rulesFor(mask));
      for (const uci of opening) challenges.playMove(game, uci);

      const sFilm = new fastSearch.FastSearcher();
      const sPlain = new fastSearch.FastSearcher();
      const fb = new fast.FastBoard();
      const histLo = new Uint32Array(MAX_PLIES + 10);
      const histHi = new Uint32Array(MAX_PLIES + 10);
      let histLen = 0;
      const visits = new Map();
      let outcome = null;

      for (let ply = 0; ply < MAX_PLIES; ply += 1) {
        if (game.analysis.status !== "active") break;
        fb.loadState(game.state);
        if (fb.isBareKings()) { outcome = "draw"; break; }

        const repKey = fb.hashLo + ":" + fb.hashHi;
        const seen = (visits.get(repKey) || 0) + 1;
        visits.set(repKey, seen);
        if (seen >= 3) { outcome = "draw"; break; }

        const isFilm = game.state.turn === filmColor;
        const searcher = isFilm ? sFilm : sPlain;
        const opts = {
          bareKingsDraw: true,
          quiescence: true,
          historyHashes: { lo: histLo.subarray(0, histLen), hi: histHi.subarray(0, histLen) },
          fastLeafEvaluator: isFilm ? filmEval : null,
          modelBlendWeight: isFilm ? config.blend : 0
        };
        if (config.moveTime) opts.moveTime = config.moveTime;
        if (config.maxDepth) opts.maxDepth = config.maxDepth;

        const res = searcher.search(game.state, opts);
        if (!res || !res.move) break;

        if (isFilm) {
          filmDepthSum += res.depth;
          filmNpsSum += res.nps;
          filmMoves += 1;
        } else {
          plainDepthSum += res.depth;
          plainNpsSum += res.nps;
          plainMoves += 1;
        }

        histLo[histLen] = fb.hashLo;
        histHi[histLen] = fb.hashHi;
        histLen += 1;

        const applied = game.move(res.move.from.x, res.move.from.y, res.move.to.x, res.move.to.y, res.move.promotion);
        if (!applied.ok) throw new Error("Illegal move");
      }

      if (outcome === "draw" || game.analysis.status === "stalemate") {
        draws += 1;
      } else if (game.analysis.status === "checkmate") {
        if (game.analysis.winner === filmColor) wins += 1;
        else losses += 1;
      } else {
        limits += 1;
      }
    }
  }

  const finished = wins + losses + draws;
  const pts = wins + 0.5 * draws;
  const pct = finished > 0 ? pts / finished : 0.5;
  const elo = Math.round(estimateElo(pct));
  const avgFD = (filmDepthSum / Math.max(1, filmMoves)).toFixed(2);
  const avgPD = (plainDepthSum / Math.max(1, plainMoves)).toFixed(2);
  const avgFNps = Math.round(filmNpsSum / Math.max(1, filmMoves));
  const avgPNps = Math.round(plainNpsSum / Math.max(1, plainMoves));
  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);

  console.log(
    `${label.padEnd(34)} | ${String(wins).padStart(2)}W-${String(losses).padStart(2)}L-${String(draws).padStart(2)}D (${String(limits).padStart(2)} lim) | ` +
    `Score: ${pts.toFixed(1).padStart(4)}/${String(finished).padStart(2)} (${(pct * 100).toFixed(1).padStart(5)}%, ${elo >= 0 ? "+" : ""}${elo} Elo) | ` +
    `AvgDepth: FiLM=${avgFD} vs Plain=${avgPD} | NPS: ${Math.round(avgFNps / 1000)}k vs ${Math.round(avgPNps / 1000)}k (${elapsed}s)`
  );
}

function main() {
  const filmEval = fastSearch.createFastValueEvaluator(filmSpec);
  console.log("Running 4-arm controlled ablation across all 31 variants (62 games per arm)...\n");
  runArm("1. Equal Depth (d=3+Q) FiLM 15%", { maxDepth: 3, blend: 0.15 }, filmEval);
  runArm("2. Equal Depth (d=3+Q) FiLM 100%", { maxDepth: 3, blend: 1.0 }, filmEval);
  runArm("3. Clocked (60ms) Speed-Only 0%", { moveTime: 60, blend: 1e-12 }, filmEval);
  runArm("4. Clocked (60ms) FiLM 15%", { moveTime: 60, blend: 0.15 }, filmEval);
}

main();
