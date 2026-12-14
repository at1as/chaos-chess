"use strict";

const {performance} = require("node:perf_hooks");
const {ChessGame} = require("../src/engine.js");
const {simpleMoveToUci} = require("./ai-common.js");
const {playMove, encodeGame} = require("../src/challenges.js");
const {bareKings, chooseHeuristicMove, expandMoveCandidates, repetitionKey, searchPosition} = require("../src/computer-engines.js");

// Bare kings are a benchmark draw. Threefold repetition and the ply limit
// are unscored stops. The older pilots predate the bare kings rule.
function completedScore(wins, losses, draws) {
  const finished = wins + losses + draws;
  return finished ? (wins + 0.5 * draws) / finished : null;
}

function positionKey({state, analysis}) {
  return repetitionKey(state, analysis);
}

function matchStatus(game, visits, maxPlies, bareKingsDraw = true) {
  if (game.analysis.status !== "active") {
    if (!["checkmate", "stalemate"].includes(game.analysis.status)) throw new Error("Invalid match position");
    return game.analysis.status;
  }
  if (bareKingsDraw && bareKings(game.state)) return "bareKings";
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
  const bareKingsDraw = config.bareKingsDraw !== false;
  const currentStatus = () => matchStatus(game, visits, config.maxPlies, bareKingsDraw);
  let status = currentStatus();
  for (const uci of opening) {
    if (status !== "active") throw new Error("Opening extends past the end of the game");
    playMove(game, uci);
    status = currentStatus();
  }
  while (status === "active") {
    const turn = game.state.turn;
    const white = turn === "w";
    const options = {
      ...(white ? config.whiteOptions : config.blackOptions),
      positionCounts: config.repetitionAware ? visits : undefined,
      bareKingsDraw,
      moveTime: config.moveTime, maxDepth: config.maxDepth, randomFn: config.randomFn
    };
    const start = performance.now();
    const choice = decide(game.state, white ? config.whiteBot : config.blackBot, options);
    const ms = performance.now() - start;
    if (!choice?.move) throw new Error("Missing move in " + config.gameId);
    const uci = simpleMoveToUci(choice.move);
    playMove(game, uci);
    moves.push({turn, uci, depth: choice.depth, nodes: choice.nodes, fallback: choice.fallback, ms});
    status = currentStatus();
  }
  const plies = game.history.length;
  return {
    summary: {gameId: config.gameId, rules: game.state.rules, status, winner: game.analysis.winner,
      plies, moveCount: plies, replay: encodeGame(game)},
    moves
  };
}

module.exports = {completedScore, positionKey, matchStatus, playMatch};
