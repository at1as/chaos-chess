#!/usr/bin/env node
"use strict";

// Color-balanced 62-game match (2 games per variant across all 31 variants)
// comparing FastSearcher + Incremental Contrastive FiLM NNUE vs FastSearcher plain.
// Uses matched 2-ply openings so White and Black play the exact same opening from both sides.

const { performance } = require("node:perf_hooks");
const engine = require("../src/engine.js");
const computer = require("../src/computer-engines.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");
const filmSpec = require("../assets/models/variant-film-v1.json");

const MOVE_TIME = 120; // ms per move
const MAX_PLIES = 140;
const BLEND_WEIGHT = 0.15;

// Diverse, legal 2-ply openings (standard chess moves that are legal in all 31 variants)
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

function playGame(mask, opening, filmColor, filmEval) {
  const game = new engine.ChessGame(challenges.rulesFor(mask));
  for (const uci of opening) {
    challenges.playMove(game, uci);
  }
  const sFilm = new fastSearch.FastSearcher();
  const sPlain = new fastSearch.FastSearcher();
  const fb = new fast.FastBoard();
  const histLo = new Uint32Array(MAX_PLIES + 10);
  const histHi = new Uint32Array(MAX_PLIES + 10);
  let histLen = 0;
  const visits = new Map();

  for (let ply = 0; ply < MAX_PLIES; ply += 1) {
    if (game.analysis.status !== "active") break;
    fb.loadState(game.state);
    if (fb.isBareKings()) return { status: "draw", winner: null, plies: ply };

    const repKey = fb.hashLo + ":" + fb.hashHi;
    const seen = (visits.get(repKey) || 0) + 1;
    visits.set(repKey, seen);
    if (seen >= 3) return { status: "draw", winner: null, plies: ply };

    const isFilm = game.state.turn === filmColor;
    const searcher = isFilm ? sFilm : sPlain;
    const res = searcher.search(game.state, {
      moveTime: MOVE_TIME,
      bareKingsDraw: true,
      quiescence: true,
      historyHashes: { lo: histLo.subarray(0, histLen), hi: histHi.subarray(0, histLen) },
      fastLeafEvaluator: isFilm ? filmEval : null,
      modelBlendWeight: isFilm ? BLEND_WEIGHT : 0
    });
    if (!res || !res.move) break;

    histLo[histLen] = fb.hashLo;
    histHi[histLen] = fb.hashHi;
    histLen += 1;

    const applied = game.move(res.move.from.x, res.move.from.y, res.move.to.x, res.move.to.y, res.move.promotion);
    if (!applied.ok) throw new Error("Illegal move in Elo match");
  }

  if (game.analysis.status === "checkmate") {
    return { status: "checkmate", winner: game.analysis.winner, plies: game.history.length };
  }
  if (game.analysis.status === "stalemate") {
    return { status: "draw", winner: null, plies: game.history.length };
  }
  return { status: "limit", winner: null, plies: game.history.length };
}

function estimateElo(scorePct) {
  if (scorePct <= 0) return -400;
  if (scorePct >= 1) return 400;
  return -400 * Math.log10((1 - scorePct) / scorePct);
}

function main() {
  const t0 = performance.now();
  const filmEval = fastSearch.createFastValueEvaluator(filmSpec);
  let wins = 0, losses = 0, draws = 0, limits = 0;
  let uWins = 0, uLosses = 0, uDraws = 0, uLimits = 0;

  for (let mask = 1; mask <= 31; mask += 1) {
    const opening = OPENINGS[(mask - 1) % OPENINGS.length];
    const isUnseen = (mask & 3) === 3;
    for (const filmColor of ["w", "b"]) {
      const res = playGame(mask, opening, filmColor, filmEval);
      if (res.status === "checkmate") {
        if (res.winner === filmColor) {
          wins += 1;
          if (isUnseen) uWins += 1;
        } else {
          losses += 1;
          if (isUnseen) uLosses += 1;
        }
      } else if (res.status === "draw") {
        draws += 1;
        if (isUnseen) uDraws += 1;
      } else {
        limits += 1;
        if (isUnseen) uLimits += 1;
      }
    }
  }

  const finished = wins + losses + draws;
  const points = wins + 0.5 * draws;
  const pct = finished > 0 ? points / finished : 0.5;
  const elo = estimateElo(pct);

  const uFinished = uWins + uLosses + uDraws;
  const uPoints = uWins + 0.5 * uDraws;
  const uPct = uFinished > 0 ? uPoints / uFinished : 0.5;

  const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
  console.log(`=== 62-Game Color-Balanced Match: Fast+FiLM (15% blend) vs Fast Plain (${MOVE_TIME}ms/move, ${elapsed}s) ===`);
  console.log(`All 31 variants (62 games): FiLM ${wins}W - ${losses}L - ${draws}D (${limits} move-limit)`);
  console.log(`Finished score: ${points}/${finished} (${(pct * 100).toFixed(1)}%, est. Elo ${elo >= 0 ? "+" : ""}${Math.round(elo)})`);
  console.log(`Unseen FF+Kamikaze (16 games): FiLM ${uWins}W - ${uLosses}L - ${uDraws}D (${uLimits} move-limit) -> ${uPoints}/${uFinished} (${(uPct * 100).toFixed(1)}%)`);
}

main();
