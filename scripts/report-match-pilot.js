#!/usr/bin/env node
"use strict";

// Keep the full search logs local. The smaller report includes every replay.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {analyzeState, applyMove, isInCheck, moveToUci} = require("../src/engine.js");
const {expandMoveCandidates} = require("../src/computer-engines.js");
const {decodeGame, playMove} = require("../src/challenges.js");
const {inputsForPlan, checkPlan, verifyGame, summarize, tally} = require("./match-pilot.js");
const {compareRepeats} = require("./repeat-analysis.js");
const {compareInputs, friendlyFireUsage} = require("./unseen-analysis.js");

function finished({status}) {
  return ["checkmate", "stalemate", "bareKings"].includes(status);
}

function countPairs(records) {
  const pairs = new Map();
  for (const {job, summary} of records) {
    const key = JSON.stringify([job.mask, job.opening, job.seed, job.mode, job.round]);
    if (!pairs.has(key)) pairs.set(key, {});
    const pair = pairs.get(key);
    assert.ok(!(job.side in pair), "Duplicate colour for " + job.gameId);
    pair[job.side] = finished(summary);
  }
  const counts = {both: 0, one: 0, neither: 0};
  for (const {w, b} of pairs.values()) {
    assert.ok(w !== undefined && b !== undefined, "Missing colour");
    counts[w && b ? "both" : w || b ? "one" : "neither"]++;
  }
  return counts;
}

// The overall scores can cover different games. Count changes from the
// hybrid's perspective and score the same starts, including the same colour.
function compareWithNormal(records, baseline, limits) {
  const transitions = {};
  const normal = [];
  const fixed = [];
  function outcome(game, side) {
    if (game.status === "checkmate") return game.winner === side ? "win" : "loss";
    return finished(game) ? "draw" : game.status;
  }
  assert.equal(records.length, baseline.games.length);
  for (const [i, record] of records.entries()) {
    const {job, summary} = record;
    const previous = baseline.games[i];
    assert.equal(job.gameId, previous.gameId);
    const from = outcome(previous, job.side);
    const to = outcome(summary, job.side);
    const row = transitions[from] ||= {};
    row[to] = (row[to] || 0) + 1;
    if (finished(previous) && finished(summary)) {
      normal.push({job, summary: previous});
      fixed.push(record);
    }
  }
  return {transitions, scoredInBoth: {normal: tally(normal, baseline.settings), fixed: tally(fixed, limits)}};
}

// Check legal moves on the boards that actually occurred. These are individual
// escapes, not a prediction of how the whole game would go without wrapping.
function auditGame({gameId, replay, opening}) {
  const moves = replay.split(".");
  const game = decodeGame(moves.slice(0, opening.length + 1).join("."));
  const escapePlies = [];
  const missedMates = [];
  let wraps = 0;
  for (let ply = opening.length + 1; ply < moves.length; ply++) {
    const {state, analysis} = game;
    if (state.rules.wrapAround && analysis.inCheck &&
        analyzeState({...state, rules: {...state.rules, wrapAround: false}}).status === "checkmate") {
      escapePlies.push(ply);
    }
    if (playMove(game, moves[ply]).move.crossesWrap) wraps++;
    if (game.analysis.status === "checkmate") continue;
    for (const {move, promotion} of expandMoveCandidates(state)) {
      const next = applyMove(state, move, promotion);
      if (isInCheck(next, next.turn) && analyzeState(next).status === "checkmate") {
        missedMates.push({ply, played: moves[ply], mate: moveToUci(move, promotion)});
        break;
      }
    }
  }
  return {gameId, wraps, escapePlies, missedMates};
}

function report(dir) {
  const read = name => JSON.parse(fs.readFileSync(path.join(dir, name + ".json"), "utf8"));
  const plan = read("plan");
  const input = inputsForPlan(plan);
  checkPlan(plan, input);
  const {settings, parent} = input;
  const records = plan.jobs.map((job, i) => {
    const record = read(job.gameId);
    verifyGame(record, job, settings, input.openings[i]);
    return record;
  });
  const results = summarize(records, settings);
  assert.deepEqual(results, read("results"));
  const repeated = settings.comparison === "repeat";
  const depths = {hybrid: {}, search: {}};
  const games = records.map(({job, summary, moves}) => {
    for (const {turn, depth} of moves) {
      const counts = turn === job.side ? depths.hybrid : depths.search;
      counts[depth] = (counts[depth] || 0) + 1;
    }
    const {status, winner, plies, replay} = summary;
    const game = {...job, status, winner, plies, replay};
    if (repeated) {
      // One digit per decision, excluding the four prescribed half-moves.
      game.searchDepths = moves.map(m => m.depth).join("");
      game.elapsedMs = moves.map(m => Math.round(m.ms));
    }
    return game;
  });
  const distinctReplays = new Set(games.map(game => game.replay)).size;
  const comparison = settings.comparison === "wrap" && {
    pairsByMask: Object.fromEntries([18, 22].map(mask => [mask, countPairs(records.filter(r => r.job.mask === mask))])),
    audit: games.map(auditGame)
  };
  if (input.baseline) {
    comparison.baselineSha256 = input.baselineSha256;
    comparison.vsNormal = compareWithNormal(records, input.baseline, settings);
  }
  const extension = parent && {
    parentSha256: input.parentSha256,
    previouslyCapped: tally(records.filter((r, i) => parent.games[i].status === "moveLimit"), settings),
    gamesWithNewMoves: records.filter(r => r.moves.length).length,
    newPlies: records.reduce((n, r) => n + r.moves.length, 0),
    depths
  };
  const repeats = repeated && {
    rounds: Array.from({length: settings.rounds}, (_, i) => {
      const round = records.filter(r => r.job.round === i + 1);
      return {round: i + 1, ...tally(round, settings), pairsFinished: countPairs(round)};
    }),
    variation: compareRepeats(games, settings.rounds)
  };
  const unseen = settings.comparison === "unseen" && {
    inputComparison: compareInputs(games, settings), friendlyFire: friendlyFireUsage(games)
  };
  return {settings, repetitionAware: plan.repetitionAware, node: plan.node, source: plan.source, models: plan.models,
    ...results, pairsFinished: countPairs(records), distinctReplays, ...(extension ? {extension} : {depths}),
    ...comparison, ...repeats, ...unseen, games};
}

if (require.main === module) {
  const dir = process.argv[2] || path.join(__dirname, "../ml/experiments/normal-pilot-v2");
  const result = report(dir);
  if (result.variation || result.inputComparison) {
    // Keep the larger reports compact with one line per game.
    const {games, ...summary} = result;
    const header = JSON.stringify(summary, null, 2).slice(0, -2);
    console.log(header + ',\n  "games": [\n' + games.map(g => "    " + JSON.stringify(g)).join(",\n") + "\n  ]\n}");
  } else console.log(JSON.stringify(result, null, 2));
}

module.exports = {countPairs, auditGame, compareWithNormal};
