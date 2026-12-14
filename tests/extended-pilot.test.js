const test = require("node:test");
const assert = require("node:assert/strict");
const {createStateFromPieces, analyzeState} = require("../src/engine.js");
const {rulesFor} = require("../src/challenges.js");
const {bareKings, searchPosition} = require("../src/computer-engines.js");
const {matchStatus, playMatch, positionKey} = require("../scripts/match-play.js");
const {inputs, checkPlan, summarize, verifyGame} = require("../scripts/match-pilot.js");
const {countPairs} = require("../scripts/report-match-pilot.js");

const kings = [{color: "w", type: "k", square: "a1"}, {color: "b", type: "k", square: "h8"}];
const stateFor = (pieces, mask) => createStateFromPieces(pieces, {
  rules: rulesFor(mask), castlingRights: {w: {}, b: {}}
});

test("one king each is a draw before a repeat or move limit, across all rule combinations", () => {
  for (let mask = 0; mask < 32; mask++) {
    const state = stateFor(kings, mask);
    const game = {state, analysis: analyzeState(state), history: []};
    assert.equal(matchStatus(game, new Map([[positionKey(game), 2]]), 0), "bareKings");
    assert.equal(matchStatus(game, new Map(), 0, false), "moveLimit");
    assert.equal(searchPosition(state, {bareKingsDraw: true}), null);
    for (const type of ["p", "n", "b", "r", "q"]) {
      assert.equal(bareKings(stateFor([...kings, {color: "b", type, square: "d5"}], mask)), false);
    }
  }
  assert.equal(bareKings(stateFor(kings.slice(0, 1), 2)), false);
});

test("a Kamikaze capture leaving two kings gets no material bonus or network score", () => {
  const state = stateFor([...kings,
    {color: "w", type: "r", square: "d4"}, {color: "b", type: "b", square: "d6"}
  ], 2);
  for (const positionCounts of [undefined, new Map()]) {
    const result = searchPosition(state, {maxDepth: 2, includeRootScores: true, positionCounts,
      bareKingsDraw: true, leafEvaluator: s => {
        assert.ok(!bareKings(s));
        return -500;
      }});
    assert.equal(result.rootCandidates.find(m => m.uci === "d4d6").score, 0);
  }
});

test("the saved pilot has 12 playable positions, one earlier draw and 11 untouched results", () => {
  const input = inputs(true);
  const {jobs, settings, parent, openings, parentSha256} = input;
  assert.equal(settings.maxPlies, 240);
  const plan = {...parent, settings, jobs, parentSha256};
  checkPlan(plan, input);
  assert.throws(() => checkPlan({...plan, parentSha256: "different"}, input));
  assert.throws(() => checkPlan({...plan, models: []}, input));
  let eligible = 0;
  for (const [i, job] of jobs.entries()) {
    const row = parent.games[i];
    const opening = openings[i];
    if (row.status === "moveLimit" && opening.length === 120) {
      eligible++;
      assert.equal([job.mask, ...opening].join("."), row.replay);
      continue;
    }
    const result = playMatch({...settings, gameId: job.gameId, rules: rulesFor(job.mask), opening});
    assert.equal(result.moves.length, 0);
    verifyGame({job, ...result}, job, settings, opening);
    if (row.status === "moveLimit") {
      assert.equal(job.gameId, "14-54-blind-b");
      assert.equal(result.summary.status, "bareKings");
      assert.equal(result.summary.plies, 100);
      assert.throws(() => verifyGame({job, ...result}, job, settings, row.replay.split(".").slice(1)), /after bareKings/);
    } else {
      assert.equal(result.summary.status, row.status);
      assert.equal(result.summary.replay, row.replay);
    }
  }
  assert.equal(eligible, 12);
});

test("a bare kings draw earns half a point and completes a colour pair", () => {
  const records = [
    {job: {side: "b"}, summary: {status: "bareKings", winner: null}},
    {job: {side: "w"}, summary: {status: "checkmate", winner: "w"}}
  ];
  assert.deepEqual(countPairs(records), {both: 1, one: 0, neither: 0});
  assert.deepEqual(summarize(records).totals, {games: 2, finished: 2, wins: 1, losses: 0,
    stalemates: 0, bareKings: 1, repetitions: 0, moveLimits: 0, score: 0.75});
});
