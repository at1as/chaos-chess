// Rebuild the dated puzzle rotation with the actual move generator.
// The order is part of the shared URLs. Keep an existing rotation stable.
const chess = require("../src/engine.js");
const { createSeededRandom } = require("./ml-data.js");
const random = createSeededRandom("chaos-chess-puzzles-v1");
const pick = list => list[Math.floor(random() * list.length)];
const square = (x, y) => chess.coordToAlgebraic(x, y);
const rules = ["friendlyFire", "wrapAround", "kamikaze", "doubleDirectionPawns", "jumpPawns"];
const puzzles = [
  ["friendlyFire", "wkf7 wrh1 wph2 bkh8", "h1h2"],
  ["wrapAround", "wkf7 wnf6 wna5 wra1 bkh8", "a5g6"],
  ["kamikaze", "wkf7 wrh1 wnf4 bph5 bkh8", "f4h5"]
];

function sample(rule) {
  const bx = pick([0, 0, 1, 2, 3, 4, 5, 6, 7, 7]);
  const by = rule === "doubleDirectionPawns" ? pick([3, 4, 5, 6, 7]) : pick([0, 0, 1, 2, 3, 4, 5, 6, 7]);
  const pieces = [];
  function put(type, x, y) {
    if (x < 0 || x > 7 || y < 0 || y > 7 || (type[1] === "p" && (y === 0 || y === 7))) return false;
    if (pieces.some(p => p.x === x && p.y === y)) return false;
    pieces.push({color:type[0], type:type[1], x, y});
    return true;
  }
  put("bk", bx, by);
  const [dx,dy] = pick([[2,0], [-2,0], [0,2], [0,-2], [2,1], [-2,-1], [1,2], [1,-2]]);
  if (!put("wk", bx+dx, by+dy)) return;
  if (rule === "jumpPawns" || rule === "doubleDirectionPawns") {
    // The two-square move or retreat should deliver check.
    const y = by + (rule === "jumpPawns" ? 3 : -2);
    if ((rule === "jumpPawns" && y === 6) || !put("wp", bx + pick([-1,1]), y)) return;
  }
  const extras = pick([3,4,5,6]);
  for (let i = 0; i < extras; i++) {
    const type = i < 2 ? pick(["wr","wb","wn","wq"]) : pick(["wr","wn","wb","wp","bp","bp","bn","bb","br"]);
    put(type, pick([0,1,2,3,4,5,6,7]), pick([0,1,2,3,4,5,6,7]));
  }
  const state = chess.createStateFromPieces(pieces, {rules:{[rule]:true}, castlingRights:{w:{},b:{}}});
  if (chess.isInCheck(state, "w") || chess.isInCheck(state, "b")) return;
  const moves = chess.getAllLegalMoves(state);
  if (moves.some(m=>m.promotion)) return;
  const special = m => ({
    friendlyFire:m.isFriendlyCapture,
    wrapAround:m.crossesWrap,
    kamikaze:!!m.capture,
    jumpPawns:m.piece.type === "p" && m.from.y !== 6 && m.from.y - m.to.y === 2,
    doubleDirectionPawns:m.piece.type === "p" && m.to.y > m.from.y
  })[rule];
  function mates(move) {
    const next = chess.applyMove(state, move);
    return chess.isInCheck(next,"b") && chess.analyzeState(next).status === "checkmate";
  }
  const answer = moves.find(m=>special(m) && mates(m));
  if (!answer || moves.some(m=>m!==answer && mates(m))) return;
  if (rule === "kamikaze" && chess.isInCheck(chess.applyMove({...state,rules:chess.DEFAULT_RULES},answer),"b")) return;
  return [rule,pieces.map(p=>p.color+p.type+square(p.x,p.y)).join(" "),chess.moveToUci(answer)];
}

for (let i = puzzles.length; i < 365; i++) {
  let puzzle;
  do {
    puzzle = sample(rules[i % rules.length]);
  } while (!puzzle || puzzles.some(p=>p[1]===puzzle[1]));
  puzzles.push(puzzle);
  if (puzzles.length % 10 === 0) console.error(puzzles.length);
}
process.stdout.write("[\n" + puzzles.map(p=>"  " + JSON.stringify(p)).join(",\n") + "\n]\n");
