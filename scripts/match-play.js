"use strict";

const {performance} = require("node:perf_hooks");
const {ChessGame} = require("../src/engine.js");
const {simpleMoveToUci} = require("./ai-common.js");
const {maskFor, playMove, encodeGame} = require("../src/challenges.js");
const {chooseHeuristicMove, expandMoveCandidates, searchPosition} = require("../src/computer-engines.js");

// Only checkmate and stalemate end a game under the site's rules. A threefold
// repetition is a benchmark stop, just like reaching the ply limit.
function completedScore(wins, losses, draws) {
  const finished = wins + losses + draws;
  return finished ? (wins + 0.5 * draws) / finished : null;
}

function positionKey({state, analysis}) {
  const {w, b} = state.castlingRights;
  const board = state.board.map(p => !p ? "." : p.color === "w" ? p.type.toUpperCase() : p.type).join("");
  // A double step only changes the position if en passant is actually legal.
  const ep = state.enPassant && analysis.legalMoves.some(move => move.isEnPassant)
    ? state.enPassant : null;
  return JSON.stringify([board, state.turn, w.k, w.q, b.k, b.q, maskFor(state.rules), ep]);
}

function matchStatus(game, visits, maxPlies) {
  if (game.analysis.status !== "active") {
    if (!["checkmate", "stalemate"].includes(game.analysis.status)) throw new Error("Invalid match position");
    return game.analysis.status;
  }
  const key = positionKey(game);
  const count = (visits.get(key) || 0) + 1;
  visits.set(key, count);
  if (count >= 3) return "repetition";
  return game.history.length >= maxPlies ? "moveLimit" : "active";
}

function decide(state, bot, options) {
  if (bot === "random") {
    const choices = expandMoveCandidates(state);
    const choice = choices[Math.floor(options.randomFn() * choices.length)];
    return {move: {...choice.move, promotion: choice.promotion}, depth: 0};
  }
  if (bot === "heuristic") return {move: chooseHeuristicMove(state, options), depth: 1};
  if (["hybrid", "model", "model-search"].includes(bot) &&
      !options.valueModel && !options.orderingValueModel && !options.policyModel && !options.leafEvaluator) {
    throw new Error("Hybrid requires a model");
  }
  return searchPosition(state, options);
}

// Keep tournament stops and timing out of the self-play / training generator.
function playMatch(config) {
  const game = new ChessGame(config.rules);
  const visits = new Map();
  const opening = config.opening || [];
  const moves = [];
  let status = matchStatus(game, visits, config.maxPlies);
  for (const uci of opening) {
    if (status !== "active") throw new Error("Opening extends past the end of the game");
    playMove(game, uci);
    status = matchStatus(game, visits, config.maxPlies);
  }
  while (status === "active") {
    const turn = game.state.turn;
    const white = turn === "w";
    const options = {
      ...(white ? config.whiteOptions : config.blackOptions),
      moveTime: config.moveTime, maxDepth: config.maxDepth, randomFn: config.randomFn
    };
    const start = performance.now();
    const choice = decide(game.state, white ? config.whiteBot : config.blackBot, options);
    const ms = performance.now() - start;
    if (!choice?.move) throw new Error("Missing move in " + config.gameId);
    const uci = simpleMoveToUci(choice.move);
    playMove(game, uci);
    moves.push({turn, uci, depth: choice.depth, nodes: choice.nodes, fallback: choice.fallback, ms});
    status = matchStatus(game, visits, config.maxPlies);
  }
  const plies = game.history.length;
  return {
    summary: {gameId: config.gameId, rules: game.state.rules, status, winner: game.analysis.winner,
      plies, moveCount: plies, replay: encodeGame(game)},
    moves
  };
}

module.exports = {completedScore, positionKey, matchStatus, playMatch};
