const test = require("node:test");
const assert = require("node:assert/strict");
const {ChessGame, analyzeState, createStateFromPieces} = require("../src/engine.js");
const {decodeGame, maskFor, playMove, rulesFor} = require("../src/challenges.js");
const {completedScore, matchStatus, playMatch, positionKey} = require("../scripts/match-play.js");
const {schedule, settings, candidateOptions, verifyGame, summarize, inputsForPlan, wrapInputs, repeatInputs, unseenInputs,
  checkPlan, tally} = require("../scripts/match-pilot.js");
const {countPairs, auditGame, compareWithNormal} = require("../scripts/report-match-pilot.js");
const {compareRepeats, replayChanges} = require("../scripts/repeat-analysis.js");
const {pairGames, compareInputs, pairedScores, openingInterval, friendlyFireUsage} = require("../scripts/unseen-analysis.js");

test("the initial position counts, the second appearance plays on and the third stops", () => {
  const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
  const play = opening => playMatch({rules: rulesFor(0), maxPlies: opening.length, opening});
  assert.equal(play(cycle).summary.status, "moveLimit");
  assert.equal(play(cycle.concat(cycle)).summary.status, "repetition");
  assert.throws(() => play(cycle.concat(cycle, "b1c3")), /Opening extends/);
  assert.equal(completedScore(0, 0, 0), null);
});

test("a repeat needs the same turn, castling rights, rules and usable en passant captures", () => {
  const key = encoded => positionKey(decodeGame(encoded));
  assert.equal(key("0.e2e4"), key("0.e2e4.g8f6.g1f3.f6g8.f3g1"));
  assert.notEqual(key("0.e2e4.a7a6.e4e5.d7d5"), key("0.e2e4.a7a6.e4e5.d7d5.g1f3.g8f6.f3g1.f6g8"));
  assert.notEqual(key("0.h2h3.a7a6"), key("0.h2h3.a7a6.h1h2.g8f6.h2h1.f6g8"));
  assert.notEqual(key("0"), key("2"));
  const game = new ChessGame();
  const first = positionKey(game);
  game.state.turn = "b";
  assert.notEqual(positionKey(game), first);
});

test("mate and stalemate take priority over the cap", () => {
  const mate = playMatch({rules: rulesFor(0), maxPlies: 4, opening: ["f2f3", "e7e5", "g2g4", "d8h4"]});
  assert.equal(mate.summary.status, "checkmate");
  assert.equal(mate.summary.winner, "b");
  const state = createStateFromPieces([
    {color: "b", type: "k", square: "a8"},
    {color: "w", type: "k", square: "c6"},
    {color: "w", type: "q", square: "b6"}
  ], {turn: "b", castlingRights: {w: {}, b: {}}});
  assert.equal(matchStatus({state, analysis: analyzeState(state), history: []}, new Map(), 0), "stalemate");
  assert.equal(completedScore(0, 0, 1), 0.5);
});

test("pilot schedules only the 24 Normal games with matching opponents, seeds and colours", () => {
  const jobs = schedule();
  assert.deepEqual(settings, {moveTime: 600, maxPlies: 120, modelBlendWeight: 0.10});
  assert.equal(jobs.length, 24);
  assert.equal(new Set(jobs.map(job => job.gameId)).size, 24);
  assert.deepEqual([...new Set(jobs.map(job => job.seed))], [53, 54, 55]);
  const masks = new Set(jobs.map(job => job.mask));
  assert.equal(masks.size, 4);
  for (const mask of masks) {
    const group = jobs.filter(job => job.mask === mask);
    assert.equal(new Set(group.map(job => job.opening.join("."))).size, 1);
    assert.equal(new Set(group.map(job => job.seed)).size, 1);
    const game = decodeGame([mask, ...group[0].opening].join("."));
    assert.ok(game.state.rules.kamikaze && !game.state.rules.friendlyFire);
    assert.equal(game.analysis.status, "active");
    assert.equal(game.history.length, 4);
    for (const mode of ["rules", "masked", "blind"]) {
      assert.deepEqual(group.filter(job => job.mode === mode).map(job => job.side).sort(), ["b", "w"]);
    }
  }
});

test("the Wrap around comparison crosses the same four openings with both colours and masks", () => {
  const input = wrapInputs();
  const {jobs, settings: limits} = input;
  assert.deepEqual(limits, {...settings, maxPlies: 240, bareKingsDraw: true, comparison: "wrap"});
  assert.equal(jobs.length, 16);
  assert.equal(new Set(jobs.map(job => job.gameId)).size, 16);
  const plan = {settings: limits, jobs, repetitionAware: true};
  checkPlan(plan, inputsForPlan(plan));
  assert.throws(() => checkPlan({...plan, repetitionAware: false}, input));
  assert.throws(() => checkPlan({...plan, jobs: jobs.slice(1)}, input));
  for (const opening of new Set(schedule().map(job => job.opening.join(".")))) {
    for (const side of ["w", "b"]) {
      const pair = jobs.filter(job => job.opening.join(".") === opening && job.side === side);
      assert.deepEqual(pair.map(j => j.mask).sort(), [18, 22]);
      for (const job of pair) {
        assert.equal(job.seed, 55);
        assert.equal(job.mode, "rules");
        const game = decodeGame([job.mask, opening].join("."));
        assert.equal(game.analysis.status, "active");
        assert.deepEqual(game.state.rules, {...rulesFor(18), wrapAround: job.mask === 22});
      }
    }
  }
});

test("the fixed-depth run changes only the search budget and pins the Normal reference", () => {
  const timed = wrapInputs();
  const settings = {...timed.settings, maxDepth: 3, moveTime: 0};
  const input = inputsForPlan({settings});
  const {baseline, baselineSha256} = input;
  assert.deepEqual(input.jobs, timed.jobs);
  assert.deepEqual(input.openings, timed.openings);
  assert.deepEqual(input.settings, settings);
  const plan = {settings, jobs: timed.jobs, baselineSha256, repetitionAware: true,
    node: baseline.node, models: baseline.models};
  checkPlan(plan, input);
  for (const change of [{settings: {...settings, moveTime: 600}}, {settings: {...settings, maxDepth: 2}},
    {baselineSha256: "changed"}, {models: []}, {node: "different"}, {repetitionAware: false}]) {
    const changed = {...plan, ...change};
    assert.throws(() => checkPlan(changed, inputsForPlan(changed)));
  }
});

test("each Normal round covers the same 32 starts, rotating both order and colour", () => {
  const input = repeatInputs();
  const {jobs, settings: limits} = input;
  const original = wrapInputs();
  assert.deepEqual(limits, {...original.settings, comparison: "repeat", rounds: 3});
  assert.equal(jobs.length, 96);
  assert.equal(new Set(jobs.map(j => j.gameId)).size, 96);
  const plan = {jobs, settings: limits, repetitionAware: true};
  checkPlan(plan, inputsForPlan(plan));
  assert.throws(() => checkPlan({...plan, repetitionAware: false}, input));
  assert.throws(() => checkPlan({...plan, jobs: jobs.slice().reverse()}, input));
  const slots = new Map();
  for (let round = 1; round <= 3; round++) {
    const group = jobs.filter(j => j.round === round);
    assert.equal(group.length, 32);
    assert.equal(new Set(group.map(j => j.opening.join("."))).size, 8);
    const boards = new Set();
    for (const [i, job] of group.entries()) {
      assert.ok(job.seed === 55 && job.mode === "rules" && job.opening.length === 4);
      const game = decodeGame([job.mask, ...job.opening].join("."));
      assert.equal(game.analysis.status, "active");
      assert.equal(game.state.turn, "w");
      const key = positionKey(game) + job.side;
      boards.add(key);
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push(i);
    }
    assert.equal(boards.size, 32);
    for (const job of original.jobs) {
      const gameId = "r" + round + "-" + job.gameId;
      assert.deepEqual(group.find(j => j.gameId === gameId), {...job, round, gameId});
    }
    for (let start = 0; start < group.length; start += 8) {
      const block = group.slice(start, start + 8);
      assert.equal(new Set(block.map(j => j.opening.join("."))).size, 8);
      for (const mask of [18, 22]) for (const side of ["w", "b"]) {
        assert.equal(block.filter(j => j.mask === mask && j.side === side).length, 2);
      }
    }
  }
  assert.equal(slots.size, 32);
  for (const indices of slots.values()) {
    assert.equal(new Set(indices.map(i => i % 8)).size, 3);
    assert.equal(new Set(indices.map(i => Math.floor(i / 8))).size, 3);
  }
});

test("clock comparisons distinguish a new line, a changed result and an unfinished game", () => {
  const game = (round, last, depth, status, winner = null) => ({
    mask: 18, opening: ["e2e4", "e7e5"], mode: "rules", seed: 55, side: "w", round,
    replay: "18.e2e4.e7e5.g1f3." + last, plies: 4, searchDepths: depth, elapsedMs: [615, 607], status, winner
  });
  const a = game(1, "b8c6", "23", "checkmate", "w");
  const b = game(2, "g8f6", "32", "checkmate", "b");
  const c = game(3, "d7d6", "21", "repetition");
  const {totals, comparisons, starts} = compareRepeats([c, a, b], 3);
  assert.deepEqual(totals, {starts: 1, depthVaried: 1, changedMoves: 1, changedOutcome: 1,
    allScored: 0, mixedCompletion: 1, noneScored: 0, changedScore: 1, oppositeWinners: 1});
  assert.deepEqual(comparisons, {pairs: 3, sameReplay: 0, bothScored: 1, changedScore: 1,
    oppositeWinners: 1, oneScored: 2, neitherScored: 0});
  assert.deepEqual(starts[0].first, {ply: 4, player: "search",
    choices: ["b8c6", "g8f6", "d7d6"], depths: [3, 2, 1]});
  const same = compareRepeats([a, {...a, round: 2, searchDepths: "33"}, {...a, round: 3}], 3);
  assert.equal(same.totals.depthVaried, 1);
  assert.equal(same.totals.changedMoves, 0);
  assert.equal(same.comparisons.sameReplay, 3);
  const draw = compareRepeats([a, {...b, status: "bareKings", winner: null}, {...c, status: "stalemate"}], 3);
  assert.equal(draw.comparisons.bothScored, 3);
  assert.equal(draw.comparisons.changedScore, 2);
  assert.equal(draw.comparisons.oppositeWinners, 0);
  assert.throws(() => compareRepeats([a, a, c], 3));
  assert.throws(() => compareRepeats([a, b], 3));
  assert.throws(() => compareRepeats([a, {...b, side: "b"}, c], 3));
  assert.throws(() => compareRepeats([a, b, {...c, searchDepths: "2"}], 3));
});

test("the depth comparison scores only starts that finish under both budgets", () => {
  const row = (gameId, side, status, winner = null) => ({gameId, side, status, winner});
  const baseline = {settings, games: [row("a", "b", "checkmate", "w"), row("b", "w", "bareKings"),
    row("c", "w", "checkmate", "w"), row("d", "b", "moveLimit")]};
  const records = [row("a", "b", "checkmate", "b"), row("b", "w", "stalemate"),
    row("c", "w", "repetition"), row("d", "b", "checkmate", "w")].map(job => ({job, summary: job}));
  const result = compareWithNormal(records, baseline, settings);
  assert.deepEqual(result.transitions, {loss: {win: 1}, draw: {draw: 1}, win: {repetition: 1}, moveLimit: {loss: 1}});
  assert.equal(result.scoredInBoth.normal.games, 2);
  assert.equal(result.scoredInBoth.normal.score, 0.25);
  assert.equal(result.scoredInBoth.fixed.score, 0.75);
  assert.throws(() => compareWithNormal(records.slice().reverse(), baseline, settings));
});

test("masking keeps the actual board rules intact and passes the right perspective", () => {
  const {state} = decodeGame("14");
  const pair = {rules: (s, side) => [maskFor(s.rules), side], blind: () => "blind"};
  const predict = mode => candidateOptions(pair, mode).leafEvaluator(state, "b");
  assert.deepEqual(predict("masked"), [0, "b"]);
  assert.deepEqual(predict("rules"), [14, "b"]);
  assert.equal(predict("blind"), "blind");
  assert.equal(maskFor(state.rules), 14);
});

test("the unseen games cross every earlier opening with both colours and both inputs", () => {
  const {encodeCanonicalStateVector} = require("../src/position-encoder.js");
  const input = unseenInputs();
  const {jobs, settings: limits} = input;
  const previous = require("../experiments/results/friendly-fire-kamikaze-v1/normal-repeat.json");
  const plan = {jobs, settings: limits, repetitionAware: true, models: previous.models};
  checkPlan(plan, inputsForPlan(plan));
  assert.throws(() => checkPlan({...plan, models: []}, input));
  assert.throws(() => checkPlan({...plan, repetitionAware: false}, input));
  assert.throws(() => checkPlan({...plan, settings: {...limits, moveTime: 600}}, input));
  assert.deepEqual(limits, {...wrapInputs().settings, comparison: "unseen", maxDepth: 2, moveTime: 0});
  assert.equal(jobs.length, 256);
  assert.equal(new Set(jobs.map(j => j.gameId)).size, 256);
  const lines = new Set(previous.games.map(g => g.opening.join(".")));
  const boards = new Set();
  for (const mask of [3, 7, 11, 15, 19, 23, 27, 31]) {
    for (const line of lines) {
      const group = jobs.filter(j => j.mask === mask && j.opening.join(".") === line);
      assert.deepEqual(group.map(j => j.mode + j.side).sort(), ["maskedb", "maskedw", "rulesb", "rulesw"]);
      assert.ok(group.every(j => j.seed === 55));
      const game = decodeGame(mask + "." + line);
      assert.equal(game.analysis.status, "active");
      assert.ok(game.state.rules.friendlyFire && game.state.rules.kamikaze);
      const key = positionKey(game);
      boards.add(key);
      const pair = {rules: encodeCanonicalStateVector};
      const full = candidateOptions(pair, "rules").leafEvaluator(game.state);
      const masked = candidateOptions(pair, "masked").leafEvaluator(game.state);
      assert.equal(full.length, 842);
      assert.deepEqual(masked, full.slice(0, -5).concat([0, 0, 0, 0, 0]));
      assert.equal(positionKey(game), key);
    }
  }
  assert.equal(boards.size, 64);
});

test("the rule input comparison scores matched games and keeps draws separate from unfinished games", () => {
  const {jobs, settings: limits} = unseenInputs();
  const game = (i, status, winner = null) => {
    const job = jobs[i];
    const moves = i % 4 < 2 ? ["d2d4", "e2e4"] : ["d2d4.c7c5", "d2d4.d7d5"];
    return {...job, status, winner, replay: [job.mask, ...job.opening, moves[i % 2]].join(".")};
  };
  const games = [game(0, "checkmate", "w"), game(1, "bareKings"), game(2, "checkmate", "w"),
    game(3, "checkmate", "b"), game(4, "repetition"), game(5, "checkmate", "b"),
    game(6, "stalemate"), game(7, "moveLimit")];
  const report = compareInputs(games.slice().reverse(), limits);
  assert.equal(report.rules.finished, 3);
  assert.equal(report.masked.finished, 3);
  assert.deepEqual(report.matched, {gamesPerMode: 2, rules: {wins: 1, losses: 1, draws: 0},
    masked: {wins: 1, losses: 0, draws: 1}, better: 1, worse: 1, same: 0, net: -0.5, difference: -0.25});
  assert.equal(report.bothColours.rules.games, 2);
  assert.deepEqual(report.completion, {both: 2, rulesOnly: 1, maskedOnly: 1, neither: 0});
  assert.equal(report.byOpening.find(o => o.matched.gamesPerMode === 2).differenceWithout, null);
  assert.equal(report.byMask[jobs[4].mask].matched.difference, null);
  assert.deepEqual(report.bootstrap.difference95, [-0.25, -0.25]);
  assert.ok(report.bootstrap.scoredDraws < report.bootstrap.draws);
  const empty = pairGames(games.slice(4));
  assert.equal(pairedScores(empty).difference, null);
  assert.equal(openingInterval(empty, 10).difference95, null);
  assert.throws(() => pairGames(games.slice(1)), /Missing/);
  assert.throws(() => pairGames([...games, games[0]]), /Duplicate/);
  assert.throws(() => pairGames([games[2], {...games[3], replay: games[3].replay.replace("d2d4", "e2e4")}]), /Plain search/);
  assert.throws(() => compareInputs(games.slice(0, 2), limits));
});

test("the pilot replays saved moves and rejects stale jobs, false scores and incomplete games", () => {
  const job = {...schedule()[0], mask: 0, opening: []};
  const result = playMatch({rules: rulesFor(0), gameId: job.gameId, maxPlies: 4,
    opening: ["f2f3", "e7e5", "g2g4", "d8h4"]});
  const moves = result.summary.replay.split(".").slice(1).map((uci, i) =>
    ({uci, turn: i % 2 ? "b" : "w", ms: 120, nodes: 100, depth: 2}));
  const record = {job, summary: result.summary, moves};
  verifyGame(record, job);
  const fixed = {...settings, moveTime: 0, maxDepth: 3};
  const fixedMoves = moves.map(move => ({...move, depth: 3, fallback: null}));
  verifyGame({...record, moves: fixedMoves}, job, fixed);
  for (const bad of [{depth: 2}, {depth: 4}, {fallback: "heuristic"}]) {
    const invalid = [{...fixedMoves[0], ...bad}, ...fixedMoves.slice(1)];
    assert.throws(() => verifyGame({...record, moves: invalid}, job, fixed), /Incomplete fixed-depth/);
  }
  assert.throws(() => verifyGame(record, {...job, seed: 55}), /Wrong game/);
  assert.throws(() => verifyGame({...record, summary: {...record.summary, winner: "w"}}, job), /mismatch/);
  assert.throws(() => verifyGame({...record, moves: moves.slice(0, -1)}, job), /mismatch/);
  assert.throws(() => verifyGame({...record, moves: [...moves, moves[0]]}, job), /after checkmate/);
});

test("the pilot isolates unfinished games and scores each candidate from its own side", () => {
  const result = (side, status, winner = null) => ({job: {side, mode: "rules", mask: 2}, summary: {status, winner}});
  const report = summarize([
    result("b", "checkmate", "b"), result("w", "stalemate"),
    result("w", "moveLimit"), result("b", "repetition")
  ]);
  assert.deepEqual(report.totals, {games: 4, finished: 2, wins: 1, losses: 0, stalemates: 1,
    repetitions: 1, moveLimits: 1, score: 0.75});
  assert.deepEqual(report.byMode.rules, report.byMask[2]);
  assert.equal(report.byMode.masked.score, null);
});

function checkReplays(pilot) {
  const training = require("../experiments/results/friendly-fire-kamikaze-v1/training.json");
  const input = inputsForPlan({settings: pilot.settings, parentSha256: pilot.extension?.parentSha256});
  const {jobs, settings: limits} = input;
  assert.deepEqual(pilot.settings, limits);
  assert.deepEqual(pilot.models, training.runs.map(({file, sha256}) => ({file, sha256})));
  assert.equal(pilot.games.length, jobs.length);
  assert.equal(pilot.distinctReplays, new Set(pilot.games.map(g => g.replay)).size);
  const records = pilot.games.map(({status, winner, plies, replay, searchDepths, elapsedMs, ...job}, i) => {
    assert.deepEqual(job, jobs[i]);
    const [mask, ...moves] = replay.split(".");
    assert.equal(Number(mask), job.mask);
    const prefix = input.openings[i];
    assert.deepEqual(moves.slice(0, prefix.length), prefix);
    if (input.parent && input.parent.games[i].status !== "moveLimit") {
      assert.deepEqual(pilot.games[i], input.parent.games[i]);
    }
    assert.equal(moves.length, plies);
    const game = new ChessGame(rulesFor(job.mask));
    const visits = new Map();
    for (const move of moves) {
      assert.equal(matchStatus(game, visits, limits.maxPlies, Boolean(limits.bareKingsDraw)), "active");
      playMove(game, move);
    }
    assert.notEqual(status, "active");
    assert.equal(matchStatus(game, visits, limits.maxPlies, Boolean(limits.bareKingsDraw)), status);
    assert.equal(game.analysis.winner, winner);
    return {job, summary: {status, winner}};
  });
  const {totals, byMode, byMask, pairsFinished, extension} = pilot;
  assert.deepEqual(summarize(records, limits), {totals, byMode, byMask});
  assert.deepEqual(countPairs(records), pairsFinished);
  assert.equal(2 * pairsFinished.both + pairsFinished.one, totals.finished);
  if (limits.comparison === "wrap") {
    for (const mask of [18, 22]) {
      assert.deepEqual(pilot.pairsByMask[mask], countPairs(records.filter(r => r.job.mask === mask)));
    }
    assert.deepEqual(pilot.audit, pilot.games.map(auditGame));
  }
  if (input.baseline) {
    assert.equal(pilot.baselineSha256, input.baselineSha256);
    assert.deepEqual(pilot.vsNormal, compareWithNormal(records, input.baseline, limits));
  }
  if (limits.maxDepth) {
    for (const role of ["hybrid", "search"]) {
      const moves = pilot.games.reduce((sum, g) => {
        const count = g.plies - g.opening.length;
        const asWhite = (role === "hybrid") === (g.side === "w");
        return sum + (asWhite ? Math.ceil(count / 2) : Math.floor(count / 2));
      }, 0);
      assert.deepEqual(pilot.depths[role], {[limits.maxDepth]: moves});
    }
  }
  const searched = pilot.games.reduce((n, g, i) => n + g.plies - input.openings[i].length, 0);
  if (extension) {
    assert.equal(extension.parentSha256, input.parentSha256);
    assert.equal(extension.newPlies, searched);
    const capped = records.filter((r, i) => input.parent.games[i].status === "moveLimit");
    assert.deepEqual(extension.previouslyCapped, tally(capped, limits));
    assert.equal(extension.gamesWithNewMoves, 12);
    assert.equal(pilot.games.filter(g => g.plies > settings.maxPlies).length, 12);
  }
  const depths = extension ? extension.depths : pilot.depths;
  const sum = counts => Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(sum(depths.hybrid) + sum(depths.search), searched);
  return records;
}

test("both pilots replay from the same jobs, budget and weights without loading the networks", () => {
  const original = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot.json");
  const rerun = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-repetition.json");
  assert.ok(!original.repetitionAware);
  assert.equal(rerun.repetitionAware, true);
  assert.equal(rerun.node, original.node);
  assert.notEqual(rerun.source, original.source);
  checkReplays(original);
  checkReplays(rerun);
});

test("the extended pilot preserves the saved moves, scores and complete repetition histories", () => {
  const pilot = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-extended.json");
  assert.equal(pilot.repetitionAware, true);
  assert.equal(pilot.settings.bareKingsDraw, true);
  assert.equal(pilot.settings.maxPlies, 240);
  checkReplays(pilot);
});

test("the audit distinguishes missed mate from a check the king can escape by wrapping", () => {
  const {games} = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-extended.json");
  const audit = id => auditGame(games.find(game => game.gameId === id));
  const win = audit("22-55-masked-w");
  assert.deepEqual(win.missedMates[0], {ply: 136, played: "g5f5", mate: "g5f6"});
  assert.equal(win.missedMates.length, 8);
  const capped = audit("22-55-masked-b");
  assert.ok(capped.escapePlies.includes(144));
  assert.equal(capped.missedMates.length, 0);
});

test("the Normal comparison replays under both masks and takes the first mate in the old d4 line", () => {
  const pilot = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json");
  const previous = require("../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-extended.json");
  assert.equal(pilot.repetitionAware, true);
  assert.equal(pilot.settings.comparison, "wrap");
  checkReplays(pilot);
  const before = previous.games.find(g => g.gameId === "22-55-rules-w").replay.split(".");
  const after = pilot.games.find(g => g.gameId === "d2d4-22-55-rules-w");
  assert.equal(before[154], "g5f5");
  assert.equal(after.replay, [...before.slice(0, 154), "g5f6"].join("."));
  assert.equal(after.status, "checkmate");
});

test("the fixed run replays all 16 starts and reports the seven scored under both budgets", () => {
  const fixed = require("../experiments/results/friendly-fire-kamikaze-v1/depth3-wrap.json");
  const normal = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json");
  assert.equal(fixed.repetitionAware, true);
  assert.equal(fixed.node, normal.node);
  assert.deepEqual(fixed.settings, {...normal.settings, moveTime: 0, maxDepth: 3});
  checkReplays(fixed);
  const both = fixed.vsNormal.scoredInBoth;
  assert.deepEqual([both.normal.wins, both.normal.losses], [2, 5]);
  assert.deepEqual([both.fixed.wins, both.fixed.losses], [3, 4]);
  assert.ok(fixed.audit.every(game => game.missedMates.length === 0));
});

test("the faster network replays all 16 Normal starts and finishes the same 11 plus three more", () => {
  const before = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json");
  const after = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap-sparse.json");
  assert.equal(after.repetitionAware, true);
  assert.equal(after.node, before.node);
  assert.deepEqual(after.settings, before.settings);
  assert.deepEqual(after.models, before.models);
  const records = checkReplays(after);
  assert.ok(after.audit.every(game => game.missedMates.length === 0));
  assert.deepEqual(after.pairsFinished, {both: 6, one: 2, neither: 0});
  const {transitions} = compareWithNormal(records, before, after.settings);
  assert.deepEqual(transitions, {
    win: {win: 2, loss: 1}, loss: {win: 3, loss: 5},
    moveLimit: {repetition: 2, loss: 1}, repetition: {loss: 2}
  });
});

test("the saved Normal rounds reproduce every terminal position, paired result and shared history", () => {
  const report = require("../experiments/results/friendly-fire-kamikaze-v1/normal-repeat.json");
  const reference = require("../experiments/results/friendly-fire-kamikaze-v1/normal-wrap-sparse.json");
  assert.equal(report.node, reference.node);
  assert.equal(report.repetitionAware, true);
  const records = checkReplays(report);
  assert.deepEqual(report.variation, compareRepeats(report.games, report.settings.rounds));
  assert.equal(report.variation.totals.starts, 32);
  assert.equal(report.variation.totals.allScored, 19);
  assert.deepEqual(report.variation.matchedRounds.map(r => [r.wins, r.losses]), [[9, 10], [8, 11], [7, 12]]);
  assert.equal(report.variation.comparisons.pairs, 96);
  assert.equal(report.variation.comparisons.bothScored, 64);
  assert.equal(report.variation.comparisons.oppositeWinners, 16);
  assert.equal(report.rounds.length, 3);
  for (const [i, row] of report.rounds.entries()) {
    const round = records.filter(r => r.job.round === i + 1);
    assert.deepEqual(row, {round: i + 1, ...tally(round, report.settings), pairsFinished: countPairs(round)});
  }
  const depths = {hybrid: {}, search: {}};
  for (const {searchDepths, side} of report.games) {
    for (const [i, depth] of [...searchDepths].entries()) {
      const counts = (i % 2 ? "b" : "w") === side ? depths.hybrid : depths.search;
      counts[depth] = (counts[depth] || 0) + 1;
    }
  }
  assert.deepEqual(report.depths, depths);
});

test("plain search reproduces both Black replies in the f4 games without calling a network", () => {
  const {games, settings} = require("../experiments/results/friendly-fire-kamikaze-v1/normal-repeat.json");
  const group = games.filter(g => g.opening[0] === "f2f4" && g.mask === 18 && g.side === "w");
  const variation = compareRepeats(group, settings.rounds);
  assert.deepEqual(variation.starts[0].first, {ply: 12, player: "search",
    choices: ["a5b4", "a5b4", "a5a3"], depths: [2, 2, 1]});
  const result = replayChanges({games: group, settings, variation}, () => assert.fail("Unexpected network call"));
  assert.deepEqual(result, {positions: 1, decisions: 3});
});

test("all held-out matches replay at the requested depth and reproduce the paired scores", () => {
  const report = require("../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json");
  const {games, settings: limits, inputComparison: result} = report;
  assert.equal(report.repetitionAware, true);
  assert.deepEqual(limits, unseenInputs().settings);
  checkReplays(report);
  assert.deepEqual(compareInputs(games, limits), result);
  assert.deepEqual(friendlyFireUsage(games), report.friendlyFire);
  assert.deepEqual(result.rules, report.byMode.rules);
  assert.deepEqual(result.masked, report.byMode.masked);
  assert.deepEqual(result.completion, {both: 49, rulesOnly: 20, maskedOnly: 17, neither: 42});
  assert.equal(result.changedLine, 104);
  assert.equal(result.matched.net, 1.5);
  assert.equal(result.bothColours.matched.gamesPerMode, 28);
  const nc3 = result.byOpening.find(row => row.opening.startsWith("b1c3"));
  assert.equal(nc3.matched.net, 3);
  assert.equal(nc3.differenceWithout, -1.5 / 42);
  assert.ok(result.bootstrap.difference95[0] < 0 && result.bootstrap.difference95[1] > 0);
});

test("the friendly fire audit counts opportunities, actual captures and skips the opening", () => {
  const row = {opening: ["c2c4"], side: "w", mode: "rules", replay: "3.c2c4.g8e7.d1e2.f8c5"};
  assert.deepEqual(friendlyFireUsage([row]), {
    rules: {turns: 1, available: 1, played: 1},
    masked: {turns: 0, available: 0, played: 0},
    search: {turns: 2, available: 2, played: 1}
  });
});

test("the first changed moves match the archived replays and their root scores", () => {
  const fs = require("node:fs");
  const {games} = require("../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json");
  const file = require.resolve("../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2-choices.jsonl");
  const rows = fs.readFileSync(file, "utf8").trim().split("\n").map(line => JSON.parse(line));
  const changed = pairGames(games).filter(p => p.first);
  assert.equal(rows.length, changed.length);
  for (const [i, {rules, first}] of changed.entries()) {
    const {scores, ...row} = rows[i];
    assert.deepEqual(row, {gameId: rules.gameId, ...first});
    for (const [mode, other] of [["rules", "masked"], ["masked", "rules"]]) {
      const selected = scores[mode][first[mode]];
      const alternative = scores[mode][first[other]];
      assert.ok(Number.isFinite(selected) && Number.isFinite(alternative) && selected >= alternative);
    }
  }
});
