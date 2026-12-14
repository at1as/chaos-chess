// Vary the evaluation while keeping the position, legal moves and search depth fixed.
const {ChessGame, DEFAULT_RULES, moveToUci} = require("../src/engine.js");
const {keys, rulesFor} = require("../src/challenges.js");
const {searchPosition, createValueModelEvaluator} = require("../src/computer-engines.js");
const model = require("../assets/models/variant-ml-hybrid-v1.json");

const evaluate = createValueModelEvaluator(model);

// Only the network sees the modified state. Search and the handwritten
// evaluation still use the real rules, including at terminal positions.
function withoutRuleFlags(state, side) {
  return evaluate({...state, rules: DEFAULT_RULES}, side);
}

function opening(state, leafEvaluator) {
  const result = searchPosition(state, {
    maxDepth: 2, moveTime: 0, modelBlendWeight: 0.10, leafEvaluator,
    includeRootScores: true
  });
  if (result.depth !== 2) throw new Error("Incomplete search");
  const move = moveToUci(result.move, result.move.promotion);
  const ties = result.rootCandidates.filter(candidate => candidate.score === result.score).length;
  return {move, ties};
}

function compare(mask) {
  if (!Number.isInteger(mask) || mask < 1 || mask > 31) {
    throw new Error("Use a variant number between 1 and 31.");
  }
  const game = new ChessGame(rulesFor(mask));
  const search = opening(game.state);
  const hybrid = opening(game.state, evaluate);
  const masked = opening(game.state, withoutRuleFlags);
  return {
    rules: keys.filter(key => game.state.rules[key]).join("+"),
    legal: game.analysis.legalMoves.length,
    search: search.move,
    hybrid: hybrid.move,
    masked: masked.move,
    changed: search.move !== hybrid.move,
    flagsMatter: masked.move !== hybrid.move,
    ties: [search, hybrid, masked].map(result => result.ties).join("/")
  };
}

if (require.main === module) {
  const rows = [];
  const masks = process.argv.length > 2 ? process.argv.slice(2).map(Number) :
    Array.from({length:31}, (_, i) => i + 1);
  console.log("Two plies, no clock. Ties count the moves sharing first place in each column.");
  console.log("Mask  Legal  Search  Hybrid  Masked  Ties    Rules");
  for (const mask of masks) {
    const row = compare(mask);
    rows.push(row);
    console.log([mask, row.legal, row.search, row.hybrid, row.masked, row.ties, row.rules]
      .map((value, i) => String(value).padEnd([6,7,8,8,8,8,0][i])).join(""));
  }
  console.log("Hybrid chose a different move from search:", rows.filter(r => r.changed).length, "of", rows.length);
  console.log("Masking the five rule inputs changed the hybrid move:", rows.filter(r => r.flagsMatter).length, "of", rows.length);
}

module.exports = {compare, withoutRuleFlags};
