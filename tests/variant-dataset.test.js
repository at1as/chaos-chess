const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const config = require("../experiments/friendly-fire-kamikaze.json");
const {keys, rulesFor, decodeGame} = require("../src/challenges.js");
const {rulesKeyFromRules, parseJsonLines} = require("../scripts/ml-data.js");
const {makePlan, schedule, playScheduledGame, positionFilter} = require("../scripts/variant-experiment.js");
const {experiment, run} = require("../scripts/variant-dataset.js");

test("each possible rule pair holds out all eight supersets before assigning games", () => {
  for (const [index, a] of keys.entries()) {
    for (const b of keys.slice(index + 1)) {
      const {train, validation, familiar, unseen} = makePlan({...config, holdout: [a, b]}).splits;
      assert.equal(train.masks.length, 23);
      assert.deepEqual(familiar.masks, train.masks);
      assert.deepEqual(validation.masks, train.masks);
      assert.equal(unseen.masks.length, 8);
      assert.equal(new Set(train.masks.concat(unseen.masks)).size, 31);
      for (const mask of train.masks) {
        assert.ok(mask && !(rulesFor(mask)[a] && rulesFor(mask)[b]));
      }
      for (const mask of unseen.masks) assert.ok(rulesFor(mask)[a] && rulesFor(mask)[b]);
    }
  }
  assert.deepEqual(makePlan(config).splits.unseen.masks, [3, 7, 11, 15, 19, 23, 27, 31]);
});

test("no silent defaults for missing rules, typoed settings or uneven game counts", () => {
  for (const bad of [
    {seed: ""}, {holdout: ["friendlyFire", "friendlyFire"]}, {holdout: ["kamizake", "jumpPawns"]},
    {holdout: ["jumpPawns"]}, {gamesPerVariant: {train: 99, validation: 10, test: 10}},
    {openingPlies: 44}, {maxPlies: 513}, {opponents: []}, {opponents: ["hybrid"]},
    {teacherDepth: 0}, {teacherDept: 42}
  ]) assert.throws(() => makePlan({...config, ...bad}));
});

test("game IDs and seeds are distinct, with the same opponent mix on both colours", () => {
  const plan = makePlan(config);
  const jobs = [...schedule(plan)];
  assert.equal(plan.games, 2840);
  assert.equal(plan.maxPositions, 113600);
  assert.equal(jobs.length, plan.games);
  assert.equal(new Set(jobs.map(job => job.gameId)).size, jobs.length);
  assert.equal(new Set(jobs.map(job => job.seed)).size, jobs.length);
  for (let i = 0; i < jobs.length; i += 2) {
    const [a, b] = [jobs[i], jobs[i + 1]];
    assert.equal(a.mask, b.mask);
    assert.equal(a.split, b.split);
    assert.equal(a.whiteBot, b.blackBot);
    assert.equal(a.blackBot, b.whiteBot);
  }
  const moreTestGames = {...config, gamesPerVariant: {...config.gamesPerVariant, test: 12}};
  const training = p => [...schedule(p)].filter(job => job.split === "train");
  assert.deepEqual(training(plan), training(makePlan(moreTestGames)));
  const nextBatch = schedule(makePlan({...config, seed: "another-batch"})).next().value;
  assert.notEqual(jobs[0].gameId, nextBatch.gameId);
  assert.notEqual(jobs[0].seed, nextBatch.seed);
});

test("one game can be reproduced in isolation, including teacher scores for random moves", () => {
  const plan = makePlan(config, true);
  const job = {...schedule(plan).next().value, blackBot: "random"};
  const first = playScheduledGame(job, plan.config);
  assert.deepEqual(playScheduledGame(job, plan.config), first);
  const {game, records} = first;
  assert.equal(decodeGame(game.replay).history.length, 6);
  assert.deepEqual(records.map(row => row.source.ply), [4, 5]);
  assert.equal(records[1].source.engine, "random");
  for (const row of records) {
    assert.equal(row.features.length, 842);
    assert.equal(row.source.teacherDepth, 1);
    assert.ok(Number.isFinite(row.source.teacherScore));
    assert.equal(row.targetValue, Math.tanh(row.source.teacherScore / 600));
  }
});

test("different game IDs, rule flags and castling rights cannot hide a shared board", () => {
  const plan = makePlan(config, true);
  const job = schedule(plan).next().value;
  const row = playScheduledGame(job, plan.config).records[0];
  const filter = positionFilter();
  assert.equal(filter(job, row), "kept");
  assert.equal(filter(job, row), "repeat");
  const other = {...job, gameId: "other", split: "validation"};
  assert.throws(() => filter(other, row), /Mismatched game/);
  const copy = structuredClone(row);
  copy.source.gameId = other.gameId;
  assert.equal(filter(other, copy), "inputOverlap");
  copy.features[769] ^= 1;
  assert.equal(filter(other, copy), "boardOverlap");
  const unseen = {...other, mask: 3, split: "unseen"};
  copy.rules = rulesFor(3);
  copy.rulesKey = rulesKeyFromRules(copy.rules);
  assert.throws(() => filter(unseen, copy), /Mismatched/);
  copy.features[838] = 1;
  assert.equal(filter(unseen, copy), "otherRulesInTrain");
});

test("an interrupted build resumes, verifies all splits, and refuses stale or edited files", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chess-holdout-"));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const plan = experiment(config, true);
  const differentEngine = {...plan, generatorSha256: "0".repeat(64)};
  await assert.rejects(run("build", plan, dir, () => { throw new Error("interrupt"); }), /interrupt/);
  assert.equal(fs.existsSync(path.join(dir, "manifest.json")), false);
  assert.equal(fs.readdirSync(path.join(dir, "games")).length, 10);
  await assert.rejects(run("build", differentEngine, dir), /matching plan/);
  await assert.rejects(run("build", experiment({...config, seed: "different"}, true), dir), /matching plan/);
  const manifest = await run("build", plan, dir);
  assert.deepEqual(await run("verify", plan, dir), manifest);
  await assert.rejects(run("verify", differentEngine, dir), /matching plan/);
  const boards = new Map();
  const ids = new Map();
  for (const [split, {masks}] of Object.entries(plan.splits)) {
    const rows = parseJsonLines(path.join(dir, split + ".jsonl"));
    assert.equal(manifest.splits[split].kept, rows.length);
    assert.equal(Object.keys(manifest.splits[split].byMask).length, masks.length);
    for (const row of rows) {
      const board = row.features.slice(0, 768).join("");
      const id = row.source.gameId;
      assert.ok(!boards.has(board) || boards.get(board) === split);
      assert.ok(!ids.has(id) || ids.get(id) === split);
      assert.equal(row.rules.friendlyFire && row.rules.kamikaze, split === "unseen");
      boards.set(board, split);
      ids.set(id, split);
    }
  }
  const file = path.join(dir, "train.jsonl");
  const original = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, " " + original);
  await assert.rejects(run("verify", plan, dir), /Checksum/);
  const leaked = parseJsonLines(path.join(dir, "unseen.jsonl"))[0];
  fs.writeFileSync(file, JSON.stringify(leaked) + "\n" + original);
  await assert.rejects(run("build", plan, dir), /wrong split/);
});
