#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {gzipSync, gunzipSync} = require("node:zlib");
const {createInterface} = require("node:readline");
const {parseArgs, isDeepStrictEqual} = require("node:util");
const {decodeGame, maskFor} = require("../src/challenges.js");
const {encodeCanonicalStateVector} = require("../src/position-encoder.js");
const {normalizeSearchScore} = require("./ml-data.js");
const {makePlan, schedule, playScheduledGame, positionFilter} = require("./variant-experiment.js");

const defaultConfig = path.join(__dirname, "../experiments/friendly-fire-kamikaze.json");
const json = value => JSON.stringify(value, null, 2) + "\n";
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

function experiment(config, smoke) {
  const hash = createHash("sha256");
  for (const file of ["variant-dataset", "variant-experiment", "ai-common", "ml-data",
    "../src/engine", "../src/computer-engines", "../src/challenges", "../src/position-encoder",
    "../src/move-encoder"]) {
    hash.update(fs.readFileSync(path.join(__dirname, file + ".js")));
  }
  return {
    format: "chaos-chess-variant-dataset-v1", node: process.version,
    generatorSha256: hash.digest("hex"), ...makePlan(config, smoke)
  };
}

function writeAtomic(file, data) {
  fs.writeFileSync(file + ".tmp", data);
  fs.renameSync(file + ".tmp", file);
}

// Completed games survive interruption. No global RNG state or time budget to restore.
function generate(plan, dir, progress) {
  const cache = path.join(dir, "games");
  fs.mkdirSync(cache, {recursive: true});
  let count = 0;
  for (const job of schedule(plan)) {
    const file = path.join(cache, job.gameId + ".json.gz");
    if (!fs.existsSync(file)) {
      const result = playScheduledGame(job, plan.config);
      writeAtomic(file, gzipSync(JSON.stringify(result)));
    }
    count++;
    if (count % 10 === 0 || count === plan.games) progress(count, plan.games);
  }
}

function stats() {
  return {games: 0, unfinished: 0, kept: 0, repeat: 0, inputOverlap: 0, otherRulesInTrain: 0, boardOverlap: 0};
}

function assemble(plan, dir, staging) {
  const filter = positionFilter();
  const files = {};
  const splits = {};
  for (const name of ["games", ...Object.keys(plan.splits)]) {
    const file = path.join(staging, name + ".jsonl");
    fs.writeFileSync(file, "");
    files[name] = {file, hash: createHash("sha256")};
  }
  function append(name, value) {
    const line = JSON.stringify(value) + "\n";
    fs.appendFileSync(files[name].file, line);
    files[name].hash.update(line);
  }

  for (const job of schedule(plan)) {
    const {split, mask} = job;
    const file = path.join(dir, "games", job.gameId + ".json.gz");
    const {game, records} = JSON.parse(gunzipSync(fs.readFileSync(file)));
    if (!matchesJob(game, job) || records.length !== Math.max(0, game.plies - plan.config.openingPlies)) {
      throw new Error("Invalid cached game " + job.gameId);
    }
    const total = splits[split] ??= {...stats(), byMask: {}};
    const variant = total.byMask[mask] ??= stats();
    function count(key) {
      total[key]++;
      variant[key]++;
    }
    count("games");
    if (game.status === "active") count("unfinished");
    append("games", game);
    for (const record of records) {
      const action = filter(job, record);
      count(action);
      if (action === "kept") append(split, record);
    }
  }
  const sha256 = {};
  for (const [name, {hash}] of Object.entries(files)) sha256[name + ".jsonl"] = hash.digest("hex");
  return {splits, sha256};
}

function matchesJob(game, job) {
  return Object.entries(job).every(([key, value]) => game[key] === value);
}

async function* rows(dir, file, manifest) {
  const stream = fs.createReadStream(path.join(dir, file));
  const hash = createHash("sha256");
  stream.on("data", chunk => hash.update(chunk));
  for await (const line of createInterface({input: stream, crlfDelay: Infinity})) {
    yield JSON.parse(line);
  }
  if (hash.digest("hex") !== manifest.sha256[file]) throw new Error("Checksum mismatch in " + file);
}

// Read the final files independently. Reconstruct positions from moves, without searching again.
async function audit(dir, plan, manifest) {
  const expected = schedule(plan);
  const games = new Map();
  for await (const game of rows(dir, "games.jsonl", manifest)) {
    const job = expected.next().value;
    if (!job || !matchesJob(game, job) || games.has(game.gameId)) throw new Error("Unexpected game " + game.gameId);
    games.set(game.gameId, game);
  }
  if (games.size !== plan.games) throw new Error("Incomplete game list.");

  const filter = positionFilter();
  for (const [split, {masks}] of Object.entries(plan.splits)) {
    const counts = new Map();
    let previous, replay;
    for await (const row of rows(dir, split + ".jsonl", manifest)) {
      const {gameId, ply, teacherScore, teacherDepth} = row.source;
      const game = games.get(gameId);
      if (!game || game.split !== split || !masks.includes(game.mask)) {
        throw new Error("Game in the wrong split: " + gameId);
      }
      const action = filter(game, row);
      if (action !== "kept") throw new Error(action + " in " + gameId);
      if (game !== previous) {
        replay = decodeGame(game.replay);
        previous = game;
        if (maskFor(replay.state.rules) !== game.mask || replay.history.length !== game.plies ||
            replay.analysis.status !== game.status || replay.analysis.winner !== game.winner) {
          throw new Error("Invalid replay for " + gameId);
        }
      }
      const state = replay.history[ply]?.state;
      const score = normalizeSearchScore(teacherScore, plan.target.searchScale);
      if (!state || ply < plan.config.openingPlies || replay.uciHistory[ply] !== row.source.move ||
          !isDeepStrictEqual(encodeCanonicalStateVector(state), row.features) ||
          !Number.isFinite(teacherScore) || teacherDepth !== plan.config.teacherDepth ||
          row.targetValue !== score || row.searchValue !== score) {
        throw new Error("Bad position or teacher label in " + gameId + " at ply " + ply);
      }
      counts.set(game.mask, (counts.get(game.mask) || 0) + 1);
    }
    for (const mask of masks) {
      if (!counts.has(mask) || counts.get(mask) !== manifest.splits[split].byMask[mask].kept) {
        throw new Error("Missing or incorrect position count for " + split + " mask " + mask);
      }
    }
  }
}

// Search code can change after the dataset ships. A completed, published
// archive can still be audited, but never resume generation across versions.
function publishedRun(dir, plan, saved) {
  if (!saved || !isDeepStrictEqual({...plan, generatorSha256: saved.generatorSha256}, saved)) return false;
  const hashes = fs.readFileSync(path.join(__dirname, "../experiments/friendly-fire-kamikaze.sha256"), "utf8");
  return ["plan.json", "manifest.json"].every(name => {
    const digest = createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex");
    return hashes.split("\n").includes(digest + "  ml/experiments/friendly-fire-kamikaze/" + name);
  });
}

async function run(command, plan, dir, progress = () => {}) {
  const settings = path.join(dir, "plan.json");
  const marker = path.join(dir, "manifest.json");
  if (command === "build") {
    fs.mkdirSync(dir, {recursive: true});
    if (!fs.readdirSync(dir).length) writeAtomic(settings, json(plan));
  }
  const saved = fs.existsSync(settings) && readJson(settings);
  const complete = fs.existsSync(marker);
  if (!isDeepStrictEqual(plan, saved) && !(complete && publishedRun(dir, plan, saved))) {
    throw new Error("No matching plan in " + dir + ". Check config, source and Node version or choose a fresh --out.");
  }
  if (command === "verify" || complete) {
    const manifest = readJson(marker);
    await audit(dir, plan, manifest);
    return manifest;
  }
  generate(plan, dir, progress);
  const staging = path.join(dir, "staging");
  fs.mkdirSync(staging, {recursive: true});
  const manifest = assemble(plan, dir, staging);
  await audit(staging, plan, manifest);
  for (const name of Object.keys(manifest.sha256)) {
    fs.renameSync(path.join(staging, name), path.join(dir, name));
  }
  fs.rmdirSync(staging);
  writeAtomic(marker, json(manifest));
  return manifest;
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    config: {type: "string", default: defaultConfig}, smoke: {type: "boolean", default: false},
    out: {type: "string"}
  }});
  const [command = "plan"] = positionals;
  if (positionals.length > 1 || !["plan", "build", "verify"].includes(command)) {
    throw new Error("Use plan, build or verify with optional --config FILE, --smoke and --out DIR.");
  }
  const plan = experiment(readJson(values.config), values.smoke);
  if (command === "plan") return process.stdout.write(json(plan));
  const name = path.basename(values.config, ".json") + (values.smoke ? "-smoke" : "");
  const dir = path.resolve(values.out || path.join("ml/experiments", name));
  const report = await run(command, plan, dir, (done, total) => console.error("Games:", done, "/", total));
  console.table(Object.entries(report.splits).map(([split, {byMask, ...counts}]) =>
    ({split, variants: Object.keys(byMask).length, ...counts})));
  console.log("Verified", dir);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {experiment, run};
