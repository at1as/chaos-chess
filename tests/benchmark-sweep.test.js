const test = require("node:test");
const assert = require("node:assert/strict");
const sweep = require("../scripts/benchmark-sweep.js");

test("aggregateColorBalancedPair reports candidate-perspective totals", () => {
  const aggregate = sweep.aggregateColorBalancedPair({
    games: 6,
    whiteWins: 3,
    blackWins: 1,
    draws: 2,
    totalPlies: 180
  }, {
    games: 6,
    whiteWins: 2,
    blackWins: 1,
    draws: 3,
    totalPlies: 210
  });

  assert.deepEqual(aggregate.candidateWhite, {
    games: 6,
    wins: 3,
    losses: 1,
    draws: 2,
    unfinished: 0,
    score: (3 + 1) / 6
  });
  assert.deepEqual(aggregate.candidateBlack, {
    games: 6,
    wins: 1,
    losses: 2,
    draws: 3,
    unfinished: 0,
    score: (1 + 1.5) / 6
  });
  assert.equal(aggregate.totalGames, 12);
  assert.equal(aggregate.wins, 4);
  assert.equal(aggregate.losses, 3);
  assert.equal(aggregate.draws, 5);
  assert.equal(aggregate.score, (4 + 2.5) / 12);
  assert.equal(aggregate.averagePlies, (180 + 210) / 12);
});

test("parseSeedList trims empty items and falls back to defaults", () => {
  assert.deepEqual(sweep.parseSeedList(" alpha, beta ,, gamma "), ["alpha", "beta", "gamma"]);
  assert.deepEqual(sweep.parseSeedList(""), ["sweep-1", "sweep-2", "sweep-3"]);
});

test("cap-limited games are counted separately from actual draws", () => {
  const run = sweep.runColorBalancedSweep({
    candidateBot:"heuristic",referenceBot:"heuristic",gamesPerSeed:1,
    maxPlies:1,moveTime:50,rulesSpec:"classic",seeds:"check"
  });
  assert.equal(run.totals.draws,0);
  assert.equal(run.totals.unfinished,2);
  assert.equal(run.perSeed[0].aggregate.candidateWhite.unfinished,1);
  assert.equal(run.perSeed[0].aggregate.candidateBlack.unfinished,1);
  assert.equal(run.totals.moveLimits,2);
  assert.equal(run.totals.score,null);
  assert.equal(run.totals.candidateWhiteScore,null);
  assert.equal(run.totals.candidateBlackScore,null);
  assert.match(sweep.formatSweepSummary(run), /finished games only\): n\/a/);
});

test("the scores exclude repetitions and capped games for each colour and in total", () => {
  const aggregate = sweep.aggregateColorBalancedPair(
    {games: 4, whiteWins: 2, blackWins: 0, draws: 1, unfinished: 1, repetitions: 1, totalPlies: 50},
    {games: 4, whiteWins: 1, blackWins: 0, draws: 0, unfinished: 3, moveLimits: 3, totalPlies: 80}
  );
  assert.equal(aggregate.candidateWhite.score, 2.5 / 3);
  assert.equal(aggregate.candidateBlack.score, 0);
  assert.equal(aggregate.score, 2.5 / 4);
  assert.equal(aggregate.repetitions, 1);
  assert.equal(aggregate.moveLimits, 3);
});

test("a bare kings draw and a stalemate each earn half a point", () => {
  const aggregate = sweep.aggregateColorBalancedPair(
    {games: 2, whiteWins: 1, blackWins: 0, draws: 1, bareKings: 1, totalPlies: 120},
    {games: 2, whiteWins: 0, blackWins: 0, draws: 1, unfinished: 1, moveLimits: 1, totalPlies: 145}
  );
  assert.equal(aggregate.draws, 2);
  assert.equal(aggregate.bareKings, 1);
  assert.equal(aggregate.candidateWhite.score, 0.75);
  assert.equal(aggregate.candidateBlack.score, 0.5);
  assert.equal(aggregate.score, 2 / 3);
});
