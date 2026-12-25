const test = require("node:test");
const assert = require("node:assert/strict");
const {decodeGame, maskFor} = require("../src/challenges.js");
const {predictions, summarize, pairedIntervals} = require("../scripts/evaluate-variants.js");

test("masking changes only the rules passed to the network, even with Black to move", () => {
  const {state} = decodeGame("3.f1e2");
  const seen = [];
  const inspect = (position, side) => {
    seen.push([maskFor(position.rules), side]);
    return maskFor(position.rules) ? 600 : 0;
  };
  const scores = predictions(state, {rules: inspect, blind: inspect}, 0.1, 0.2);
  assert.deepEqual(seen, [[3, "b"], [0, "b"], [3, "b"]]);
  assert.equal(maskFor(state.rules), 3);
  assert.equal(scores.masked, 0);
  assert.equal(scores.rules, Math.tanh(1));
  assert.equal(scores.heuristic, 0.2);
});

function errors(rules, blind) {
  return {rules, blind, mean: 0, heuristic: 0, masked: rules};
}

test("RMSE weights positions equally and pools errors across seeds before taking the root", () => {
  const scores = [
    {positions: 1, squared: [errors(1, 0), errors(0, 0)]},
    {positions: 3, squared: [errors(0, 3), errors(1, 3)]}
  ];
  const {positions, rmse} = summarize(scores);
  assert.equal(positions, 4);
  assert.equal(rmse.rules, 0.5);
  assert.equal(rmse.blind, Math.sqrt(3 / 4));
  assert.equal(summarize(scores.slice(0, 1), 0).rmse.rules, 1);
  assert.equal(summarize(scores.slice(0, 1), 1).rmse.rules, 0);
  assert.throws(() => summarize([]), /No test positions/);
});

test("paired resampling preserves the rule mix, entire games and the direction of the gap", () => {
  const a = {positions: 1, squared: [errors(0, 1)]};
  const b = {positions: 3, squared: [errors(0, 0)]};
  const separate = pairedIntervals([[a], [b]], 200);
  assert.deepEqual(separate.blind, [-0.5, -0.5]);
  const combined = pairedIntervals([[a, b]], 200);
  assert.deepEqual(combined.blind, [-1, 0]);
  assert.deepEqual(combined.masked, [0, 0]);
});
