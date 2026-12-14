#!/usr/bin/env node
"use strict";

// Keep the full search logs local. The smaller report includes every replay.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {inputs, checkPlan, verifyGame, summarize, tally} = require("./match-pilot.js");

function countPairs(records) {
  const pairs = new Map();
  for (const {job, summary} of records) {
    const key = JSON.stringify([job.mask, job.opening, job.seed, job.mode]);
    if (!pairs.has(key)) pairs.set(key, {});
    const pair = pairs.get(key);
    assert.ok(!(job.side in pair), "Duplicate colour for " + job.gameId);
    pair[job.side] = ["checkmate", "stalemate", "bareKings"].includes(summary.status);
  }
  const counts = {both: 0, one: 0, neither: 0};
  for (const {w, b} of pairs.values()) {
    assert.ok(w !== undefined && b !== undefined, "Missing colour");
    counts[w && b ? "both" : w || b ? "one" : "neither"]++;
  }
  return counts;
}

function report(dir) {
  const read = name => JSON.parse(fs.readFileSync(path.join(dir, name + ".json"), "utf8"));
  const plan = read("plan");
  const input = inputs(Boolean(plan.parentSha256));
  checkPlan(plan, input);
  const {settings, parent} = input;
  const records = plan.jobs.map((job, i) => {
    const record = read(job.gameId);
    verifyGame(record, job, settings, input.openings[i]);
    return record;
  });
  const results = summarize(records, settings);
  assert.deepEqual(results, read("results"));
  const depths = {hybrid: {}, search: {}};
  const games = records.map(({job, summary, moves}) => {
    for (const {turn, depth} of moves) {
      const counts = turn === job.side ? depths.hybrid : depths.search;
      counts[depth] = (counts[depth] || 0) + 1;
    }
    const {status, winner, plies, replay} = summary;
    return {...job, status, winner, plies, replay};
  });
  const distinctReplays = new Set(games.map(game => game.replay)).size;
  const extension = parent && {
    parentSha256: input.parentSha256,
    previouslyCapped: tally(records.filter((r, i) => parent.games[i].status === "moveLimit"), settings),
    gamesWithNewMoves: records.filter(r => r.moves.length).length,
    newPlies: records.reduce((n, r) => n + r.moves.length, 0),
    depths
  };
  return {settings, repetitionAware: plan.repetitionAware, node: plan.node, source: plan.source, models: plan.models,
    ...results, pairsFinished: countPairs(records), distinctReplays, ...(extension ? {extension} : {depths}), games};
}

if (require.main === module) {
  const dir = process.argv[2] || path.join(__dirname, "../ml/experiments/normal-pilot-v2");
  console.log(JSON.stringify(report(dir), null, 2));
}

module.exports = {countPairs};
