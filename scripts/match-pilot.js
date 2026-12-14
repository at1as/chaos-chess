#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {isDeepStrictEqual} = require("node:util");
const {ChessGame} = require("../src/engine.js");
const {encodeGame, playMove, rulesFor} = require("../src/challenges.js");
const {loadModels} = require("./evaluate-variants.js");
const {completedScore, matchStatus, playMatch} = require("./match-play.js");

const root = path.resolve(__dirname, "..");
const modelDir = path.join(root, "ml/experiments/friendly-fire-kamikaze-models");
const pilotDir = path.join(root, "ml/experiments/normal-pilot-v2");
const modes = ["rules", "blind", "masked"];
const settings = {moveTime: 600, maxPlies: 120, modelBlendWeight: 0.10};
const repetitionAware = true;

// Four familiar Kamikaze openings. Each of the other three optional rules is
// present twice. Keep the training seed fixed across the six games in a block.
const openings = [
  [2, 53, "c2c4 e7e5 b1c3 g8f6"],
  [14, 54, "g1f3 d7d5 g2g3 b8c6"],
  [22, 55, "d2d4 g8f6 g1f3 g7g6"],
  [26, 53, "e2e4 c7c5 g1f3 d7d6"]
];

function schedule() {
  const jobs = [];
  for (const [i, [mask, seed, moves]] of openings.entries()) {
    for (let j = 0; j < modes.length; j++) {
      const mode = modes[(i + j) % modes.length];
      for (const side of (i + j) % 2 ? ["b", "w"] : ["w", "b"]) {
        jobs.push({gameId: [mask, seed, mode, side].join("-"), mask, seed,
          opening: moves.split(" "), mode, side});
      }
    }
  }
  return jobs;
}

function candidateOptions(pair, mode) {
  const leafEvaluator = mode === "masked"
    ? (state, side) => pair.rules({...state, rules: rulesFor(0)}, side)
    : pair[mode];
  return {leafEvaluator, modelBlendWeight: settings.modelBlendWeight};
}

function play(job, pair) {
  const white = job.side === "w";
  const candidate = candidateOptions(pair, job.mode);
  const result = playMatch({
    ...settings, repetitionAware, gameId: job.gameId, rules: rulesFor(job.mask), opening: job.opening,
    whiteBot: white ? "hybrid" : "search", blackBot: white ? "search" : "hybrid",
    whiteOptions: white ? candidate : {}, blackOptions: white ? {} : candidate
  });
  return {job, ...result};
}

function verifyGame(record, job) {
  const {summary, moves} = record;
  if (!isDeepStrictEqual(record.job, job) || summary.gameId !== job.gameId) {
    throw new Error("Wrong game for " + job.gameId);
  }
  const game = new ChessGame(rulesFor(job.mask));
  const visits = new Map();
  let status = matchStatus(game, visits, settings.maxPlies);
  function advance(uci) {
    if (status !== "active") throw new Error("Move after " + status);
    playMove(game, uci);
    status = matchStatus(game, visits, settings.maxPlies);
  }
  for (const uci of job.opening) advance(uci);
  for (const move of moves) {
    if (move.turn !== game.state.turn || !Number.isFinite(move.ms) || move.ms < 0 ||
        !Number.isInteger(move.depth) || move.depth < 0 || !Number.isInteger(move.nodes) || move.nodes < 0) {
      throw new Error("Invalid search record in " + job.gameId);
    }
    advance(move.uci);
  }
  if (status === "active" || status !== summary.status || game.analysis.winner !== summary.winner ||
      game.history.length !== summary.plies || summary.plies !== summary.moveCount ||
      !isDeepStrictEqual(game.state.rules, summary.rules) || encodeGame(game) !== summary.replay) {
    throw new Error("Replay mismatch for " + job.gameId);
  }
}

function tally(records) {
  const count = status => records.filter(r => r.summary.status === status).length;
  const wins = records.filter(r => r.summary.winner === r.job.side).length;
  const losses = count("checkmate") - wins;
  const stalemates = count("stalemate");
  const finished = wins + losses + stalemates;
  return {
    games: records.length, finished, wins, losses, stalemates,
    repetitions: count("repetition"), moveLimits: count("moveLimit"),
    score: completedScore(wins, losses, stalemates)
  };
}

function summarize(records) {
  return {
    totals: tally(records),
    byMode: Object.fromEntries(modes.map(m => [m, tally(records.filter(r => r.job.mode === m))])),
    byMask: Object.fromEntries(openings.map(([mask]) => [mask, tally(records.filter(r => r.job.mask === mask))]))
  };
}

function write(file, data) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
}

function run(command, dir) {
  const jobs = schedule();
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const building = command === "run";
  const planFile = path.join(dir, "plan.json");
  const reportFile = path.join(dir, "results.json");
  let pairs;
  if (building) {
    const training = read(path.join(modelDir, "training.json"));
    pairs = loadModels(modelDir, training);
    const hash = createHash("sha256");
    for (const file of ["match-pilot", "match-play", "ai-common", "evaluate-variants",
      "../src/engine", "../src/computer-engines", "../src/challenges", "../src/position-encoder"]) {
      hash.update(fs.readFileSync(path.join(__dirname, file + ".js")));
    }
    const plan = {settings, repetitionAware, jobs, node: process.version, source: hash.digest("hex"),
      models: training.runs.map(({file, sha256}) => ({file, sha256}))};
    fs.mkdirSync(dir, {recursive: true});
    if (!fs.readdirSync(dir).length) write(planFile, plan);
    if (!isDeepStrictEqual(read(planFile), plan)) throw new Error("Cannot resume with different settings, code or weights");
  }
  const saved = read(planFile);
  if (!isDeepStrictEqual(saved.jobs, jobs) || !isDeepStrictEqual(saved.settings, settings)) {
    throw new Error("Unexpected pilot schedule");
  }
  const records = [];
  for (const job of jobs) {
    const file = path.join(dir, job.gameId + ".json");
    const fresh = building && !fs.existsSync(file);
    if (fresh) {
      const {bavail, bsize} = fs.statfsSync(dir);
      if (bavail * bsize < 5 * 2 ** 30) throw new Error("Less than 5 GiB free. Resume after freeing disk space.");
      const pair = pairs.find(p => p.seed === job.seed);
      if (!pair) throw new Error("Missing model pair for seed " + job.seed);
      const record = play(job, pair);
      verifyGame(record, job);
      write(file, record);
    }
    const record = read(file);
    verifyGame(record, job);
    records.push(record);
    if (fresh) {
      const {bavail, bsize} = fs.statfsSync(dir);
      const {status, winner, plies} = record.summary;
      const peak = Math.ceil(process.resourceUsage().maxRSS / 1024);
      const free = (bavail * bsize / 2 ** 30).toFixed(2);
      console.log(new Date().toISOString(), records.length + "/" + jobs.length, job.gameId,
        status, winner || "-", plies, "plies", "peak", peak, "MiB, free", free, "GiB");
    }
  }
  const report = summarize(records);
  if (building) write(reportFile, report);
  if (!isDeepStrictEqual(report, read(reportFile))) throw new Error("Results disagree with the saved games");
  console.table({all: report.totals, ...report.byMode});
  console.log("Verified", records.length, "games in", dir);
}

if (require.main === module) {
  const [command = "plan", out, ...extra] = process.argv.slice(2);
  if (extra.length || !["plan", "run", "verify"].includes(command)) {
    throw new Error("Use plan, run or verify with an optional output directory.");
  }
  if (command === "plan") console.log(JSON.stringify({settings, repetitionAware, jobs: schedule()}, null, 2));
  else run(command, out || pilotDir);
}

module.exports = {settings, schedule, candidateOptions, verifyGame, summarize};
