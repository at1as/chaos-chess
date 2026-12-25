#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {isDeepStrictEqual} = require("node:util");
const {Worker, workerData, parentPort} = require("node:worker_threads");
const {ChessGame} = require("../src/engine.js");
const {bareKings} = require("../src/computer-engines.js");
const {encodeGame, playMove, rulesFor} = require("../src/challenges.js");
const {loadModels} = require("./evaluate-variants.js");
const {makePlan} = require("./variant-experiment.js");
const {completedScore, matchStatus, playMatch} = require("./match-play.js");

const root = path.resolve(__dirname, "..");
const modelDir = path.join(root, "ml/experiments/friendly-fire-kamikaze-models");
const pilotDir = path.join(root, "ml/experiments/normal-pilot-v2");
const extendedDir = path.join(root, "ml/experiments/normal-pilot-v3");
const wrapDir = path.join(root, "ml/experiments/normal-wrap");
const repeatDir = path.join(root, "ml/experiments/normal-repeat");
const depthDir = path.join(root, "ml/experiments/depth3-wrap");
const unseenDir = path.join(root, "ml/experiments/unseen-depth2");
const normalReport = path.join(root, "experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json");
const previousReport = path.join(root, "experiments/results/friendly-fire-kamikaze-v1/normal-pilot-repetition.json");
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
const extraOpenings = [
  "b2b3 e7e5 c1b2 b8c6",
  "f2f4 d7d5 g1f3 g8f6",
  "g2g3 d7d5 f1g2 e7e5",
  "b1c3 d7d5 e2e4 d5d4"
];
const wrapOrder = [[22, "w"], [18, "w"], [18, "b"], [22, "b"]];
const openingPool = [...openings.map(([, , line]) => line), ...extraOpenings];
const unseenModes = ["rules", "masked"];
const unseenMasks = makePlan(require("../experiments/friendly-fire-kamikaze.json")).splits.unseen.masks;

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

function wrapInputs() {
  // Both masks have Kamikaze and Jump pawns. Rotate the four games so each
  // combination of rule and colour runs first once, and last once.
  const jobs = [];
  const seed = 55;
  const mode = "rules";
  for (const [i, [, , moves]] of openings.entries()) {
    const opening = moves.split(" ");
    for (let j = 0; j < wrapOrder.length; j++) {
      const [mask, side] = wrapOrder[(i + j) % wrapOrder.length];
      jobs.push({gameId: [opening[0], mask, seed, mode, side].join("-"), mask, seed, opening, mode, side});
    }
  }
  return {jobs, openings: jobs.map(job => job.opening),
    settings: {...settings, maxPlies: 240, bareKingsDraw: true, comparison: "wrap"}};
}

// Play every start once per round. Each block of eight includes every
// opening and two games of each rule/colour combination. Move each start
// to a different block and a different slot on each successive pass.
function repeatInputs() {
  const limits = {...wrapInputs().settings, comparison: "repeat", rounds: 3};
  const jobs = [];
  for (let r = 0; r < limits.rounds; r++) {
    for (let block = 0; block < wrapOrder.length; block++) {
      for (let slot = 0; slot < openingPool.length; slot++) {
        const i = (slot + 2 * r) % openingPool.length;
        const opening = openingPool[i].split(" ");
        const [mask, side] = wrapOrder[(i + block + r) % wrapOrder.length];
        const gameId = ["r" + (r + 1), opening[0], mask, 55, "rules", side].join("-");
        jobs.push({gameId, round: r + 1, mask, seed: 55, opening, mode: "rules", side});
      }
    }
  }
  return {jobs, openings: jobs.map(job => job.opening), settings: limits};
}

// Keep both colours and both input settings together for every opening.
// Each block of eight openings visits all eight held-out rule combinations.
function unseenInputs() {
  const reference = require("../experiments/results/friendly-fire-kamikaze-v1/evaluation.json");
  if (!isDeepStrictEqual(unseenMasks, reference.unseen.byVariant.map(row => row.mask))) {
    throw new Error("Expected the eight combinations held out from training");
  }
  const jobs = [];
  for (let block = 0; block < unseenMasks.length; block++) {
    for (const [i, line] of openingPool.entries()) {
      const opening = line.split(" ");
      const mask = unseenMasks[(block + i) % unseenMasks.length];
      for (const side of ["w", "b"]) {
        for (const mode of unseenModes) {
          const gameId = [opening[0], mask, 55, mode, side].join("-");
          jobs.push({gameId, mask, seed: 55, opening, mode, side});
        }
      }
    }
  }
  return {jobs, openings: jobs.map(job => job.opening),
    settings: {...wrapInputs().settings, comparison: "unseen", maxDepth: 2, moveTime: 0}};
}

function depthInputs() {
  const input = wrapInputs();
  const bytes = fs.readFileSync(normalReport);
  const baseline = JSON.parse(bytes);
  const jobs = baseline.games.map(({status, winner, plies, replay, ...job}) => job);
  if (!baseline.repetitionAware || !isDeepStrictEqual(baseline.settings, input.settings) ||
      !isDeepStrictEqual(jobs, input.jobs)) {
    throw new Error("Expected the matched 16 Normal games");
  }
  return {...input, settings: {...input.settings, moveTime: 0, maxDepth: 3},
    baseline, baselineSha256: createHash("sha256").update(bytes).digest("hex")};
}

function candidateOptions(pair, mode) {
  const leafEvaluator = mode === "masked"
    ? (state, side) => pair.rules({...state, rules: rulesFor(0)}, side)
    : pair[mode];
  return {leafEvaluator, modelBlendWeight: settings.modelBlendWeight};
}

// A saved replay is also a complete opening for playMatch. Replaying it
// rebuilds the turn, castling, en passant and every previous position count.
function savedOpening(row, job) {
  const {status, winner, plies, replay, ...savedJob} = row;
  const [mask, ...moves] = replay.split(".");
  if (!isDeepStrictEqual(job, savedJob) || mask !== String(job.mask) || moves.length !== plies ||
      !isDeepStrictEqual(moves.slice(0, job.opening.length), job.opening)) {
    throw new Error("Unexpected saved game " + job.gameId);
  }
  const game = new ChessGame(rulesFor(job.mask));
  const visits = new Map();
  let end = matchStatus(game, visits, settings.maxPlies, false);
  let firstDraw;
  for (const move of moves) {
    if (end !== "active") throw new Error("Move after " + end);
    playMove(game, move);
    end = matchStatus(game, visits, settings.maxPlies, false);
    if (!firstDraw && bareKings(game.state)) firstDraw = game.history.length;
  }
  if (end === "active" || end !== status || game.analysis.winner !== winner) {
    throw new Error("Incorrect saved result " + job.gameId);
  }
  return firstDraw ? moves.slice(0, firstDraw) : moves;
}

function inputs(extend) {
  const jobs = schedule();
  if (!extend) return {jobs, settings, openings: jobs.map(job => job.opening)};
  const bytes = fs.readFileSync(previousReport);
  const parent = JSON.parse(bytes);
  if (!parent.repetitionAware || !isDeepStrictEqual(parent.settings, settings) || parent.games.length !== jobs.length) {
    throw new Error("Expected the Normal pilot with repetition history");
  }
  return {
    settings: {...settings, maxPlies: 240, bareKingsDraw: true},
    jobs, openings: jobs.map((job, i) => savedOpening(parent.games[i], job)),
    parent, parentSha256: createHash("sha256").update(bytes).digest("hex")
  };
}

function inputsForPlan(plan) {
  if (plan.settings.comparison === "unseen") return unseenInputs();
  if (plan.settings.comparison === "repeat") return repeatInputs();
  if (plan.settings.maxDepth !== undefined) return depthInputs();
  return plan.settings.comparison === "wrap" ? wrapInputs() : inputs(Boolean(plan.parentSha256));
}

function checkPlan(plan, input) {
  if (input.settings.comparison === "unseen") {
    const training = require("../experiments/results/friendly-fire-kamikaze-v1/training.json");
    if (!isDeepStrictEqual(plan.models, training.runs.map(({file, sha256}) => ({file, sha256})))) {
      throw new Error("Unexpected weights for the held-out games");
    }
  }
  const reference = input.baseline || input.parent;
  if (!isDeepStrictEqual(plan.jobs, input.jobs) || !isDeepStrictEqual(plan.settings, input.settings) ||
      (input.settings.comparison && plan.repetitionAware !== true) ||
      plan.baselineSha256 !== input.baselineSha256 || plan.parentSha256 !== input.parentSha256 ||
      (reference && (!plan.repetitionAware || plan.node !== reference.node ||
        !isDeepStrictEqual(plan.models, reference.models)))) {
    throw new Error("Unexpected pilot schedule, parent or models");
  }
}

function play(job, pair, limits, opening) {
  const white = job.side === "w";
  const candidate = candidateOptions(pair, job.mode);
  const result = playMatch({
    ...limits, bareKingsDraw: Boolean(limits.bareKingsDraw), repetitionAware,
    gameId: job.gameId, rules: rulesFor(job.mask), opening,
    whiteBot: white ? "hybrid" : "search", blackBot: white ? "search" : "hybrid",
    whiteOptions: white ? candidate : {}, blackOptions: white ? {} : candidate
  });
  return {job, ...result};
}

function verifyGame(record, job, limits = settings, opening = job.opening) {
  const {summary, moves} = record;
  if (!isDeepStrictEqual(record.job, job) || summary.gameId !== job.gameId) {
    throw new Error("Wrong game for " + job.gameId);
  }
  const game = new ChessGame(rulesFor(job.mask));
  const visits = new Map();
  const currentStatus = () => matchStatus(game, visits, limits.maxPlies, Boolean(limits.bareKingsDraw));
  let status = currentStatus();
  function advance(uci) {
    if (status !== "active") throw new Error("Move after " + status);
    playMove(game, uci);
    status = currentStatus();
  }
  for (const uci of opening) advance(uci);
  for (const move of moves) {
    if (limits.maxDepth && (move.depth !== limits.maxDepth || move.fallback !== null)) {
      throw new Error("Incomplete fixed-depth search in " + job.gameId);
    }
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

function tally(records, limits = settings) {
  const count = status => records.filter(r => r.summary.status === status).length;
  const wins = records.filter(r => r.summary.winner === r.job.side).length;
  const losses = count("checkmate") - wins;
  const stalemates = count("stalemate");
  const kings = count("bareKings");
  const finished = wins + losses + stalemates + kings;
  return {
    games: records.length, finished, wins, losses, stalemates,
    ...(limits.bareKingsDraw || kings ? {bareKings: kings} : {}),
    repetitions: count("repetition"), moveLimits: count("moveLimit"),
    score: completedScore(wins, losses, stalemates + kings)
  };
}

function summarize(records, limits = settings) {
  const wrap = limits.comparison === "wrap" || limits.comparison === "repeat";
  const unseen = limits.comparison === "unseen";
  const masks = unseen ? unseenMasks : wrap ? [22, 18] : openings.map(([mask]) => mask);
  const played = unseen ? unseenModes : wrap ? ["rules"] : modes;
  return {
    totals: tally(records, limits),
    byMode: Object.fromEntries(played.map(m => [m, tally(records.filter(r => r.job.mode === m), limits)])),
    byMask: Object.fromEntries(masks.map(mask => [mask, tally(records.filter(r => r.job.mask === mask), limits)]))
  };
}

function write(file, data) {
  fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(file + ".tmp", file);
}

// Independent games can share the CPU only when neither player has a clock.
function playFixed(job, limits, training) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, {workerData: {job, limits, training}});
    let record;
    worker.once("message", result => { record = result; });
    worker.once("error", reject);
    worker.once("exit", code => {
      if (code || !record) reject(new Error("No result for " + job.gameId));
      else resolve(record);
    });
  });
}

async function run(command, dir) {
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const building = command !== "verify";
  const planFile = path.join(dir, "plan.json");
  const reportFile = path.join(dir, "results.json");
  const comparison = {depth3: depthInputs, wrap: wrapInputs, repeat: repeatInputs, unseen: unseenInputs}[command];
  const input = !building ? inputsForPlan(read(planFile)) : comparison ? comparison() : inputs(command === "extend");
  const {jobs, settings: limits, parentSha256, baselineSha256} = input;
  let training;
  let pairs;
  if (building) {
    training = read(path.join(modelDir, "training.json"));
    pairs = loadModels(modelDir, training);
    const hash = createHash("sha256");
    for (const file of ["match-pilot", "match-play", "ai-common", "evaluate-variants", "variant-experiment",
      "../src/engine", "../src/computer-engines", "../src/challenges", "../src/position-encoder"]) {
      hash.update(fs.readFileSync(path.join(__dirname, file + ".js")));
    }
    const plan = {settings: limits, ...(parentSha256 ? {parentSha256} : {}),
      ...(baselineSha256 ? {baselineSha256} : {}), repetitionAware,
      jobs, node: process.version, source: hash.digest("hex"),
      models: training.runs.map(({file, sha256}) => ({file, sha256}))};
    checkPlan(plan, input);
    fs.mkdirSync(dir, {recursive: true});
    if (!fs.readdirSync(dir).length) write(planFile, plan);
    if (!isDeepStrictEqual(read(planFile), plan)) throw new Error("Cannot resume with different settings, code or weights");
  }
  const saved = read(planFile);
  checkPlan(saved, input);
  const records = [];
  let completed = 0;
  async function processGame(i, job) {
    const opening = input.openings[i];
    const file = path.join(dir, job.gameId + ".json");
    const fresh = building && !fs.existsSync(file);
    if (fresh) {
      const {bavail, bsize} = fs.statfsSync(dir);
      if (bavail * bsize < 5 * 2 ** 30) throw new Error("Less than 5 GiB free. Resume after freeing disk space.");
      const pair = pairs.find(p => p.seed === job.seed);
      if (!pair) throw new Error("Missing model pair for seed " + job.seed);
      const record = limits.maxDepth ? await playFixed(job, limits, training) : play(job, pair, limits, opening);
      verifyGame(record, job, limits, opening);
      write(file, record);
    }
    const record = read(file);
    verifyGame(record, job, limits, opening);
    records[i] = record;
    completed++;
    if (fresh) {
      const {bavail, bsize} = fs.statfsSync(dir);
      const {status, winner, plies} = record.summary;
      const peak = Math.ceil(process.resourceUsage().maxRSS / 1024);
      const free = (bavail * bsize / 2 ** 30).toFixed(2);
      console.log(new Date().toISOString(), completed + "/" + jobs.length, job.gameId,
        status, winner || "-", plies, "plies", record.moves.length, "new, peak", peak, "MiB, free", free, "GiB");
    }
  }
  const queue = jobs.entries();
  const concurrency = building && limits.maxDepth ? 3 : 1;
  await Promise.all(Array.from({length: concurrency}, async () => {
    for (const [i, job] of queue) await processGame(i, job);
  }));
  const report = summarize(records, limits);
  if (building) write(reportFile, report);
  if (!isDeepStrictEqual(report, read(reportFile))) throw new Error("Results disagree with the saved games");
  console.table({all: report.totals, ...(limits.comparison && limits.comparison !== "unseen" ? report.byMask : report.byMode)});
  console.log("Verified", records.length, "games in", dir);
}

if (require.main === module && parentPort) {
  const {job, limits, training} = workerData;
  const pair = loadModels(modelDir, training).find(p => p.seed === job.seed);
  parentPort.postMessage(play(job, pair, limits, job.opening));
} else if (require.main === module) {
  const [command = "plan", out, ...extra] = process.argv.slice(2);
  const directories = {extend: extendedDir, wrap: wrapDir, depth3: depthDir, repeat: repeatDir, unseen: unseenDir};
  if (extra.length || !["plan", "run", "verify", ...Object.keys(directories)].includes(command)) {
    throw new Error("Use plan, run, extend, wrap, depth3, repeat, unseen or verify with an optional output directory.");
  }
  if (command === "plan") console.log(JSON.stringify({settings, repetitionAware, jobs: schedule()}, null, 2));
  else run(command, out || directories[command] || pilotDir);
}

module.exports = {settings, schedule, candidateOptions, verifyGame, summarize, inputs, wrapInputs, repeatInputs, unseenInputs,
  inputsForPlan, checkPlan, tally};
