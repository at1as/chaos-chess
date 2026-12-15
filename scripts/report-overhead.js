#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {encodeCanonicalStateVector} = require("../src/position-encoder.js");
const {source, output, inputs, positions, verifyRow} = require("./measure-overhead.js");

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const sum = values => values.reduce((a, b) => a + b, 0);
const round = value => Number(value.toFixed(4));

function summarize(rows) {
  // First reduce repeats on each board. A typical ratio weights every board
  // equally. A ratio of totals gives expensive searches more influence.
  const base = rows.map(row => median(row.search.ms));
  const result = {positions: rows.length};
  for (const mode of ["search", "control", "hybrid"]) {
    const times = rows.map(row => median(row[mode].ms));
    const ratios = times.map((time, i) => time / base[i]);
    result[mode] = {
      totalMs: round(sum(times)),
      medianMs: round(median(times)),
      medianRatio: round(median(ratios)),
      totalRatio: round(sum(times) / sum(base)),
      slower: ratios.filter(r => r > 1).length,
      within600ms: times.filter(t => t <= 600).length,
      over600msOnlyWithModel: times.filter((t, i) => base[i] <= 600 && t > 600).length,
      nodes: sum(rows.map(row => row[mode].nodes)),
      calls: sum(rows.map(row => row[mode].calls)),
      changedMoves: rows.filter(row => row[mode].move !== row.search.move).length
    };
  }
  return result;
}

function report({plan, evaluations, rows}) {
  const {report: games, model} = inputs();
  const {all, samples} = positions(games);
  assert.equal(plan.gamesSha256, createHash("sha256").update(fs.readFileSync(source)).digest("hex"));
  assert.deepEqual(plan.settings, games.settings);
  assert.deepEqual(plan.model, model);
  assert.equal(plan.rounds, 3);
  assert.equal(plan.perGame, 6);
  assert.equal(rows.length, samples.length);
  rows.forEach((row, i) => verifyRow(row, samples[i]));
  assert.equal(evaluations.positions, all.length);
  const usPerCall = {};
  for (const name of ["heuristic", "encode", "network"]) {
    const times = evaluations.batchMs[name];
    assert.equal(times.length, 6);
    assert.ok(times.every(t => Number.isFinite(t) && t > 0));
    usPerCall[name] = round(1000 * median(times) / all.length);
  }
  const totals = summarize(rows);
  assert.ok(totals.control.calls > 0 && totals.hybrid.calls > 0);
  const extraUsPerCall = round(1000 * (totals.control.totalMs - totals.search.totalMs) / totals.control.calls);
  // Count active inputs separately from the timed encoder pass.
  const width = encodeCanonicalStateVector(all[0].state).length;
  const active = all.map(({state}) => encodeCanonicalStateVector(state).filter(v => v !== 0).length);
  const features = {width, meanActive: round(sum(active) / active.length), maxActive: Math.max(...active)};
  const byMask = {};
  for (const mask of [18, 22]) {
    const ids = new Set(games.games.filter(g => g.mask === mask).map(g => g.gameId));
    byMask[mask] = summarize(rows.filter(row => ids.has(row.gameId)));
  }
  const byThird = ["first", "middle", "last"].map((third, index) => ({
    third, ...summarize(rows.filter((_, i) => Math.floor(i % plan.perGame / 2) === index))
  }));
  return {plan, evaluations, usPerCall, extraUsPerCall, features, totals, byMask, byThird, rows};
}

// One line per position keeps the raw timings easy to diff.
function format({rows, ...summary}) {
  const header = JSON.stringify(summary, null, 2).slice(0, -2);
  return header + ',\n  "rows": [\n' + rows.map(row => "    " + JSON.stringify(row)).join(",\n") + "\n  ]\n}\n";
}

if (require.main === module) {
  const dir = process.argv[2] || output;
  const data = JSON.parse(fs.readFileSync(path.join(dir, "measurements.json"), "utf8"));
  process.stdout.write(format(report(data)));
}

module.exports = {median, summarize, report, format};
