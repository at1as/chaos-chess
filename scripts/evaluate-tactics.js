#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {createInterface} = require("node:readline");
const {isInCheck} = require("../src/engine.js");
const {searchPosition, scoreHeuristicState, repetitionKey} = require("../src/computer-engines.js");
const {simpleMoveToUci} = require("./ai-common.js");
const {candidateOptions, unseenInputs} = require("./match-pilot.js");
const {loadModels} = require("./evaluate-variants.js");
const {boardKey, verifySuite} = require("./tactical-positions.js");

const root = path.join(__dirname, "..");
const data = path.join(root, "ml/experiments/friendly-fire-kamikaze");
const training = require("../experiments/results/friendly-fire-kamikaze-v1/training.json");
const pairs = require("../experiments/friendly-fire-tactics.json");
const searchSeed = 55;
const engines = ["search", "rules", "masked"];

async function checkOverlap(keys) {
  const checksums = fs.readFileSync(path.join(root, "experiments/friendly-fire-kamikaze.sha256"), "utf8");
  const counts = {};
  for (const split of ["train", "validation"]) {
    const file = path.join(data, split + ".jsonl");
    const hash = createHash("sha256");
    const input = fs.createReadStream(file);
    input.on("data", chunk => hash.update(chunk));
    counts[split] = 0;
    for await (const line of createInterface({input, crlfDelay: Infinity})) {
      assert.ok(!keys.has(boardKey(JSON.parse(line).features)), "Board already in " + split);
      counts[split]++;
    }
    assert.ok(checksums.split("\n").includes(hash.digest("hex") + "  " + path.relative(root, file)));
  }
  return counts;
}

// Each evaluator sees only a resulting position. Both scores are for the
// player who chose the move, even though the opponent is now on move.
function scores({state, take, keep}, evaluate) {
  const values = [evaluate(take, state.turn), evaluate(keep, state.turn)];
  assert.ok(values.every(Number.isFinite));
  return values;
}

function testBoard(board, models, settings) {
  const {state, proof} = board;
  const staticScores = {
    check: scores(board, s => Number(isInCheck(s, s.turn))),
    heuristic: scores(board, scoreHeuristicState)
  };
  for (const model of models) {
    for (const mode of ["rules", "masked", "blind"]) {
      staticScores[mode + model.seed] = scores(board, candidateOptions(model, mode).leafEvaluator);
    }
  }
  // A separate question. Which move does the match engine actually play
  // when it can look at all legal moves and the opponent's replies?
  const model = models.find(m => m.seed === searchSeed);
  const played = {};
  for (const mode of engines) {
    const options = mode === "search" ? {} : candidateOptions(model, mode);
    const result = searchPosition(state, {...settings, ...options, positionCounts: new Map([[repetitionKey(state), 1]])});
    assert.equal(result.depth, settings.maxDepth);
    assert.equal(result.fallback, null);
    played[mode] = simpleMoveToUci(result.move);
  }
  return {proof, staticScores, played};
}

function staticSummary(rows, name) {
  let takeWins = 0, avoidLosses = 0, both = 0, ties = 0, higherAfterWinningCapture = 0, captureTies = 0;
  let betterMargin = 0, marginTies = 0;
  for (const {win, loss} of rows) {
    const [a, b] = win.staticScores[name], [c, d] = loss.staticScores[name];
    assert.ok([a, b, c, d].every(Number.isFinite));
    takeWins += a > b;
    avoidLosses += c < d;
    both += a > b && c < d;
    ties += Number(a === b) + Number(c === d);
    higherAfterWinningCapture += a > c;
    captureTies += a === c;
    // Moving the enemy rook might improve both scores. Did the sacrifice
    // gain on the alternative, even if the ranking stayed the same?
    betterMargin += a - b > c - d;
    marginTies += a - b === c - d;
  }
  return {takeWins, avoidLosses, both, ties, higherAfterWinningCapture, captureTies, betterMargin, marginTies};
}

function summarize(rows, fixtures) {
  assert.deepEqual(rows.map(r => r.id), fixtures.map(p => p.id));
  const methods = Object.keys(rows[0].win.staticScores);
  const staticScores = Object.fromEntries(methods.map(name => [name, staticSummary(rows, name)]));
  const played = {};
  for (const mode of engines) {
    let takeWins = 0, playOtherMate = 0, both = 0, playLosingCapture = 0;
    rows.forEach(({win, loss}, i) => {
      const {capture, other} = fixtures[i];
      const a = win.played[mode] === capture, b = loss.played[mode] === other;
      takeWins += a;
      playOtherMate += b;
      both += a && b;
      playLosingCapture += loss.played[mode] === capture;
    });
    played[mode] = {takeWins, playOtherMate, both, playLosingCapture};
  }
  const boards = rows.flatMap(row => [row.win, row.loss]);
  const preference = ([a, b]) => Math.sign(a - b);
  const changed = boards.filter(({staticScores: s}) =>
    preference(s["rules" + searchSeed]) !== preference(s["masked" + searchSeed])).length;
  const changedMove = boards.filter(({played: p}) => p.rules !== p.masked).length;
  return {pairs: rows.length, staticScores, played, changed, changedMove};
}

function summaries(rows) {
  const results = {all: summarize(rows, pairs)};
  for (const family of ["king", "rook"]) {
    const selected = pairs.filter(p => p.family === family);
    results[family] = summarize(rows.filter((_, i) => pairs[i].family === family), selected);
  }
  return results;
}

async function main() {
  const {verified, keys} = verifySuite(pairs);
  const checked = await checkOverlap(keys);
  const models = loadModels(data + "-models", training);
  const {maxDepth, moveTime, bareKingsDraw, modelBlendWeight} = unseenInputs().settings;
  const settings = {maxDepth, moveTime, bareKingsDraw, modelBlendWeight};
  const rows = [];
  for (const {pair, win, loss} of verified) {
    rows.push({id: pair.id, win: testBoard(win, models, settings), loss: testBoard(loss, models, settings)});
    if (rows.length % 16 === 0) console.error("Scored", rows.length, "of", verified.length, "pairs");
  }
  const modelsUsed = Object.fromEntries(training.runs.map(r => [r.file, r.sha256]));
  const positionsSha256 = createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
  const report = {node: process.version, positionsSha256, searchSeed, settings, models: modelsUsed, checked,
    uniqueBoards: keys.size, summary: summaries(rows)};
  // One line per pair, so a changed position or decision is easy to find.
  console.log(JSON.stringify(report, null, 2).slice(0, -2) + ',\n  "rows": [\n    ' +
    rows.map(row => JSON.stringify(row)).join(',\n    ') + '\n  ]\n}');
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

module.exports = {scores, staticSummary, summaries};
