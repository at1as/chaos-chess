"use strict";

const assert = require("node:assert/strict");

function outcome(game) {
  if (game.status === "checkmate") return game.winner === game.side ? "win" : "loss";
  if (game.status === "stalemate" || game.status === "bareKings") return "draw";
  assert.ok(["moveLimit", "repetition"].includes(game.status));
  return game.status;
}

function scored(result) {
  return ["win", "draw", "loss"].includes(result);
}

// After the first different move, the positions and repetition histories
// can differ even if the games later reach the same board.
function firstChange(group) {
  const {opening, side} = group[0];
  const moves = group.map(g => g.replay.split(".").slice(opening.length + 1));
  let depthVaried = false;
  for (let i = 0; i < moves[0].length; i++) {
    const choices = moves.map(line => line[i]);
    assert.ok(choices.every(Boolean), "One game ended on a shared prefix");
    const depths = group.map(g => Number(g.searchDepths[i]));
    if (new Set(depths).size > 1) depthVaried = true;
    if (new Set(choices).size > 1) {
      const ply = opening.length + i + 1;
      const turn = ply % 2 ? "w" : "b";
      return {depthVaried, first: {ply, player: side === turn ? "hybrid" : "search", choices, depths}};
    }
  }
  assert.ok(moves.every(line => line.length === moves[0].length));
  return {depthVaried, first: null};
}

function compareRepeats(games, rounds) {
  const groups = new Map();
  for (const game of games) {
    const {opening, mask, side, seed, mode, searchDepths, elapsedMs, plies} = game;
    assert.match(searchDepths, /^[0-4]+$/);
    assert.equal(searchDepths.length, plies - opening.length);
    assert.equal(elapsedMs.length, searchDepths.length);
    assert.ok(elapsedMs.every(t => Number.isInteger(t) && t >= 0));
    const key = JSON.stringify([opening, mask, side, seed, mode]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(game);
  }
  const starts = [];
  const matchedRounds = Array.from({length: rounds}, (_, i) => ({round: i + 1, wins: 0, losses: 0, draws: 0}));
  const totals = {starts: groups.size, depthVaried: 0, changedMoves: 0, changedOutcome: 0,
    allScored: 0, mixedCompletion: 0, noneScored: 0, changedScore: 0, oppositeWinners: 0};
  // Each triple contributes three overlapping comparisons. These measure
  // disagreement between two attempts, not three independent observations.
  const comparisons = {pairs: 0, sameReplay: 0, bothScored: 0, changedScore: 0,
    oppositeWinners: 0, oneScored: 0, neitherScored: 0};
  for (const group of groups.values()) {
    group.sort((a, b) => a.round - b.round);
    assert.deepEqual(group.map(g => g.round), Array.from({length: rounds}, (_, i) => i + 1));
    const {opening, mask, side} = group[0];
    const outcomes = group.map(outcome);
    const scores = outcomes.filter(scored);
    const {depthVaried, first} = firstChange(group);
    const distinct = new Set(group.map(g => g.replay)).size;
    starts.push({opening: opening.join(" "), mask, side, outcomes, distinct, depthVaried, first});
    if (depthVaried) totals.depthVaried++;
    if (first) totals.changedMoves++;
    if (new Set(outcomes).size > 1) totals.changedOutcome++;
    if (scores.length === rounds) {
      totals.allScored++;
      for (const [i, score] of scores.entries()) {
        const key = {win: "wins", loss: "losses", draw: "draws"}[score];
        matchedRounds[i][key]++;
      }
    } else if (scores.length) totals.mixedCompletion++;
    else totals.noneScored++;
    if (new Set(scores).size > 1) totals.changedScore++;
    if (scores.includes("win") && scores.includes("loss")) totals.oppositeWinners++;
    for (let i = 0; i < rounds; i++) {
      for (let j = i + 1; j < rounds; j++) {
        const a = outcomes[i], b = outcomes[j];
        comparisons.pairs++;
        if (group[i].replay === group[j].replay) {
          assert.equal(a, b);
          comparisons.sameReplay++;
        }
        if (scored(a) && scored(b)) {
          comparisons.bothScored++;
          if (a !== b) comparisons.changedScore++;
          if (a !== b && a !== "draw" && b !== "draw") comparisons.oppositeWinners++;
        } else if (scored(a) || scored(b)) comparisons.oneScored++;
        else comparisons.neitherScored++;
      }
    }
  }
  return {totals, matchedRounds, comparisons, starts};
}

// After the timed run, put each player back on the first board where its
// three games diverged. Recompute the recorded choices without a deadline.
function replayChanges(report, evaluate) {
  const {decodeGame, playMove} = require("../src/challenges.js");
  const {chooseHeuristicMove, searchPosition} = require("../src/computer-engines.js");
  const {matchStatus} = require("./match-play.js");
  const {simpleMoveToUci} = require("./ai-common.js");
  const {games, settings, variation} = report;
  assert.deepEqual(compareRepeats(games, settings.rounds), variation);
  let positions = 0, decisions = 0;
  for (const {first, opening, mask, side} of variation.starts) {
    if (!first) continue;
    const row = games.find(g => g.opening.join(" ") === opening && g.mask === mask && g.side === side);
    const game = decodeGame(String(mask));
    const visits = new Map();
    const active = () => matchStatus(game, visits, settings.maxPlies, settings.bareKingsDraw);
    assert.equal(active(), "active");
    for (const uci of row.replay.split(".").slice(1, first.ply)) {
      playMove(game, uci);
      assert.equal(active(), "active");
    }
    const options = {bareKingsDraw: settings.bareKingsDraw, positionCounts: visits};
    if (game.state.turn === side) {
      options.leafEvaluator = evaluate;
      options.modelBlendWeight = settings.modelBlendWeight;
    }
    const moves = new Map();
    for (const [i, maxDepth] of first.depths.entries()) {
      if (!moves.has(maxDepth)) {
        const move = maxDepth === 0 ? chooseHeuristicMove(game.state, options)
          : searchPosition(game.state, {...options, maxDepth, moveTime: 0}).move;
        moves.set(maxDepth, simpleMoveToUci(move));
      }
      assert.equal(moves.get(maxDepth), first.choices[i], row.gameId + " depth " + maxDepth);
      decisions++;
    }
    positions++;
  }
  return {positions, decisions};
}

if (require.main === module) {
  const fs = require("node:fs");
  const path = require("node:path");
  const {createHash} = require("node:crypto");
  const {createValueModelEvaluator} = require("../src/computer-engines.js");
  const {repeatInputs} = require("./match-pilot.js");
  const report = JSON.parse(fs.readFileSync(process.argv[2] ||
    path.join(__dirname, "../experiments/results/friendly-fire-kamikaze-v1/normal-repeat.json"), "utf8"));
  const input = repeatInputs();
  assert.deepEqual(report.settings, input.settings);
  assert.equal(report.repetitionAware, true);
  assert.deepEqual(report.games.map(({status, winner, plies, replay, searchDepths, elapsedMs, ...job}) => job), input.jobs);
  const file = "rules-55.json";
  const bytes = fs.readFileSync(path.join(__dirname, "../ml/experiments/friendly-fire-kamikaze-models", file));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), report.models.find(m => m.file === file).sha256);
  const result = replayChanges(report, createValueModelEvaluator(JSON.parse(bytes)));
  console.log("Verified", result.decisions, "choices at", result.positions, "positions without a clock");
}

module.exports = {compareRepeats, replayChanges};
