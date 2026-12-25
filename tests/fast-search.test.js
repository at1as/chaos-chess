const test = require("node:test");
const assert = require("node:assert/strict");
const engine = require("../src/engine.js");
const computer = require("../src/computer-engines.js");
const challenges = require("../src/challenges.js");
const fast = require("../src/fast-engine.js");
const fastSearch = require("../src/fast-search.js");

function makeState(pieces, options = {}) {
  return engine.createStateFromPieces(pieces, {
    turn: options.turn || "w",
    rules: options.rules || engine.DEFAULT_RULES,
    castlingRights: {
      w: { k: false, q: false },
      b: { k: false, q: false }
    }
  });
}

test("FastSearcher avoids a poisoned capture via quiescence even at depth 1", () => {
  const state = makeState([
    { color: "w", type: "k", square: "e1" },
    { color: "b", type: "k", square: "e8" },
    { color: "w", type: "q", square: "a1" },
    { color: "b", type: "r", square: "a4" },
    { color: "b", type: "q", square: "a8" }
  ]);

  const searcher = new fastSearch.FastSearcher();
  const result = searcher.search(state, { maxDepth: 1, quiescence: true });
  assert.notEqual(result.uci, "a1a4");
});

test("FastSearcher finds mate in 1, delays forced mate, and finds Friendly Fire + Kamikaze mate in 2", () => {
  const searcher = new fastSearch.FastSearcher();

  // Mate in 1
  const m1 = makeState([
    { color: "w", type: "k", square: "f6" },
    { color: "w", type: "q", square: "g6" },
    { color: "b", type: "k", square: "h8" }
  ]);
  const r1 = searcher.search(m1, { maxDepth: 3 });
  assert.equal(r1.uci, "g6g7");
  assert.equal(r1.score, fastSearch.WIN_SCORE - 1);

  // Delay forced mate
  const delay = makeState([
    { color: "b", type: "k", square: "b8" },
    { color: "w", type: "k", square: "c6" },
    { color: "w", type: "q", square: "b5" }
  ], { turn: "b" });
  const rDelay = searcher.search(delay, { maxDepth: 4 });
  assert.equal(rDelay.uci, "b8c8");

  // Friendly Fire + Kamikaze mate in 2 (from experiments/friendly-fire-tactics.json)
  const tactics = require("../experiments/friendly-fire-tactics.json");
  const pair = tactics[0];
  const winPieces = (pair.pieces + " " + pair.win).split(" ").map(code => ({
    color: code[0],
    type: code[1],
    square: code.slice(2)
  }));
  const winState = engine.createStateFromPieces(winPieces, {
    turn: pair.turn,
    rules: challenges.rulesFor(pair.mask),
    castlingRights: { w: { k: false, q: false }, b: { k: false, q: false } }
  });
  const rWin = searcher.search(winState, { maxDepth: 4 });
  assert.equal(rWin.uci, pair.capture);
  assert.ok(rWin.score >= fastSearch.MATE_THRESHOLD);
});

test("FastSearcher avoids threefold repetition when ahead and scores bare kings as draw", () => {
  const searcher = new fastSearch.FastSearcher();

  // Bare kings returns null at root
  const bare = makeState([
    { color: "w", type: "k", square: "e1" },
    { color: "b", type: "k", square: "e8" }
  ]);
  assert.equal(searcher.search(bare, { maxDepth: 2, bareKingsDraw: true }), null);

  // Repetition avoidance when up a queen
  const game = new engine.ChessGame();
  game.state = makeState([
    { color: "w", type: "k", square: "e1" },
    { color: "w", type: "q", square: "d1" },
    { color: "b", type: "k", square: "e8" }
  ]);
  game.analysis = engine.analyzeState(game.state);
  const historyStates = [];
  for (const uci of ["d1c1", "e8f8", "c1d1", "f8e8", "d1c1", "e8f8"]) {
    historyStates.push(game.state);
    challenges.playMove(game, uci);
  }
  const result = searcher.search(game.state, { maxDepth: 3, historyStates });
  assert.notEqual(result.uci, "c1d1", "Winning side should not walk into threefold repetition");
});

test("createFastValueEvaluator matches ChessPlusComputer.createValueModelEvaluator exactly", () => {
  const spec = require("../assets/models/variant-ml-hybrid-v1.json");
  const refEval = computer.createValueModelEvaluator(spec);
  const fastEval = fastSearch.createFastValueEvaluator(spec);
  const fb = new fast.FastBoard();

  for (const mask of [1, 3, 7, 22, 31]) {
    const game = new engine.ChessGame(challenges.rulesFor(mask));
    for (const uci of ["e2e4", "d7d5", "g1f3"]) {
      fb.loadState(game.state);
      const refScore = refEval(game.state, game.state.turn);
      const gotScore = fastEval(fb);
      assert.ok(Math.abs(gotScore - refScore) < 1e-9, `Eval mismatch at mask=${mask}: ${gotScore} vs ${refScore}`);
      const legal = game.getAllLegalMoves().find(m => engine.moveToUci(m) === uci);
      if (legal) challenges.playMove(game, uci);
    }
  }
});

test("FastSearcher reaches depth >= 4 within 250ms across variants", () => {
  const searcher = new fastSearch.FastSearcher();
  for (const mask of [1, 3, 22, 31]) {
    const state = engine.createState(challenges.rulesFor(mask));
    const result = searcher.search(state, { moveTime: 250 });
    assert.ok(result.depth >= 4, `Expected depth >= 4 at mask=${mask}, got ${result.depth}`);
    assert.ok(result.nps > 10000, `Expected NPS > 10,000 at mask=${mask}, got ${result.nps}`);
  }
});

test("bundled FiLM model loads with precomputed rule tables and evaluates across all 32 rule masks", () => {
  const filmSpec = require("../assets/models/variant-film-v1.json");
  const filmEval = fastSearch.createFastValueEvaluator(filmSpec);
  assert.equal(typeof filmEval, "function");

  const fb = new fast.FastBoard();
  const scores = new Set();
  for (let mask = 0; mask < 32; mask += 1) {
    const state = engine.createState(challenges.rulesFor(mask));
    fb.loadState(state);
    const s = filmEval(fb);
    assert.ok(Number.isFinite(s), `Non-finite FiLM score at mask=${mask}`);
    scores.add(s.toFixed(6));
  }
  assert.ok(scores.size > 1, "FiLM evaluator should vary scores across different rule masks");

  const searcher = new fastSearch.FastSearcher();
  const res = searcher.search(engine.createState(challenges.rulesFor(3)), {
    moveTime: 200,
    fastLeafEvaluator: filmEval,
    modelBlendWeight: 0.15
  });
  assert.ok(res && res.move && res.depth >= 3);
});

test("incremental dual-perspective FiLM NNUE accumulator matches from-scratch evaluation across all 32 rule masks", () => {
  const filmSpec = require("../assets/models/variant-film-v1.json");
  const filmEval = fastSearch.createFastValueEvaluator(filmSpec);
  const acc = filmEval.createAccumulator();
  const fb = new fast.FastBoard();
  const buf = new Int32Array(256);

  let checked = 0;
  for (let mask = 0; mask < 32; mask += 1) {
    const state = engine.createState(challenges.rulesFor(mask));
    fb.loadState(state);
    acc.reset(fb);

    // Walk 8 plies deep, pushing & popping all legal moves at ply 0 and advancing
    for (let ply = 0; ply < 8; ply += 1) {
      const ref = filmEval(fb);
      const got = acc.evaluate(fb);
      assert.ok(Math.abs(got - ref) < 1e-9, `NNUE drift at mask=${mask} ply=${ply}: ${got} vs ${ref}`);
      checked += 1;

      const n = fb.generateLegalMoves(buf, 0, false);
      if (n === 0) break;
      // Pick a capture/special move when available to exercise Kamikaze, Friendly Fire, EP, Castling
      let chosen = buf[(mask * 7 + ply * 13) % n];
      for (let i = 0; i < n; i += 1) {
        if (buf[i] & (fast.FLAG_CAPTURE | fast.FLAG_CASTLE | fast.FLAG_EP)) {
          chosen = buf[i];
          break;
        }
      }
      fb.makeMove(chosen);
      acc.pushMove(fb, chosen);
    }
    while (fb.sp > 0) {
      acc.popMove();
      // Just verify pop doesn't underflow; next mask resets
      fb.sp -= 1;
    }
  }
  assert.ok(checked >= 200);
});
