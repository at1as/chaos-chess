#!/usr/bin/env node
"use strict";

const { performance } = require("node:perf_hooks");
const engine = require("../src/engine.js");
const computer = require("../src/computer-engines.js");
const challenges = require("../src/challenges.js");
const fastSearch = require("../src/fast-search.js");
const tactics = require("../experiments/friendly-fire-tactics.json");
const modelSpec = require("../assets/models/variant-ml-hybrid-v1.json");

function buildTacticState(pair, pieceToAdd) {
  const pieces = (pair.pieces + " " + pieceToAdd).split(" ").map(code => ({
    color: code[0],
    type: code[1],
    square: code.slice(2)
  }));
  return engine.createStateFromPieces(pieces, {
    turn: pair.turn,
    rules: challenges.rulesFor(pair.mask),
    castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } }
  });
}

function benchDepthAndSpeed() {
  console.log("=== 1. Completed Depth & Speed at 600ms (Normal) ===");
  const masks = [
    [1, "Friendly fire"],
    [2, "Kamikaze"],
    [3, "Friendly fire + Kamikaze"],
    [4, "Wrap around"],
    [22, "Kamikaze + Wrap + Jump"],
    [31, "All five"]
  ];
  const fastEval = fastSearch.createFastValueEvaluator(modelSpec);
  const legEval = computer.createValueModelEvaluator(modelSpec);

  for (const [mask, label] of masks) {
    const state = engine.createState(challenges.rulesFor(mask));
    const legStart = performance.now();
    const leg = computer.searchPosition(state, { moveTime: 600, maxDepth: 16 });
    const legMs = performance.now() - legStart;

    const searcher = new fastSearch.FastSearcher();
    const fst = searcher.search(state, { moveTime: 600 });

    const searcherNN = new fastSearch.FastSearcher();
    const fstNN = searcherNN.search(state, { moveTime: 600, fastLeafEvaluator: fastEval, modelBlendWeight: 0.1 });

    // Also measure fixed depth 3 time for direct apples-to-apples speedup
    const t0 = performance.now();
    computer.searchPosition(state, { maxDepth: 3 });
    const legD3 = performance.now() - t0;

    const searcherD3 = new fastSearch.FastSearcher();
    const fstD3 = searcherD3.search(state, { maxDepth: 3, quiescence: false });

    console.log(
      `[mask=${String(mask).padStart(2)} ${label.padEnd(24)}] ` +
      `Legacy 600ms: d=${leg.depth} (${leg.nodes} nodes, ${Math.round(legMs)}ms) | ` +
      `Fast 600ms: d=${fst.depth} (${fst.nodes} nodes, ${fst.nps} nps) | ` +
      `Fast+NN 600ms: d=${fstNN.depth} (${fstNN.nps} nps) | ` +
      `Depth-3 no-Q speedup: ${(legD3 / Math.max(0.01, fstD3.elapsedMs)).toFixed(1)}x (${legD3.toFixed(0)}ms -> ${fstD3.elapsedMs.toFixed(1)}ms)`
    );
  }
  // Keep reference evaluator lint-clean
  void legEval;
}

function benchTactics() {
  console.log("\n=== 2. 128 Friendly-Fire + Kamikaze Tactical Pairs (FastSearcher @ 100ms) ===");
  const searcher = new fastSearch.FastSearcher();
  let foundWin = 0;
  let avoidedLoss = 0;
  let bothRight = 0;
  let foundOther = 0;
  const t0 = performance.now();

  for (const pair of tactics) {
    const winState = buildTacticState(pair, pair.win);
    const lossState = buildTacticState(pair, pair.loss);
    const rWin = searcher.search(winState, { moveTime: 100 });
    const rLoss = searcher.search(lossState, { moveTime: 100 });

    const wOk = rWin && rWin.uci === pair.capture;
    const lAvoid = rLoss && rLoss.uci !== pair.capture;
    const lOther = rLoss && rLoss.uci === pair.other;

    if (wOk) foundWin += 1;
    if (lAvoid) avoidedLoss += 1;
    if (wOk && lAvoid) bothRight += 1;
    if (lOther) foundOther += 1;
  }

  const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
  console.log(
    `Solved winning sacrifice: ${foundWin}/128 | Avoided losing sacrifice: ${avoidedLoss}/128 | ` +
    `Got both right: ${bothRight}/128 | Found alt mate-in-2: ${foundOther}/128 (${elapsed}s total)`
  );
}

function playQuickGame(mask, fastColor, moveTime, maxPlies) {
  const game = new engine.ChessGame(challenges.rulesFor(mask));
  const searcher = new fastSearch.FastSearcher();
  const visits = new Map();

  for (let ply = 0; ply < maxPlies; ply += 1) {
    if (game.analysis.status !== "active") break;
    if (computer.bareKings(game.state)) return { status: "draw", winner: null, plies: ply };
    const key = computer.repetitionKey(game.state, game.analysis);
    const seen = (visits.get(key) || 0) + 1;
    visits.set(key, seen);
    if (seen >= 3) return { status: "draw", winner: null, plies: ply };

    let move;
    if (game.state.turn === fastColor) {
      const res = searcher.search(game.state, {
        moveTime,
        historyStates: game.history.map(h => h.state),
        bareKingsDraw: true
      });
      move = res ? res.move : null;
    } else {
      const res = computer.searchPosition(game.state, {
        moveTime,
        positionCounts: visits,
        bareKingsDraw: true
      });
      move = res ? res.move : null;
    }

    if (!move) break;
    const applied = game.move(move.from.x, move.from.y, move.to.x, move.to.y, move.promotion);
    if (!applied.ok) throw new Error("Illegal move in match");
  }

  if (game.analysis.status === "checkmate") {
    return { status: "checkmate", winner: game.analysis.winner, plies: game.history.length };
  }
  return { status: game.analysis.status === "stalemate" ? "draw" : "limit", winner: null, plies: game.history.length };
}

function benchMatch() {
  console.log("\n=== 3. Head-to-Head: FastSearcher vs Legacy Variant Search (150ms/move, color-balanced) ===");
  const masks = [1, 2, 3, 4, 22, 31];
  let wins = 0, losses = 0, draws = 0, limits = 0;

  for (const mask of masks) {
    for (const fastColor of ["w", "b"]) {
      const res = playQuickGame(mask, fastColor, 150, 140);
      if (res.status === "checkmate") {
        if (res.winner === fastColor) wins += 1;
        else losses += 1;
      } else if (res.status === "draw") {
        draws += 1;
      } else {
        limits += 1;
      }
      console.log(`  mask=${String(mask).padStart(2)} fast=${fastColor}: ${res.status}${res.winner ? " (" + (res.winner === fastColor ? "Fast" : "Legacy") + " wins)" : ""} in ${res.plies} plies`);
    }
  }
  console.log(`Summary (12 games): Fast ${wins}W - ${losses}L - ${draws}D (${limits} move-limit)`);
}

benchDepthAndSpeed();
benchTactics();
benchMatch();
