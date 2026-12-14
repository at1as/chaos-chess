"use strict";

const {createHash} = require("node:crypto");
const {keys, maskFor, rulesFor, encodeGame} = require("../src/challenges.js");
const {searchPosition} = require("../src/computer-engines.js");
const {featureSchema, playGame, restoreState, simpleMoveToUci} = require("./ai-common.js");
const {createSeededRandom, prepareTrainingRecord, rulesKeyFromRules} = require("./ml-data.js");

const schema = featureSchema({encoding: "canonical"});
const target = {scoreField: "teacherScore", searchScale: 600, searchWeight: 1, outcomeWeight: 0};

function checkKeys(object, expected, name) {
  if (!object || Object.keys(object).length !== expected.length || !expected.every(key => Object.hasOwn(object, key))) {
    throw new Error(name + " must contain exactly " + expected.join(", "));
  }
}

function makePlan(config, smoke = false) {
  checkKeys(config, ["seed", "holdout", "gamesPerVariant", "openingPlies", "maxPlies",
    "teacherDepth", "opponents"], "Config");
  const {seed, holdout, gamesPerVariant, openingPlies, maxPlies, teacherDepth, opponents} = config;
  if (typeof seed !== "string" || !seed.trim()) throw new Error("Specify a nonempty seed.");
  if (!Array.isArray(holdout) || holdout.length !== 2 || new Set(holdout).size !== 2 ||
      !holdout.every(key => keys.includes(key))) {
    throw new Error("Hold out two different rules from " + keys.join(", "));
  }
  checkKeys(gamesPerVariant, ["train", "validation", "test"], "gamesPerVariant");
  for (const count of Object.values(gamesPerVariant)) {
    if (!Number.isSafeInteger(count) || count <= 0 || count % 2) {
      throw new Error("Game counts must be positive even integers to balance colours.");
    }
  }
  if (!Number.isInteger(openingPlies) || !Number.isInteger(maxPlies) ||
      openingPlies < 1 || openingPlies >= maxPlies || maxPlies > 512) {
    throw new Error("Require 1 <= openingPlies < maxPlies <= 512.");
  }
  if (!Number.isSafeInteger(teacherDepth) || teacherDepth < 1) throw new Error("Invalid teacherDepth.");
  if (!Array.isArray(opponents) || !opponents.length ||
      !opponents.every(name => ["heuristic", "random", "search"].includes(name))) {
    throw new Error("Choose opponents from heuristic, random and search.");
  }

  const familiar = [], unseen = [];
  for (let mask = 1; mask < 2 ** keys.length; mask++) {
    const rules = rulesFor(mask);
    (holdout.every(key => rules[key]) ? unseen : familiar).push(mask);
  }
  // A smoke run exercises every partition and has its own random streams.
  const run = smoke ? {
    ...config, seed: seed + "/smoke", gamesPerVariant: {train: 2, validation: 2, test: 2},
    openingPlies: 4, maxPlies: 6, teacherDepth: 1
  } : config;
  const counts = run.gamesPerVariant;
  const splits = {
    train: {masks: familiar, gamesPerVariant: counts.train},
    validation: {masks: familiar, gamesPerVariant: counts.validation},
    familiar: {masks: familiar, gamesPerVariant: counts.test},
    unseen: {masks: unseen, gamesPerVariant: counts.test}
  };
  const games = Object.values(splits).reduce((n, s) => n + s.masks.length * s.gamesPerVariant, 0);
  return {config: run, smoke, splits, games, maxPositions: games * (run.maxPlies - run.openingPlies),
    target, encoding: schema.encoding};
}

function* schedule(plan) {
  const {seed, opponents, holdout, openingPlies, maxPlies, teacherDepth} = plan.config;
  // Keep IDs distinct across batches, even when they share a rule mask and game number.
  const batch = createHash("sha256")
    .update(JSON.stringify([seed, holdout, opponents, openingPlies, maxPlies, teacherDepth]))
    .digest("hex").slice(0, 16);
  for (const [split, {masks, gamesPerVariant}] of Object.entries(plan.splits)) {
    for (const mask of masks) {
      for (let index = 0; index < gamesPerVariant; index++) {
        const opponent = opponents[Math.floor(index / 2) % opponents.length];
        const key = [split, mask, index].join("-");
        yield {
          gameId: batch + "-" + key, split, mask, seed: seed + "/" + key,
          whiteBot: index % 2 ? opponent : "search",
          blackBot: index % 2 ? "search" : opponent
        };
      }
    }
  }
}

function playScheduledGame(job, config) {
  const {teacherDepth, openingPlies, maxPlies} = config;
  const search = {moveTime: 0, maxDepth: teacherDepth};
  const {game, samples, summary} = playGame({
    ...job, ...search, rules: rulesFor(job.mask), randomFn: createSeededRandom(job.seed),
    featureEncoding: "canonical", openingPlies, maxPlies
  });
  const records = samples.slice(openingPlies).map(sample => {
    // Search uses the teacher budget when it plays. Only the other side needs a second search.
    if (sample.engine === "search") {
      sample.teacherScore = sample.searchScore;
      sample.teacherDepth = sample.searchDepth;
      sample.teacherNodes = sample.searchNodes;
      sample.teacherMove = sample.move;
    } else {
      const result = searchPosition(restoreState(sample.stateSnapshot), search);
      sample.teacherScore = result.score;
      sample.teacherDepth = result.depth;
      sample.teacherNodes = result.nodes;
      sample.teacherMove = simpleMoveToUci(result.move);
    }
    if (sample.teacherDepth !== teacherDepth || !Number.isFinite(sample.teacherScore)) {
      throw new Error("Incomplete teacher search in " + job.gameId);
    }
    sample.teacherEngine = "search";
    const row = prepareTrainingRecord(sample, target);
    row.source.teacherScore = sample.teacherScore;
    return row;
  });
  return {
    game: {...job, plies: summary.plies, status: summary.status, winner: summary.winner, replay: encodeGame(game)},
    records
  };
}

// Keep the earliest split's copy. Test data must never affect what the trainer sees.
// Match just the piece planes as well, so hiding the five flags cannot expose training boards.
function positionFilter() {
  const inputs = new Map();
  const boards = new Map();
  return (job, row) => {
    const vector = row.features;
    if (row.source.gameId !== job.gameId || row.featureEncoding !== "canonical" ||
        maskFor(row.rules) !== job.mask || row.rulesKey !== rulesKeyFromRules(rulesFor(job.mask)) ||
        vector.length !== schema.vectorLength || !vector.every(n => n === 0 || n === 1) ||
        keys.some((key, i) => vector[vector.length - keys.length + i] !== Number(row.rules[key]))) {
      throw new Error("Mismatched game, rules or features in " + job.gameId);
    }
    const bytes = Buffer.from(vector);
    const input = createHash("sha256").update(bytes).digest("hex");
    const board = createHash("sha256").update(bytes.subarray(0, schema.piecePlanes.length * 64)).digest("hex");
    const prior = inputs.get(input);
    if (prior) return prior === job.split ? "repeat" : "inputOverlap";
    const owner = boards.get(board);
    if (owner && owner.split !== job.split) {
      return owner.split === "train" && owner.mask !== job.mask ? "otherRulesInTrain" : "boardOverlap";
    }
    inputs.set(input, job.split);
    // A null mask means the owning split has seen this board under several rulesets.
    if (!owner) boards.set(board, {split: job.split, mask: job.mask});
    else if (owner.mask !== job.mask) owner.mask = null;
    return "kept";
  };
}

module.exports = {makePlan, schedule, playScheduledGame, positionFilter};
