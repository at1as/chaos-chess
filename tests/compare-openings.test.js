const test = require("node:test");
const assert = require("node:assert/strict");
const {ChessGame, DEFAULT_RULES} = require("../src/engine.js");
const {createValueModelEvaluator} = require("../src/computer-engines.js");
const {rulesFor} = require("../src/challenges.js");
const {compare, withoutRuleFlags} = require("../scripts/compare-openings.js");
const model = require("../assets/models/variant-ml-hybrid-v1.json");

test("masking changes only the network's view of the rules", () => {
  const game = new ChessGame(rulesFor(31));
  const before = structuredClone(game.state);
  const evaluate = createValueModelEvaluator(model);
  const masked = withoutRuleFlags(game.state, "w");
  assert.equal(masked, evaluate({...game.state, rules:DEFAULT_RULES}, "w"));
  assert.notEqual(masked, evaluate(game.state, "w"));
  assert.deepEqual(game.state, before);
});

test("the README example reproduces with the bundled weights at two plies", () => {
  const row = compare(3);
  assert.equal(row.legal, 34);
  assert.equal(row.search, "e2e4");
  assert.equal(row.hybrid, "b2b3");
  assert.equal(row.masked, "e2e4");
  assert.equal(row.ties, "1/1/1");
  assert.throws(() => compare(32), /variant number/);
});
