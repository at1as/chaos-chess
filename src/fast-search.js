(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./engine.js"),
      require("./fast-engine.js")
    );
  } else {
    root.ChessPlusFastSearch = factory(root.ChessPlus, root.ChessPlusFastEngine);
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function (engine, fast) {
  "use strict";

  var WIN_SCORE = 1000000;
  var MATE_THRESHOLD = 900000;
  var MAX_SEARCH_PLY = 64;
  var MAX_Q_DEPTH = 10;
  var MOVE_STRIDE = 256;

  var TT_EXACT = 1;
  var TT_LOWER = 2;
  var TT_UPPER = 3;
  var TT_SIZE = 1 << 16; // 65,536 entries
  var TT_MASK = TT_SIZE - 1;

  var DEFAULT_MODEL_SEARCH_SCALE = 600;
  var SEARCH_TIMEOUT_CODE = "FAST_SEARCH_TIMEOUT";

  // Precomputed centrality & rook-file tables
  var CENTRALITY = new Int16Array(64);
  var ROOK_FILE = new Int16Array(64);
  var PAWN_PROG_W = new Int16Array(64);
  var PAWN_PROG_B = new Int16Array(64);

  (function initTables() {
    for (var sq = 0; sq < 64; sq += 1) {
      var x = sq & 7;
      var y = sq >>> 3;
      var dx = Math.abs(3.5 - x);
      var dy = Math.abs(3.5 - y);
      CENTRALITY[sq] = Math.round((7 - (dx + dy)) * 4);
      ROOK_FILE[sq] = Math.round((7 - dx) * 3);
      var pw = 6 - y;
      var pb = y - 1;
      PAWN_PROG_W[sq] = pw > 0 ? pw * 9 : 0;
      PAWN_PROG_B[sq] = pb > 0 ? pb * 9 : 0;
    }
  }());

  function nowMs() {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
    return Date.now();
  }

  function clampPrediction(value) {
    if (value > 0.995) return 0.995;
    if (value < -0.995) return -0.995;
    return value;
  }

  function atanh(value) {
    return 0.5 * Math.log((1 + value) / (1 - value));
  }

  // Rule-adjusted piece values indexed by piece type 0..6 (0, P, N, B, R, Q, K)
  function buildPieceValues(rulesMask) {
    var vals = new Int16Array(7);
    var kamikaze = (rulesMask & fast.RULE_KAMIKAZE) !== 0;
    if (kamikaze) {
      vals[1] = 92;
      vals[2] = 300;
      vals[3] = 300;
      vals[4] = 430;
      vals[5] = 760;
      vals[6] = 0;
    } else {
      vals[1] = 100;
      vals[2] = 320;
      vals[3] = 330;
      vals[4] = 500;
      vals[5] = 900;
      vals[6] = 0;
    }
    if ((rulesMask & (fast.RULE_DOUBLE_PAWN | fast.RULE_JUMP_PAWN)) !== 0) {
      vals[1] += 14;
    }
    if ((rulesMask & fast.RULE_WRAP_AROUND) !== 0) {
      vals[2] += 10;
    }
    return vals;
  }

  // Fast static evaluation from side-to-move perspective (negamax convention)
  function evaluateStatic(fb, pieceVals, inCheck) {
    var board = fb.board;
    var whiteScore = 0;
    var sq, p, type;

    for (sq = 0; sq < 64; sq += 1) {
      p = board[sq];
      if (p === 0) continue;
      if (p <= 6) {
        type = p;
        whiteScore += pieceVals[type];
        if (type === 1) whiteScore += PAWN_PROG_W[sq];
        else if (type === 2 || type === 3) whiteScore += CENTRALITY[sq];
        else if (type === 4) whiteScore += ROOK_FILE[sq];
        else if (type === 5) whiteScore += (CENTRALITY[sq] * 3) / 5 | 0;
      } else {
        type = p - 6;
        whiteScore -= pieceVals[type];
        if (type === 1) whiteScore -= PAWN_PROG_B[sq];
        else if (type === 2 || type === 3) whiteScore -= CENTRALITY[sq];
        else if (type === 4) whiteScore -= ROOK_FILE[sq];
        else if (type === 5) whiteScore -= (CENTRALITY[sq] * 3) / 5 | 0;
      }
    }

    var cr = fb.castling;
    if (cr & fast.CASTLE_WK) whiteScore += 12;
    if (cr & fast.CASTLE_WQ) whiteScore += 8;
    if (cr & fast.CASTLE_BK) whiteScore -= 12;
    if (cr & fast.CASTLE_BQ) whiteScore -= 8;

    var score = fb.turn === fast.WHITE ? whiteScore : -whiteScore;
    if (inCheck) score -= 35;
    return score;
  }

  function evaluateStaticState(state) {
    var fb = new fast.FastBoard().loadState(state);
    var pieceVals = buildPieceValues(fb.rules);
    return evaluateStatic(fb, pieceVals, fb.isInCheck(fb.turn));
  }

  // Fast sparse MLP or Rule-Conditioned FiLM Residual evaluator directly on FastBoard (zero allocations!)
  function createFastValueEvaluator(modelSpec, options) {
    var model = modelSpec && modelSpec.model ? modelSpec.model : modelSpec;
    if (!model) return null;
    var config = options || {};
    var scoreScale = Number(config.scoreScale) || DEFAULT_MODEL_SEARCH_SCALE;

    if (model.modelType === "film-residual-1l-v1") {
      return createFastResidualFilm1LEvaluator(model, Number(model.residualScale) || 350);
    }

    if (model.modelType === "film-res-v1") {
      return createFastFilmEvaluator(model, scoreScale);
    }

    if (model.modelType !== "mlp" || !model.hiddenWeights) {
      return null;
    }
    var hidden = model.hiddenWeights.length;
    var width = model.hiddenWeights[0] ? model.hiddenWeights[0].length : 0;
    if (width !== 842 || hidden === 0) {
      return null;
    }

    var flatWeights = new Float64Array(hidden * width);
    var biases = new Float64Array(hidden);
    var outWeights = new Float64Array(hidden);
    var outBias = Number(model.outputBias) || 0;
    var h, i;

    for (h = 0; h < hidden; h += 1) {
      biases[h] = Number(model.hiddenBiases[h]) || 0;
      outWeights[h] = Number(model.outputWeights[h]) || 0;
      var row = model.hiddenWeights[h];
      var base = h * width;
      for (i = 0; i < width; i += 1) {
        flatWeights[base + i] = Number(row[i]);
      }
    }

    var activeBuf = new Int32Array(80);

    // Returns score from fb.turn perspective (negamax convention)
    return function evaluateFastValue(fb) {
      var n = fast.encodeActiveCanonicalIndices(fb, activeBuf);
      var out = outBias;
      var hi, j, sum, rowBase;

      for (hi = 0; hi < hidden; hi += 1) {
        sum = biases[hi];
        rowBase = hi * width;
        for (j = 0; j < n; j += 1) {
          sum += flatWeights[rowBase + activeBuf[j]];
        }
        out += outWeights[hi] * Math.tanh(sum);
      }

      return atanh(clampPrediction(out)) * scoreScale;
    };
  }

  // Ultra-fast 1-layer Residual FiLM NNUE (837 -> 64 FiLM -> 1): only 64 ops per leaf!
  function createFastResidualFilm1LEvaluator(model, residualScale) {
    var boardWidth = model.boardInputs || 837;
    var hidden = model.hiddenSize || model.fc1Weights.length;
    var ruleHidden = model.ruleHiddenSize || model.ruleFc1Weights.length;
    var filmScale = Number(model.filmScale) || 0.35;

    var fc1Col = new Float64Array(boardWidth * hidden);
    var fc1B = new Float64Array(hidden);
    var outW = new Float64Array(hidden);
    var outB = Number(model.outputBias) || 0;
    var h, i;

    for (h = 0; h < hidden; h += 1) {
      fc1B[h] = Number(model.fc1Biases[h]) || 0;
      outW[h] = Number(model.outputWeights[h]) || 0;
      var r1 = model.fc1Weights[h];
      for (i = 0; i < boardWidth; i += 1) {
        fc1Col[i * hidden + h] = Number(r1[i]);
      }
    }

    var g1Table = new Float64Array(32 * hidden);
    var b1Table = new Float64Array(32 * hidden);
    var rhBuf = new Float64Array(ruleHidden);

    for (var mask = 0; mask < 32; mask += 1) {
      var rf = [
        (mask & 1) ? 1 : 0,
        (mask & 2) ? 1 : 0,
        (mask & 4) ? 1 : 0,
        (mask & 8) ? 1 : 0,
        (mask & 16) ? 1 : 0
      ];
      for (var rh = 0; rh < ruleHidden; rh += 1) {
        var rSum = Number(model.ruleFc1Biases[rh]) || 0;
        var rRow = model.ruleFc1Weights[rh];
        for (i = 0; i < 5; i += 1) rSum += Number(rRow[i]) * rf[i];
        rhBuf[rh] = Math.tanh(rSum);
      }
      var mBase = mask * hidden;
      for (h = 0; h < hidden; h += 1) {
        var sG1 = Number(model.ruleFc2Biases[h]) || 0;
        var sB1 = Number(model.ruleFc2Biases[hidden + h]) || 0;
        var wG1 = model.ruleFc2Weights[h];
        var wB1 = model.ruleFc2Weights[hidden + h];
        for (rh = 0; rh < ruleHidden; rh += 1) {
          var rv = rhBuf[rh];
          sG1 += Number(wG1[rh]) * rv;
          sB1 += Number(wB1[rh]) * rv;
        }
        g1Table[mBase + h] = 1.0 + filmScale * Math.tanh(sG1);
        b1Table[mBase + h] = filmScale * Math.tanh(sB1);
      }
    }

    var activeBuf = new Int32Array(80);

    function evalFromAcc(acc, accOffset, fb) {
      var cr = fb.castling;
      var turn = fb.turn;
      var epSq = fb.epSq;
      var mBase = (fb.rules & 31) * hidden;
      var extraCount = 0;
      if (turn === fast.WHITE) {
        if (cr & fast.CASTLE_WK) activeBuf[extraCount++] = 769;
        if (cr & fast.CASTLE_WQ) activeBuf[extraCount++] = 770;
        if (cr & fast.CASTLE_BK) activeBuf[extraCount++] = 771;
        if (cr & fast.CASTLE_BQ) activeBuf[extraCount++] = 772;
        if (epSq >= 0) activeBuf[extraCount++] = 773 + epSq;
      } else {
        if (cr & fast.CASTLE_BK) activeBuf[extraCount++] = 769;
        if (cr & fast.CASTLE_BQ) activeBuf[extraCount++] = 770;
        if (cr & fast.CASTLE_WK) activeBuf[extraCount++] = 771;
        if (cr & fast.CASTLE_WQ) activeBuf[extraCount++] = 772;
        if (epSq >= 0) activeBuf[extraCount++] = 773 + (63 - epSq);
      }

      // Single-layer 64-op dot product!
      var out = outB;
      for (var hi = 0; hi < hidden; hi += 1) {
        var sum = acc[accOffset + hi];
        for (var j = 0; j < extraCount; j += 1) {
          sum += fc1Col[activeBuf[j] * hidden + hi];
        }
        out += outW[hi] * Math.tanh(sum * g1Table[mBase + hi] + b1Table[mBase + hi]);
      }
      return atanh(clampPrediction(out)) * residualScale;
    }

    function evaluateResidualFilm1L(fb) {
      var n = fast.encodeActiveCanonicalIndices(fb, activeBuf);
      var boardN = n;
      while (boardN > 0 && activeBuf[boardN - 1] >= boardWidth) boardN -= 1;
      var mBase = (fb.rules & 31) * hidden;
      var out = outB;
      for (var hi = 0; hi < hidden; hi += 1) {
        var sum = fc1B[hi];
        for (var j = 0; j < boardN; j += 1) {
          sum += fc1Col[activeBuf[j] * hidden + hi];
        }
        out += outW[hi] * Math.tanh(sum * g1Table[mBase + hi] + b1Table[mBase + hi]);
      }
      return atanh(clampPrediction(out)) * residualScale;
    }

    evaluateResidualFilm1L.isResidual = true;
    evaluateResidualFilm1L.createAccumulator = function createAccumulator() {
      var STACK_CAP = MAX_SEARCH_PLY + MAX_Q_DEPTH + 8;
      var accW = new Float64Array(STACK_CAP * hidden);
      var accB = new Float64Array(STACK_CAP * hidden);
      var sp = 0;

      function addPiece(dstW, dstB, off, p, sq, sign) {
        var idxW = ((p - 1) << 6) | sq;
        var idxB = ((p > 6 ? p - 7 : p + 5) << 6) | (63 - sq);
        var baseW = idxW * hidden;
        var baseB = idxB * hidden;
        if (sign > 0) {
          for (var k = 0; k < hidden; k += 1) {
            dstW[off + k] += fc1Col[baseW + k];
            dstB[off + k] += fc1Col[baseB + k];
          }
        } else {
          for (var k2 = 0; k2 < hidden; k2 += 1) {
            dstW[off + k2] -= fc1Col[baseW + k2];
            dstB[off + k2] -= fc1Col[baseB + k2];
          }
        }
      }

      return {
        reset: function reset(fb) {
          sp = 0;
          var base768 = 768 * hidden;
          for (var k = 0; k < hidden; k += 1) {
            var initVal = fc1B[k] + fc1Col[base768 + k];
            accW[k] = initVal;
            accB[k] = initVal;
          }
          var board = fb.board;
          for (var sq = 0; sq < 64; sq += 1) {
            var p = board[sq];
            if (p !== 0) addPiece(accW, accB, 0, p, sq, 1);
          }
        },
        pushMove: function pushMove(fb, move) {
          var prevOff = sp * hidden;
          sp += 1;
          var nextOff = sp * hidden;
          for (var k = 0; k < hidden; k += 1) {
            accW[nextOff + k] = accW[prevOff + k];
            accB[nextOff + k] = accB[prevOff + k];
          }
          var from = move & 63;
          var to = (move >>> 6) & 63;
          var promo = (move >>> 12) & 7;
          var moved = (move >>> 20) & 15;
          var isCastle = (move & fast.FLAG_CASTLE) !== 0;
          var prevSp = fb.sp - 1;
          var capPiece = fb.uCaptured[prevSp];
          var capSq = fb.uCapSq[prevSp];

          addPiece(accW, accB, nextOff, moved, from, -1);
          if (capPiece !== 0) addPiece(accW, accB, nextOff, capPiece, capSq, -1);

          if (isCastle) {
            var rookFrom, rookTo, rookPiece;
            if (to === 62) { rookFrom = 63; rookTo = 61; rookPiece = fast.WR; }
            else if (to === 58) { rookFrom = 56; rookTo = 59; rookPiece = fast.WR; }
            else if (to === 6) { rookFrom = 7; rookTo = 5; rookPiece = fast.BR; }
            else { rookFrom = 0; rookTo = 3; rookPiece = fast.BR; }
            addPiece(accW, accB, nextOff, rookPiece, rookFrom, -1);
            addPiece(accW, accB, nextOff, rookPiece, rookTo, 1);
            addPiece(accW, accB, nextOff, moved, to, 1);
          } else if ((fb.rules & fast.RULE_KAMIKAZE) !== 0 && capPiece !== 0) {
            // Kamikaze dual vanish
          } else {
            var placed = promo !== 0 ? ((moved > 6 ? 6 : 0) + promo) : moved;
            addPiece(accW, accB, nextOff, placed, to, 1);
          }
        },
        popMove: function popMove() {
          sp -= 1;
        },
        evaluate: function evaluate(fb) {
          var off = sp * hidden;
          return evalFromAcc(fb.turn === fast.WHITE ? accW : accB, off, fb);
        }
      };
    };

    return evaluateResidualFilm1L;
  }

  function createFastFilmEvaluator(model, scoreScale) {
    var boardWidth = model.boardInputs || 837;
    var hidden = model.hiddenSize || model.fc1Weights.length;
    var ruleHidden = model.ruleHiddenSize || model.ruleFc1Weights.length;

    var fc1W = new Float64Array(hidden * boardWidth);
    var fc1B = new Float64Array(hidden);
    var fc2W = new Float64Array(hidden * hidden);
    var fc2B = new Float64Array(hidden);
    var outW = new Float64Array(hidden);
    var outB = Number(model.outputBias) || 0;
    var h, i;

    for (h = 0; h < hidden; h += 1) {
      fc1B[h] = Number(model.fc1Biases[h]) || 0;
      fc2B[h] = Number(model.fc2Biases[h]) || 0;
      outW[h] = Number(model.outputWeights[h]) || 0;
      var r1 = model.fc1Weights[h];
      var b1 = h * boardWidth;
      for (i = 0; i < boardWidth; i += 1) fc1W[b1 + i] = Number(r1[i]);
      var r2 = model.fc2Weights[h];
      var b2 = h * hidden;
      for (i = 0; i < hidden; i += 1) fc2W[b2 + i] = Number(r2[i]);
    }

    // Precompute FiLM (gamma1, beta1, gamma2, beta2) for all 32 rule masks at load time!
    // Zero rule-hypernetwork overhead per search node.
    var g1Table = new Float64Array(32 * hidden);
    var b1Table = new Float64Array(32 * hidden);
    var g2Table = new Float64Array(32 * hidden);
    var b2Table = new Float64Array(32 * hidden);
    var rhBuf = new Float64Array(ruleHidden);

    for (var mask = 0; mask < 32; mask += 1) {
      var rf = [
        (mask & 1) ? 1 : 0,
        (mask & 2) ? 1 : 0,
        (mask & 4) ? 1 : 0,
        (mask & 8) ? 1 : 0,
        (mask & 16) ? 1 : 0
      ];
      for (var rh = 0; rh < ruleHidden; rh += 1) {
        var rSum = Number(model.ruleFc1Biases[rh]) || 0;
        var rRow = model.ruleFc1Weights[rh];
        for (i = 0; i < 5; i += 1) rSum += Number(rRow[i]) * rf[i];
        rhBuf[rh] = Math.tanh(rSum);
      }
      var mBase = mask * hidden;
      for (h = 0; h < hidden; h += 1) {
        var sG1 = Number(model.ruleFc2Biases[h]) || 0;
        var sB1 = Number(model.ruleFc2Biases[hidden + h]) || 0;
        var sG2 = Number(model.ruleFc2Biases[2 * hidden + h]) || 0;
        var sB2 = Number(model.ruleFc2Biases[3 * hidden + h]) || 0;
        var wG1 = model.ruleFc2Weights[h];
        var wB1 = model.ruleFc2Weights[hidden + h];
        var wG2 = model.ruleFc2Weights[2 * hidden + h];
        var wB2 = model.ruleFc2Weights[3 * hidden + h];
        for (rh = 0; rh < ruleHidden; rh += 1) {
          var rv = rhBuf[rh];
          sG1 += Number(wG1[rh]) * rv;
          sB1 += Number(wB1[rh]) * rv;
          sG2 += Number(wG2[rh]) * rv;
          sB2 += Number(wB2[rh]) * rv;
        }
        g1Table[mBase + h] = 1.0 + 0.25 * Math.tanh(sG1);
        b1Table[mBase + h] = 0.25 * Math.tanh(sB1);
        g2Table[mBase + h] = 1.0 + 0.25 * Math.tanh(sG2);
        b2Table[mBase + h] = 0.25 * Math.tanh(sB2);
      }
    }

    // Transpose fc1W to [boardWidth * hidden] (column-major) so adding/subtracting
    // a single piece feature is a contiguous 64-element SIMD-friendly loop!
    var fc1Col = new Float64Array(boardWidth * hidden);
    for (h = 0; h < hidden; h += 1) {
      for (i = 0; i < boardWidth; i += 1) {
        fc1Col[i * hidden + h] = fc1W[h * boardWidth + i];
      }
    }

    var activeBuf = new Int32Array(80);
    var h1Buf = new Float64Array(hidden);

    function evalFromAcc(acc, accOffset, fb) {
      var cr = fb.castling;
      var turn = fb.turn;
      var epSq = fb.epSq;
      var mBase = (fb.rules & 31) * hidden;
      var hi, j, sum, rowBase;

      // Extra non-piece active features (castling 769..772 + EP 773..836): at most 5!
      var extraCount = 0;
      if (turn === fast.WHITE) {
        if (cr & fast.CASTLE_WK) activeBuf[extraCount++] = 769;
        if (cr & fast.CASTLE_WQ) activeBuf[extraCount++] = 770;
        if (cr & fast.CASTLE_BK) activeBuf[extraCount++] = 771;
        if (cr & fast.CASTLE_BQ) activeBuf[extraCount++] = 772;
        if (epSq >= 0) activeBuf[extraCount++] = 773 + epSq;
      } else {
        if (cr & fast.CASTLE_BK) activeBuf[extraCount++] = 769;
        if (cr & fast.CASTLE_BQ) activeBuf[extraCount++] = 770;
        if (cr & fast.CASTLE_WK) activeBuf[extraCount++] = 771;
        if (cr & fast.CASTLE_WQ) activeBuf[extraCount++] = 772;
        if (epSq >= 0) activeBuf[extraCount++] = 773 + (63 - epSq);
      }

      // Layer 1: pre-accumulated board sum + 0..5 state flags + precomputed FiLM1
      for (hi = 0; hi < hidden; hi += 1) {
        sum = acc[accOffset + hi];
        for (j = 0; j < extraCount; j += 1) {
          sum += fc1Col[activeBuf[j] * hidden + hi];
        }
        h1Buf[hi] = Math.tanh(sum * g1Table[mBase + hi] + b1Table[mBase + hi]);
      }

      // Layer 2: residual FiLM2 + linear output
      var out = outB;
      for (hi = 0; hi < hidden; hi += 1) {
        sum = fc2B[hi];
        rowBase = hi * hidden;
        for (j = 0; j < hidden; j += 1) {
          sum += fc2W[rowBase + j] * h1Buf[j];
        }
        var h2 = Math.tanh(sum * g2Table[mBase + hi] + b2Table[mBase + hi]) + h1Buf[hi];
        out += outW[hi] * h2;
      }

      return atanh(clampPrediction(out)) * scoreScale;
    }

    function evaluateFastFilm(fb) {
      var n = fast.encodeActiveCanonicalIndices(fb, activeBuf);
      // Only take board indices (< 837); rules are applied via precomputed FiLM table
      var boardN = n;
      while (boardN > 0 && activeBuf[boardN - 1] >= boardWidth) {
        boardN -= 1;
      }
      var mBase = (fb.rules & 31) * hidden;
      var hi, j, sum, rowBase;

      // Layer 1: sparse board sum + FiLM1
      for (hi = 0; hi < hidden; hi += 1) {
        sum = fc1B[hi];
        rowBase = hi * boardWidth;
        for (j = 0; j < boardN; j += 1) {
          sum += fc1W[rowBase + activeBuf[j]];
        }
        h1Buf[hi] = Math.tanh(sum * g1Table[mBase + hi] + b1Table[mBase + hi]);
      }

      // Layer 2: residual FiLM2 + linear output
      var out = outB;
      for (hi = 0; hi < hidden; hi += 1) {
        sum = fc2B[hi];
        rowBase = hi * hidden;
        for (j = 0; j < hidden; j += 1) {
          sum += fc2W[rowBase + j] * h1Buf[j];
        }
        var h2 = Math.tanh(sum * g2Table[mBase + hi] + b2Table[mBase + hi]) + h1Buf[hi];
        out += outW[hi] * h2;
      }

      return atanh(clampPrediction(out)) * scoreScale;
    }

    // Attach incremental dual-perspective NNUE accumulator helper for FastSearcher
    evaluateFastFilm.createAccumulator = function createAccumulator() {
      var STACK_CAP = MAX_SEARCH_PLY + MAX_Q_DEPTH + 8;
      var accW = new Float64Array(STACK_CAP * hidden);
      var accB = new Float64Array(STACK_CAP * hidden);
      var sp = 0;

      function addPiece(dstW, dstB, off, p, sq, sign) {
        var idxW = ((p - 1) << 6) | sq;
        var idxB = ((p > 6 ? p - 7 : p + 5) << 6) | (63 - sq);
        var baseW = idxW * hidden;
        var baseB = idxB * hidden;
        if (sign > 0) {
          for (var k = 0; k < hidden; k += 1) {
            dstW[off + k] += fc1Col[baseW + k];
            dstB[off + k] += fc1Col[baseB + k];
          }
        } else {
          for (var k2 = 0; k2 < hidden; k2 += 1) {
            dstW[off + k2] -= fc1Col[baseW + k2];
            dstB[off + k2] -= fc1Col[baseB + k2];
          }
        }
      }

      return {
        reset: function reset(fb) {
          sp = 0;
          var base768 = 768 * hidden;
          for (var k = 0; k < hidden; k += 1) {
            var initVal = fc1B[k] + fc1Col[base768 + k];
            accW[k] = initVal;
            accB[k] = initVal;
          }
          var board = fb.board;
          for (var sq = 0; sq < 64; sq += 1) {
            var p = board[sq];
            if (p !== 0) addPiece(accW, accB, 0, p, sq, 1);
          }
        },
        pushMove: function pushMove(fb, move) {
          var prevOff = sp * hidden;
          sp += 1;
          var nextOff = sp * hidden;
          for (var k = 0; k < hidden; k += 1) {
            accW[nextOff + k] = accW[prevOff + k];
            accB[nextOff + k] = accB[prevOff + k];
          }

          var from = move & 63;
          var to = (move >>> 6) & 63;
          var promo = (move >>> 12) & 7;
          var moved = (move >>> 20) & 15;
          var isCastle = (move & fast.FLAG_CASTLE) !== 0;
          var prevSp = fb.sp - 1;
          var capPiece = fb.uCaptured[prevSp];
          var capSq = fb.uCapSq[prevSp];

          // 1. Remove moving piece from source
          addPiece(accW, accB, nextOff, moved, from, -1);

          // 2. Remove captured piece (normal, friendly fire, or en passant)
          if (capPiece !== 0) {
            addPiece(accW, accB, nextOff, capPiece, capSq, -1);
          }

          // 3. Place destination piece(s)
          if (isCastle) {
            var rookFrom, rookTo, rookPiece;
            if (to === 62) { rookFrom = 63; rookTo = 61; rookPiece = fast.WR; }
            else if (to === 58) { rookFrom = 56; rookTo = 59; rookPiece = fast.WR; }
            else if (to === 6) { rookFrom = 7; rookTo = 5; rookPiece = fast.BR; }
            else { rookFrom = 0; rookTo = 3; rookPiece = fast.BR; }
            addPiece(accW, accB, nextOff, rookPiece, rookFrom, -1);
            addPiece(accW, accB, nextOff, rookPiece, rookTo, 1);
            addPiece(accW, accB, nextOff, moved, to, 1);
          } else if ((fb.rules & fast.RULE_KAMIKAZE) !== 0 && capPiece !== 0) {
            // Kamikaze capture: both pieces vanished! Nothing placed on `to`.
          } else {
            var placed = promo !== 0 ? ((moved > 6 ? 6 : 0) + promo) : moved;
            addPiece(accW, accB, nextOff, placed, to, 1);
          }
        },
        popMove: function popMove() {
          sp -= 1;
        },
        evaluate: function evaluate(fb) {
          var off = sp * hidden;
          return evalFromAcc(fb.turn === fast.WHITE ? accW : accB, off, fb);
        }
      };
    };

    return evaluateFastFilm;
  }

  function TranspositionTable() {
    this.hashLo = new Uint32Array(TT_SIZE);
    this.hashHi = new Uint32Array(TT_SIZE);
    this.score = new Int32Array(TT_SIZE);
    this.bestMove = new Int32Array(TT_SIZE);
    this.depth = new Int8Array(TT_SIZE);
    this.flag = new Uint8Array(TT_SIZE);
    this.gen = new Uint8Array(TT_SIZE);
    this.currentGen = 1;
  }

  TranspositionTable.prototype.newSearch = function newSearch() {
    this.currentGen = (this.currentGen + 1) & 255;
    if (this.currentGen === 0) {
      this.flag.fill(0);
      this.currentGen = 1;
    }
  };

  TranspositionTable.prototype.clear = function clear() {
    this.flag.fill(0);
    this.currentGen = 1;
  };

  // Compute repetition-safe (lo, hi) Zobrist pair for a FastBoard
  function repHashLoHi(fb, outPair) {
    var lo = fb.hashLo;
    var hi = fb.hashHi;
    // Note: FastBoard.recomputeHash includes epSq; if no legal EP exists, mask it out
    if (fb.epSq >= 0 && !fb.hasLegalEnPassant()) {
      // Fall back to stringless recompute without EP: toggle EP via temporary clear
      var savedEp = fb.epSq;
      fb.epSq = -1;
      fb.recomputeHash();
      lo = fb.hashLo;
      hi = fb.hashHi;
      fb.epSq = savedEp;
      fb.hashLo = fb.hashLo; // will restore below
      fb.recomputeHash();
    }
    outPair[0] = lo;
    outPair[1] = hi;
  }

  // Compute history hash arrays from an array of engine states (e.g., game.history.map(h => h.state))
  function computeHistoryHashes(states) {
    var len = states ? states.length : 0;
    var lo = new Uint32Array(len);
    var hi = new Uint32Array(len);
    var fb = new fast.FastBoard();
    var pair = new Uint32Array(2);
    for (var i = 0; i < len; i += 1) {
      fb.loadState(states[i]);
      repHashLoHi(fb, pair);
      lo[i] = pair[0];
      hi[i] = pair[1];
    }
    return { lo: lo, hi: hi, length: len };
  }

  // Reusable Searcher instance so TT & scratch buffers persist across moves in a worker
  function FastSearcher() {
    this.fb = new fast.FastBoard();
    this.tt = new TranspositionTable();
    this.moveBuf = new Int32Array((MAX_SEARCH_PLY + MAX_Q_DEPTH + 4) * MOVE_STRIDE);
    this.scoreBuf = new Int32Array((MAX_SEARCH_PLY + MAX_Q_DEPTH + 4) * MOVE_STRIDE);
    this.killer1 = new Int32Array(MAX_SEARCH_PLY + 4);
    this.killer2 = new Int32Array(MAX_SEARCH_PLY + 4);
    this.history = new Int32Array(2 * 64 * 64);
    this.repLo = new Uint32Array(1024);
    this.repHi = new Uint32Array(1024);
    this.repLen = 0;
    this.nodes = 0;
    this.qnodes = 0;
    this.deadlineMs = 0;
    this.timedOut = false;
    this.pieceVals = null;
    this.leafEval = null;
    this.nnueAcc = null;
    this.blendWeight = 0;
    this.bareKingsDraw = true;
    this.useQuiescence = true;
    this.rootHistoryLen = 0;
  }

  FastSearcher.prototype.checkTime = function checkTime() {
    if (this.deadlineMs > 0 && (this.nodes & 1023) === 0 && nowMs() >= this.deadlineMs) {
      this.timedOut = true;
      return true;
    }
    return false;
  };

  FastSearcher.prototype.isRepetition = function isRepetition(lo, hi) {
    var count = 0;
    // Check prior positions in the repetition stack (all entries before current)
    for (var i = this.repLen - 1; i >= 0; i -= 1) {
      if (this.repLo[i] === lo && this.repHi[i] === hi) {
        count += 1;
        // 2 prior occurrences = 3rd visit = threefold draw.
        // If the repeat happened inside the search tree (i >= rootHistoryLen),
        // even a 2nd visit in-tree indicates a repeating cycle we can score as 0.
        if (count >= 2 || i >= this.rootHistoryLen) {
          return true;
        }
      }
    }
    return false;
  };

  FastSearcher.prototype.evalLeaf = function evalLeaf(inCheck, allowNn) {
    var staticScore = evaluateStatic(this.fb, this.pieceVals, inCheck);
    if (!allowNn || !this.leafEval || this.blendWeight <= 0) {
      return staticScore;
    }
    var nnScore = this.nnueAcc ? this.nnueAcc.evaluate(this.fb) : this.leafEval(this.fb);
    if (!Number.isFinite(nnScore)) return staticScore;
    if (this.leafEval.isResidual) {
      // Bound residual so it adds strategic/rule knowledge without overpowering forced tactics
      if (nnScore > 250) nnScore = 250;
      else if (nnScore < -250) nnScore = -250;
      return staticScore + Math.round(nnScore * this.blendWeight);
    }
    if (nnScore > WIN_SCORE / 2) nnScore = WIN_SCORE / 2;
    else if (nnScore < -WIN_SCORE / 2) nnScore = -WIN_SCORE / 2;
    if (this.blendWeight >= 1) return Math.round(nnScore);
    return Math.round(nnScore * this.blendWeight + staticScore * (1 - this.blendWeight));
  };

  FastSearcher.prototype.scoreMoves = function scoreMoves(start, end, ttMove, ply) {
    var moves = this.moveBuf;
    var scores = this.scoreBuf;
    var pieceVals = this.pieceVals;
    var kamikaze = (this.fb.rules & fast.RULE_KAMIKAZE) !== 0;
    var k1 = ply < MAX_SEARCH_PLY ? this.killer1[ply] : 0;
    var k2 = ply < MAX_SEARCH_PLY ? this.killer2[ply] : 0;
    var histBase = this.fb.turn << 12;
    var history = this.history;

    for (var i = start; i < end; i += 1) {
      var m = moves[i];
      if (m === ttMove) {
        scores[i] = 10000000;
        continue;
      }
      var s = 0;
      if (m & fast.FLAG_CAPTURE) {
        var movedType = fast.pieceType(fast.movePiece(m));
        var capType = fast.pieceType(fast.moveCaptured(m));
        var victimVal = pieceVals[capType];
        var moverVal = pieceVals[movedType];
        if (m & fast.FLAG_FRIENDLY) {
          // Friendly fire sacrifices are usually bad unless tactical; order after quiet moves
          s = -50000 - victimVal * 4 - (kamikaze ? moverVal * 4 : 0);
        } else if (kamikaze) {
          // In Kamikaze, you lose your own piece too! Prefer positive material trades.
          s = 1000000 + (victimVal - moverVal) * 16;
        } else {
          // Classic MVV-LVA
          s = 1000000 + victimVal * 16 - moverVal;
        }
      } else if (m & (7 << 12)) {
        var promoType = (m >>> 12) & 7;
        s = 900000 + pieceVals[promoType] * 10;
      } else if (m === k1) {
        s = 800000;
      } else if (m === k2) {
        s = 790000;
      } else {
        s = history[histBase | ((m & 63) << 6) | ((m >>> 6) & 63)];
        if (m & fast.FLAG_CASTLE) s += 500;
      }
      scores[i] = s;
    }
  };

  // Selection sort next best move into position `idx` (avoids sorting moves after beta cutoff)
  FastSearcher.prototype.pickMove = function pickMove(idx, end) {
    var scores = this.scoreBuf;
    var moves = this.moveBuf;
    var bestIdx = idx;
    var bestScore = scores[idx];
    for (var i = idx + 1; i < end; i += 1) {
      if (scores[i] > bestScore) {
        bestScore = scores[i];
        bestIdx = i;
      }
    }
    if (bestIdx !== idx) {
      var tm = moves[idx];
      moves[idx] = moves[bestIdx];
      moves[bestIdx] = tm;
      var ts = scores[idx];
      scores[idx] = scores[bestIdx];
      scores[bestIdx] = ts;
    }
    return moves[idx];
  };

  FastSearcher.prototype.qsearch = function qsearch(alpha, beta, ply, qdepth) {
    this.nodes += 1;
    this.qnodes += 1;
    if (this.checkTime()) return 0;

    var fb = this.fb;
    if (this.bareKingsDraw && fb.isBareKings()) return 0;

    var us = fb.turn;
    var inCheck = fb.isInCheck(us);
    // For fast residual NNUE, only call NNUE at the main-search horizon (qdepth === MAX_Q_DEPTH)
    // and skip NNUE updates/evals inside nested quiescence captures!
    var skipQnn = Boolean(this.leafEval && this.leafEval.isResidual);
    var allowNn = !skipQnn || qdepth === MAX_Q_DEPTH;

    if (qdepth <= 0 || ply >= MAX_SEARCH_PLY + MAX_Q_DEPTH) {
      return this.evalLeaf(inCheck, allowNn);
    }

    var standPat = -WIN_SCORE;
    if (!inCheck) {
      standPat = this.evalLeaf(false, allowNn);
      if (standPat >= beta) return beta;
      if (standPat > alpha) alpha = standPat;
    }

    var start = ply * MOVE_STRIDE;
    // When in check, search all evasions; otherwise only captures & promotions
    var end = fb.generatePseudoMoves(this.moveBuf, start, !inCheck);
    this.scoreMoves(start, end, 0, ply);

    var legalCount = 0;
    for (var i = start; i < end; i += 1) {
      var m = this.pickMove(i, end);

      // In quiescence when not in check, skip friendly-fire captures (too noisy for qsearch;
      // tactical friendly-fire sacrifices are explored in main search).
      if (!inCheck && (m & fast.FLAG_FRIENDLY)) continue;

      fb.makeMove(m);
      if (fb.isInCheck(us)) {
        fb.unmakeMove(m);
        continue;
      }
      legalCount += 1;
      if (this.nnueAcc && !skipQnn) this.nnueAcc.pushMove(fb, m);

      var score = -this.qsearch(-beta, -alpha, ply + 1, qdepth - 1);
      if (this.nnueAcc && !skipQnn) this.nnueAcc.popMove();
      fb.unmakeMove(m);

      if (this.timedOut) return 0;
      if (score >= beta) return beta;
      if (score > alpha) alpha = score;
    }

    if (inCheck && legalCount === 0) {
      return -(WIN_SCORE - ply);
    }

    return alpha;
  };

  FastSearcher.prototype.negamax = function negamax(depth, alpha, beta, ply) {
    this.nodes += 1;
    if (this.checkTime()) return 0;

    var fb = this.fb;
    if (this.bareKingsDraw && fb.isBareKings()) return 0;

    var lo = fb.hashLo;
    var hi = fb.hashHi;

    if (ply > 0 && this.isRepetition(lo, hi)) {
      return 0;
    }

    // Mate distance pruning
    var mateAlpha = -(WIN_SCORE - ply);
    var mateBeta = WIN_SCORE - ply - 1;
    if (alpha < mateAlpha) alpha = mateAlpha;
    if (beta > mateBeta) beta = mateBeta;
    if (alpha >= beta) return alpha;

    var us = fb.turn;
    var inCheck = fb.isInCheck(us);

    // Check extension (1 ply) so forced checks/mates aren't cut off at horizon
    if (inCheck && ply < MAX_SEARCH_PLY - 4) {
      depth += 1;
    }

    if (depth <= 0) {
      if (this.useQuiescence) {
        return this.qsearch(alpha, beta, ply, MAX_Q_DEPTH);
      }
      return this.evalLeaf(inCheck, true);
    }

    // Transposition Table probe
    var tt = this.tt;
    var ttIdx = lo & TT_MASK;
    var ttMove = 0;
    if (tt.flag[ttIdx] !== 0 && tt.hashLo[ttIdx] === lo && tt.hashHi[ttIdx] === hi) {
      ttMove = tt.bestMove[ttIdx];
      if (tt.depth[ttIdx] >= depth && ply > 0) {
        var ttScore = tt.score[ttIdx];
        if (ttScore >= MATE_THRESHOLD) ttScore -= ply;
        else if (ttScore <= -MATE_THRESHOLD) ttScore += ply;
        var ttFlag = tt.flag[ttIdx];
        if (ttFlag === TT_EXACT) return ttScore;
        if (ttFlag === TT_LOWER && ttScore >= beta) return ttScore;
        if (ttFlag === TT_UPPER && ttScore <= alpha) return ttScore;
      }
    }

    var start = ply * MOVE_STRIDE;
    var end = fb.generatePseudoMoves(this.moveBuf, start, false);
    this.scoreMoves(start, end, ttMove, ply);

    // Push current position onto repetition stack
    this.repLo[this.repLen] = lo;
    this.repHi[this.repLen] = hi;
    this.repLen += 1;

    var origAlpha = alpha;
    var bestScore = -WIN_SCORE - 1;
    var bestMove = 0;
    var legalCount = 0;

    for (var i = start; i < end; i += 1) {
      var m = this.pickMove(i, end);
      fb.makeMove(m);
      if (fb.isInCheck(us)) {
        fb.unmakeMove(m);
        continue;
      }
      legalCount += 1;
      if (this.nnueAcc) this.nnueAcc.pushMove(fb, m);

      var score;
      if (legalCount === 1) {
        score = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
      } else {
        // Principal Variation Search (zero-window search first)
        score = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1);
        if (!this.timedOut && score > alpha && score < beta) {
          score = -this.negamax(depth - 1, -beta, -alpha, ply + 1);
        }
      }

      if (this.nnueAcc) this.nnueAcc.popMove();
      fb.unmakeMove(m);

      if (this.timedOut) {
        this.repLen -= 1;
        return 0;
      }

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
        if (score > alpha) {
          alpha = score;
          if (alpha >= beta) {
            // Update killer & history heuristics on quiet beta cutoffs
            if (!(m & fast.FLAG_CAPTURE) && !(m & (7 << 12))) {
              if (ply < MAX_SEARCH_PLY && this.killer1[ply] !== m) {
                this.killer2[ply] = this.killer1[ply];
                this.killer1[ply] = m;
              }
              var hIdx = (us << 12) | ((m & 63) << 6) | ((m >>> 6) & 63);
              this.history[hIdx] += depth * depth;
              if (this.history[hIdx] > 400000) {
                // Prevent overflow by aging history
                for (var h = 0; h < this.history.length; h += 1) {
                  this.history[h] >>= 1;
                }
              }
            }
            break;
          }
        }
      }
    }

    this.repLen -= 1;

    if (legalCount === 0) {
      return inCheck ? -(WIN_SCORE - ply) : 0;
    }

    // Store in Transposition Table
    var storeScore = bestScore;
    if (storeScore >= MATE_THRESHOLD) storeScore += ply;
    else if (storeScore <= -MATE_THRESHOLD) storeScore -= ply;

    var storeFlag = TT_EXACT;
    if (bestScore <= origAlpha) storeFlag = TT_UPPER;
    else if (bestScore >= beta) storeFlag = TT_LOWER;

    if (tt.gen[ttIdx] !== tt.currentGen || depth >= tt.depth[ttIdx]) {
      tt.hashLo[ttIdx] = lo;
      tt.hashHi[ttIdx] = hi;
      tt.score[ttIdx] = storeScore;
      tt.bestMove[ttIdx] = bestMove;
      tt.depth[ttIdx] = depth;
      tt.flag[ttIdx] = storeFlag;
      tt.gen[ttIdx] = tt.currentGen;
    }

    return bestScore;
  };

  FastSearcher.prototype.extractPv = function extractPv(maxLen) {
    var pv = [];
    var seen = new Set();
    var fb = this.fb;
    var tt = this.tt;
    var applied = [];

    for (var i = 0; i < maxLen; i += 1) {
      var key = fb.hashLo + ":" + fb.hashHi;
      if (seen.has(key)) break;
      seen.add(key);

      var ttIdx = fb.hashLo & TT_MASK;
      if (tt.flag[ttIdx] === 0 || tt.hashLo[ttIdx] !== fb.hashLo || tt.hashHi[ttIdx] !== fb.hashHi) {
        break;
      }
      var m = tt.bestMove[ttIdx];
      if (!m) break;

      // Verify move is legal in current position
      var buf = new Int32Array(256);
      var n = fb.generateLegalMoves(buf, 0, false);
      var found = false;
      for (var j = 0; j < n; j += 1) {
        if (buf[j] === m) { found = true; break; }
      }
      if (!found) break;

      pv.push(fast.moveToUci(m));
      fb.makeMove(m);
      applied.push(m);
    }

    for (var k = applied.length - 1; k >= 0; k -= 1) {
      fb.unmakeMove(applied[k]);
    }
    return pv;
  };

  FastSearcher.prototype.search = function search(state, options) {
    var config = options || {};
    var startMs = nowMs();
    var moveTime = Number(config.moveTime) || 0;
    var maxDepth = Number(config.maxDepth || config.depth) || (moveTime > 0 ? 16 : 4);
    var fb = this.fb;

    fb.loadState(state);
    this.pieceVals = buildPieceValues(fb.rules);
    this.bareKingsDraw = config.bareKingsDraw !== undefined ? Boolean(config.bareKingsDraw) : true;
    this.useQuiescence = config.quiescence !== undefined ? Boolean(config.quiescence) : true;

    if (this.bareKingsDraw && fb.isBareKings()) {
      return null;
    }

    // Resolve optional neural network evaluator
    this.leafEval = typeof config.fastLeafEvaluator === "function"
      ? config.fastLeafEvaluator
      : (config.valueModel ? createFastValueEvaluator(config.valueModel, config) : null);
    var blend = Number(config.modelBlendWeight);
    this.blendWeight = Number.isFinite(blend) ? Math.max(0, Math.min(1, blend)) : (this.leafEval ? 0.1 : 0);
    if (this.leafEval && this.blendWeight > 0 && typeof this.leafEval.createAccumulator === "function") {
      this.nnueAcc = this.leafEval.createAccumulator();
      this.nnueAcc.reset(fb);
    } else {
      this.nnueAcc = null;
    }

    // Seed repetition history
    this.repLen = 0;
    if (config.historyHashes && config.historyHashes.lo && config.historyHashes.hi) {
      var hLen = Math.min(config.historyHashes.lo.length, 900);
      for (var h = 0; h < hLen; h += 1) {
        this.repLo[h] = config.historyHashes.lo[h];
        this.repHi[h] = config.historyHashes.hi[h];
      }
      this.repLen = hLen;
    } else if (Array.isArray(config.historyStates)) {
      var computed = computeHistoryHashes(config.historyStates);
      var cLen = Math.min(computed.length, 900);
      for (var c = 0; c < cLen; c += 1) {
        this.repLo[c] = computed.lo[c];
        this.repHi[c] = computed.hi[c];
      }
      this.repLen = cLen;
    }
    this.rootHistoryLen = this.repLen;

    // Generate legal root moves
    var rootEnd = fb.generateLegalMoves(this.moveBuf, 0, false);
    if (rootEnd === 0) {
      return null;
    }

    // If only 1 legal move and no score requested, return it immediately!
    if (rootEnd === 1 && !config.forceSearch) {
      var forced = this.moveBuf[0];
      return {
        move: fast.unpackMove(forced),
        uci: fast.moveToUci(forced),
        score: 0,
        depth: 1,
        nodes: 1,
        qnodes: 0,
        elapsedMs: nowMs() - startMs,
        nps: 0,
        pv: [fast.moveToUci(forced)]
      };
    }

    this.tt.newSearch();
    this.killer1.fill(0);
    this.killer2.fill(0);
    // Decay history table between moves
    for (var hi = 0; hi < this.history.length; hi += 1) {
      this.history[hi] >>= 2;
    }

    this.nodes = 0;
    this.qnodes = 0;
    this.timedOut = false;
    this.deadlineMs = moveTime > 0 ? startMs + Math.max(25, moveTime - 8) : 0;

    var bestMove = this.moveBuf[0];
    var bestScore = 0;
    var completedDepth = 0;
    var rootMoves = this.moveBuf.slice(0, rootEnd);

    // Push root onto repetition stack
    this.repLo[this.repLen] = fb.hashLo;
    this.repHi[this.repLen] = fb.hashHi;
    this.repLen += 1;

    for (var depth = 1; depth <= maxDepth; depth += 1) {
      // Order root moves (previous iteration's best move first)
      for (var r = 0; r < rootEnd; r += 1) {
        this.moveBuf[r] = rootMoves[r];
      }
      this.scoreMoves(0, rootEnd, bestMove, 0);

      var alpha = -WIN_SCORE - 1;
      var beta = WIN_SCORE + 1;
      var iterBestMove = 0;
      var iterBestScore = -WIN_SCORE - 1;
      var us = fb.turn;

      for (var i = 0; i < rootEnd; i += 1) {
        var m = this.pickMove(i, rootEnd);
        fb.makeMove(m);
        if (this.nnueAcc) this.nnueAcc.pushMove(fb, m);

        var score;
        if (i === 0) {
          score = -this.negamax(depth - 1, -beta, -alpha, 1);
        } else {
          score = -this.negamax(depth - 1, -alpha - 1, -alpha, 1);
          if (!this.timedOut && score > alpha && score < beta) {
            score = -this.negamax(depth - 1, -beta, -alpha, 1);
          }
        }

        if (this.nnueAcc) this.nnueAcc.popMove();
        fb.unmakeMove(m);

        if (this.timedOut) break;

        if (score > iterBestScore) {
          iterBestScore = score;
          iterBestMove = m;
          if (score > alpha) {
            alpha = score;
          }
        }
      }

      if (this.timedOut) {
        // If we found a strictly better move during partial iteration? Only commit
        // completed iterations to avoid incomplete-search blunders.
        break;
      }

      if (iterBestMove) {
        bestMove = iterBestMove;
        bestScore = iterBestScore;
        completedDepth = depth;
        // Store root best move in TT for PV extraction
        var rIdx = fb.hashLo & TT_MASK;
        this.tt.hashLo[rIdx] = fb.hashLo;
        this.tt.hashHi[rIdx] = fb.hashHi;
        this.tt.bestMove[rIdx] = bestMove;
        this.tt.score[rIdx] = bestScore;
        this.tt.depth[rIdx] = depth;
        this.tt.flag[rIdx] = TT_EXACT;
        this.tt.gen[rIdx] = this.tt.currentGen;
      }

      // Stop early if a forced mate is found
      if (Math.abs(bestScore) >= MATE_THRESHOLD) {
        break;
      }

      // Soft time check: if we already used >55% of our budget, don't start a deeper iteration
      if (this.deadlineMs > 0 && (nowMs() - startMs) > moveTime * 0.55) {
        break;
      }
    }

    this.repLen -= 1;

    var elapsed = Math.max(0.01, nowMs() - startMs);
    return {
      move: fast.unpackMove(bestMove),
      uci: fast.moveToUci(bestMove),
      score: bestScore,
      depth: completedDepth,
      nodes: this.nodes,
      qnodes: this.qnodes,
      elapsedMs: elapsed,
      nps: Math.round((this.nodes * 1000) / elapsed),
      pv: this.extractPv(Math.max(4, completedDepth))
    };
  };

  var sharedSearcher = new FastSearcher();

  function searchPosition(state, options) {
    return sharedSearcher.search(state, options);
  }

  function chooseSearchMove(state, options) {
    var result = sharedSearcher.search(state, options);
    return result ? result.move : null;
  }

  return {
    WIN_SCORE: WIN_SCORE,
    MATE_THRESHOLD: MATE_THRESHOLD,
    FastSearcher: FastSearcher,
    evaluateStaticState: evaluateStaticState,
    createFastValueEvaluator: createFastValueEvaluator,
    computeHistoryHashes: computeHistoryHashes,
    searchPosition: searchPosition,
    chooseSearchMove: chooseSearchMove
  };
}));
