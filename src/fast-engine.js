(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./engine.js"));
  } else {
    root.ChessPlusFastEngine = factory(root.ChessPlus);
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function (engine) {
  "use strict";

  // Piece codes stored in Int8Array(64):
  // 0 = empty, 1..6 = White P,N,B,R,Q,K, 7..12 = Black p,n,b,r,q,k
  var EMPTY = 0;
  var WP = 1, WN = 2, WB = 3, WR = 4, WQ = 5, WK = 6;
  var BP = 7, BN = 8, BB = 9, BR = 10, BQ = 11, BK = 12;

  var TYPE_P = 1, TYPE_N = 2, TYPE_B = 3, TYPE_R = 4, TYPE_Q = 5, TYPE_K = 6;
  var WHITE = 0, BLACK = 1;

  // Rule bitmask flags (matches Challenges.keys bit order)
  var RULE_FRIENDLY_FIRE = 1;
  var RULE_KAMIKAZE = 2;
  var RULE_WRAP_AROUND = 4;
  var RULE_DOUBLE_PAWN = 8;
  var RULE_JUMP_PAWN = 16;

  // Castling bitmask flags
  var CASTLE_WK = 1, CASTLE_WQ = 2, CASTLE_BK = 4, CASTLE_BQ = 8;

  // Packed 32-bit move layout:
  // bits  0..5 : from (0..63)
  // bits  6..11: to (0..63)
  // bits 12..14: promo piece type (0=none, 2=N, 3=B, 4=R, 5=Q)
  // bit  15    : FLAG_CAPTURE
  // bit  16    : FLAG_EP
  // bit  17    : FLAG_CASTLE
  // bit  18    : FLAG_FRIENDLY
  // bit  19    : FLAG_WRAP
  // bits 20..23: movedPiece (1..12)
  // bits 24..27: capturedPiece (0..12)
  var FLAG_CAPTURE = 1 << 15;
  var FLAG_EP = 1 << 16;
  var FLAG_CASTLE = 1 << 17;
  var FLAG_FRIENDLY = 1 << 18;
  var FLAG_WRAP = 1 << 19;

  var PROMO_TYPES = [TYPE_Q, TYPE_R, TYPE_B, TYPE_N];
  var TYPE_TO_CHAR = ["", "p", "n", "b", "r", "q", "k"];
  var CHAR_TO_TYPE = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };

  var KNIGHT_DX = [1, 2, 2, 1, -1, -2, -2, -1];
  var KNIGHT_DY = [2, 1, -1, -2, -2, -1, 1, 2];
  var KING_DX = [-1, 0, 1, -1, 1, -1, 0, 1];
  var KING_DY = [-1, -1, -1, 0, 0, 1, 1, 1];
  var BISHOP_DX = [-1, 1, 1, -1];
  var BISHOP_DY = [-1, -1, 1, 1];
  var ROOK_DX = [0, 1, 0, -1];
  var ROOK_DY = [-1, 0, 1, 0];
  var QUEEN_DX = [-1, 0, 1, 1, 1, 0, -1, -1];
  var QUEEN_DY = [-1, -1, -1, 0, 1, 1, 1, 0];

  // Deterministic 64-bit Zobrist tables (two Uint32 halves for zero-BigInt speed)
  var prngState = 0x9e3779b9;
  function nextU32() {
    var t = (prngState += 0x6d2b79f5) | 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  var Z_PIECE_LO = new Uint32Array(13 * 64);
  var Z_PIECE_HI = new Uint32Array(13 * 64);
  var Z_CASTLE_LO = new Uint32Array(16);
  var Z_CASTLE_HI = new Uint32Array(16);
  var Z_EP_LO = new Uint32Array(65);
  var Z_EP_HI = new Uint32Array(65);
  var Z_RULES_LO = new Uint32Array(32);
  var Z_RULES_HI = new Uint32Array(32);
  var Z_TURN_LO = nextU32();
  var Z_TURN_HI = nextU32();

  (function initZobrist() {
    var i;
    for (i = 64; i < 13 * 64; i += 1) {
      Z_PIECE_LO[i] = nextU32();
      Z_PIECE_HI[i] = nextU32();
    }
    for (i = 0; i < 16; i += 1) {
      Z_CASTLE_LO[i] = nextU32();
      Z_CASTLE_HI[i] = nextU32();
    }
    for (i = 0; i < 65; i += 1) {
      Z_EP_LO[i] = nextU32();
      Z_EP_HI[i] = nextU32();
    }
    for (i = 0; i < 32; i += 1) {
      Z_RULES_LO[i] = nextU32();
      Z_RULES_HI[i] = nextU32();
    }
  }());

  // Undo stack capacity (max search depth + quiescence depth)
  var MAX_PLY = 128;

  function packMove(from, to, promo, flags, movedPiece, capturedPiece) {
    return (
      from |
      (to << 6) |
      (promo << 12) |
      flags |
      (movedPiece << 20) |
      (capturedPiece << 24)
    );
  }

  function moveFrom(m) { return m & 63; }
  function moveTo(m) { return (m >>> 6) & 63; }
  function movePromo(m) { return (m >>> 12) & 7; }
  function moveIsCapture(m) { return (m & FLAG_CAPTURE) !== 0; }
  function moveIsEp(m) { return (m & FLAG_EP) !== 0; }
  function moveIsCastle(m) { return (m & FLAG_CASTLE) !== 0; }
  function moveIsFriendly(m) { return (m & FLAG_FRIENDLY) !== 0; }
  function moveIsWrap(m) { return (m & FLAG_WRAP) !== 0; }
  function movePiece(m) { return (m >>> 20) & 15; }
  function moveCaptured(m) { return (m >>> 24) & 15; }

  function rulesToMask(rules) {
    var mask = 0;
    if (!rules) return 0;
    if (rules.friendlyFire) mask |= RULE_FRIENDLY_FIRE;
    if (rules.kamikaze) mask |= RULE_KAMIKAZE;
    if (rules.wrapAround) mask |= RULE_WRAP_AROUND;
    if (rules.doubleDirectionPawns) mask |= RULE_DOUBLE_PAWN;
    if (rules.jumpPawns) mask |= RULE_JUMP_PAWN;
    return mask;
  }

  function pieceType(p) {
    return p > 6 ? p - 6 : p;
  }

  function pieceColor(p) {
    return p > 6 ? BLACK : WHITE;
  }

  function FastBoard() {
    this.board = new Int8Array(64);
    this.turn = WHITE;
    this.rules = 0;
    this.castling = 0;
    this.epSq = -1;
    this.epPawnSq = -1;
    this.epColor = -1;
    this.fullmoveNumber = 1;
    this.kingSq = new Int8Array(2);
    this.kingSq[0] = -1;
    this.kingSq[1] = -1;
    this.nonKingCount = 0;
    this.hashLo = 0;
    this.hashHi = 0;

    // Pre-allocated undo stack (flat typed arrays -> zero GC pressure)
    this.sp = 0;
    this.uCastling = new Uint8Array(MAX_PLY);
    this.uEpSq = new Int8Array(MAX_PLY);
    this.uEpPawnSq = new Int8Array(MAX_PLY);
    this.uEpColor = new Int8Array(MAX_PLY);
    this.uCaptured = new Int8Array(MAX_PLY);
    this.uCapSq = new Int8Array(MAX_PLY);
    this.uHashLo = new Uint32Array(MAX_PLY);
    this.uHashHi = new Uint32Array(MAX_PLY);
    this.uNonKing = new Int8Array(MAX_PLY);
    this.uWKing = new Int8Array(MAX_PLY);
    this.uBKing = new Int8Array(MAX_PLY);

    // Scratch buffer for wrap-around sliding move deduplication
    this._seen = new Int32Array(64);
    this._seenIdx = new Int32Array(64);
    this._stamp = 0;
  }

  FastBoard.prototype.recomputeHash = function recomputeHash() {
    var lo = Z_RULES_LO[this.rules] ^ Z_CASTLE_LO[this.castling];
    var hi = Z_RULES_HI[this.rules] ^ Z_CASTLE_HI[this.castling];
    var epIndex = this.epSq >= 0 ? this.epSq : 64;
    var sq;
    var p;

    lo ^= Z_EP_LO[epIndex];
    hi ^= Z_EP_HI[epIndex];

    if (this.turn === BLACK) {
      lo ^= Z_TURN_LO;
      hi ^= Z_TURN_HI;
    }

    for (sq = 0; sq < 64; sq += 1) {
      p = this.board[sq];
      if (p !== 0) {
        lo ^= Z_PIECE_LO[(p << 6) | sq];
        hi ^= Z_PIECE_HI[(p << 6) | sq];
      }
    }

    this.hashLo = lo >>> 0;
    this.hashHi = hi >>> 0;
  };

  FastBoard.prototype.loadState = function loadState(state) {
    var sq;
    var obj;
    var p;
    var cr = state.castlingRights;

    this.board.fill(0);
    this.kingSq[0] = -1;
    this.kingSq[1] = -1;
    this.nonKingCount = 0;
    this.sp = 0;

    for (sq = 0; sq < 64; sq += 1) {
      obj = state.board[sq];
      if (!obj) continue;
      p = CHAR_TO_TYPE[obj.type] + (obj.color === "b" ? 6 : 0);
      this.board[sq] = p;
      if (p === WK) this.kingSq[0] = sq;
      else if (p === BK) this.kingSq[1] = sq;
      else this.nonKingCount += 1;
    }

    this.turn = state.turn === "b" ? BLACK : WHITE;
    this.rules = rulesToMask(state.rules);
    this.castling =
      (cr.w.k ? CASTLE_WK : 0) |
      (cr.w.q ? CASTLE_WQ : 0) |
      (cr.b.k ? CASTLE_BK : 0) |
      (cr.b.q ? CASTLE_BQ : 0);

    if (state.enPassant) {
      this.epSq = (state.enPassant.y << 3) | state.enPassant.x;
      this.epPawnSq = (state.enPassant.pawnY << 3) | state.enPassant.pawnX;
      this.epColor = state.enPassant.color === "b" ? BLACK : WHITE;
    } else {
      this.epSq = -1;
      this.epPawnSq = -1;
      this.epColor = -1;
    }

    this.fullmoveNumber = state.fullmoveNumber || 1;
    this.recomputeHash();
    return this;
  };

  FastBoard.prototype.isBareKings = function isBareKings() {
    return this.nonKingCount === 0 && this.kingSq[0] >= 0 && this.kingSq[1] >= 0;
  };

  // Attacks NEVER wrap around (matches engine.js isSquareAttacked).
  FastBoard.prototype.isSquareAttacked = function isSquareAttacked(sq, byColor) {
    var board = this.board;
    var x = sq & 7;
    var y = sq >>> 3;
    var base = byColor === BLACK ? 6 : 0;
    var pawn = base + TYPE_P;
    var knight = base + TYPE_N;
    var bishop = base + TYPE_B;
    var rook = base + TYPE_R;
    var queen = base + TYPE_Q;
    var king = base + TYPE_K;
    var i, nx, ny, p;

    // 1. Pawn attacks (reverse direction from target square)
    // White pawns attack dy = -1, so an attacking white pawn sits at y + 1.
    // Black pawns attack dy = +1, so an attacking black pawn sits at y - 1.
    var doublePawn = (this.rules & RULE_DOUBLE_PAWN) !== 0;
    if (byColor === WHITE || doublePawn) {
      ny = y + 1;
      if (ny < 8) {
        if (x > 0 && board[(ny << 3) | (x - 1)] === pawn) return true;
        if (x < 7 && board[(ny << 3) | (x + 1)] === pawn) return true;
      }
    }
    if (byColor === BLACK || doublePawn) {
      ny = y - 1;
      if (ny >= 0) {
        if (x > 0 && board[(ny << 3) | (x - 1)] === pawn) return true;
        if (x < 7 && board[(ny << 3) | (x + 1)] === pawn) return true;
      }
    }

    // 2. Knight attacks
    for (i = 0; i < 8; i += 1) {
      nx = x + KNIGHT_DX[i];
      ny = y + KNIGHT_DY[i];
      if ((nx & ~7) === 0 && (ny & ~7) === 0) {
        if (board[(ny << 3) | nx] === knight) return true;
      }
    }

    // 3. King attacks
    for (i = 0; i < 8; i += 1) {
      nx = x + KING_DX[i];
      ny = y + KING_DY[i];
      if ((nx & ~7) === 0 && (ny & ~7) === 0) {
        if (board[(ny << 3) | nx] === king) return true;
      }
    }

    // 4. Orthogonal sliding (Rook / Queen)
    for (i = 0; i < 4; i += 1) {
      var dx = ROOK_DX[i];
      var dy = ROOK_DY[i];
      nx = x + dx;
      ny = y + dy;
      while ((nx & ~7) === 0 && (ny & ~7) === 0) {
        p = board[(ny << 3) | nx];
        if (p !== 0) {
          if (p === rook || p === queen) return true;
          break;
        }
        nx += dx;
        ny += dy;
      }
    }

    // 5. Diagonal sliding (Bishop / Queen)
    for (i = 0; i < 4; i += 1) {
      var bdx = BISHOP_DX[i];
      var bdy = BISHOP_DY[i];
      nx = x + bdx;
      ny = y + bdy;
      while ((nx & ~7) === 0 && (ny & ~7) === 0) {
        p = board[(ny << 3) | nx];
        if (p !== 0) {
          if (p === bishop || p === queen) return true;
          break;
        }
        nx += bdx;
        ny += bdy;
      }
    }

    return false;
  };

  FastBoard.prototype.isInCheck = function isInCheck(color) {
    var ksq = this.kingSq[color];
    if (ksq < 0) return true;
    return this.isSquareAttacked(ksq, color ^ 1);
  };

  FastBoard.prototype.makeMove = function makeMove(move) {
    var sp = this.sp;
    var board = this.board;
    var from = move & 63;
    var to = (move >>> 6) & 63;
    var promo = (move >>> 12) & 7;
    var moved = (move >>> 20) & 15;
    var isEp = (move & FLAG_EP) !== 0;
    var isCastle = (move & FLAG_CASTLE) !== 0;
    var isCap = (move & FLAG_CAPTURE) !== 0;
    var rules = this.rules;
    var lo = this.hashLo;
    var hi = this.hashHi;
    var capSq = -1;
    var capPiece = 0;
    var castling = this.castling;
    var oldEpIdx = this.epSq >= 0 ? this.epSq : 64;

    // Save undo state
    this.uCastling[sp] = castling;
    this.uEpSq[sp] = this.epSq;
    this.uEpPawnSq[sp] = this.epPawnSq;
    this.uEpColor[sp] = this.epColor;
    this.uHashLo[sp] = lo;
    this.uHashHi[sp] = hi;
    this.uNonKing[sp] = this.nonKingCount;
    this.uWKing[sp] = this.kingSq[0];
    this.uBKing[sp] = this.kingSq[1];

    // Clear old EP and castling from hash
    lo ^= Z_EP_LO[oldEpIdx] ^ Z_CASTLE_LO[castling];
    hi ^= Z_EP_HI[oldEpIdx] ^ Z_CASTLE_HI[castling];

    // Reset EP
    this.epSq = -1;
    this.epPawnSq = -1;
    this.epColor = -1;

    // Update castling rights for moving piece
    if (moved === WK) {
      castling &= ~(CASTLE_WK | CASTLE_WQ);
    } else if (moved === BK) {
      castling &= ~(CASTLE_BK | CASTLE_BQ);
    } else if (moved === WR) {
      if (from === 63) castling &= ~CASTLE_WK;
      else if (from === 56) castling &= ~CASTLE_WQ;
    } else if (moved === BR) {
      if (from === 7) castling &= ~CASTLE_BK;
      else if (from === 0) castling &= ~CASTLE_BQ;
    }

    // Remove moving piece from source
    board[from] = 0;
    lo ^= Z_PIECE_LO[(moved << 6) | from];
    hi ^= Z_PIECE_HI[(moved << 6) | from];

    // Handle capture
    if (isCap) {
      capSq = isEp ? this.uEpPawnSq[sp] : to;
      capPiece = board[capSq];
      if (capPiece !== 0) {
        board[capSq] = 0;
        lo ^= Z_PIECE_LO[(capPiece << 6) | capSq];
        hi ^= Z_PIECE_HI[(capPiece << 6) | capSq];
        if (capPiece === WK) this.kingSq[0] = -1;
        else if (capPiece === BK) this.kingSq[1] = -1;
        else this.nonKingCount -= 1;

        if (capPiece === WR) {
          if (capSq === 63) castling &= ~CASTLE_WK;
          else if (capSq === 56) castling &= ~CASTLE_WQ;
        } else if (capPiece === BR) {
          if (capSq === 7) castling &= ~CASTLE_BK;
          else if (capSq === 0) castling &= ~CASTLE_BQ;
        }
      }
    }

    this.uCaptured[sp] = capPiece;
    this.uCapSq[sp] = capSq;

    // Place piece(s)
    if (isCastle) {
      var rookFrom, rookTo, rookPiece;
      if (to === 62) { rookFrom = 63; rookTo = 61; rookPiece = WR; }
      else if (to === 58) { rookFrom = 56; rookTo = 59; rookPiece = WR; }
      else if (to === 6) { rookFrom = 7; rookTo = 5; rookPiece = BR; }
      else { rookFrom = 0; rookTo = 3; rookPiece = BR; }

      board[rookFrom] = 0;
      board[rookTo] = rookPiece;
      board[to] = moved;
      lo ^= Z_PIECE_LO[(rookPiece << 6) | rookFrom] ^ Z_PIECE_LO[(rookPiece << 6) | rookTo] ^ Z_PIECE_LO[(moved << 6) | to];
      hi ^= Z_PIECE_HI[(rookPiece << 6) | rookFrom] ^ Z_PIECE_HI[(rookPiece << 6) | rookTo] ^ Z_PIECE_HI[(moved << 6) | to];
      this.kingSq[moved === WK ? 0 : 1] = to;
    } else if ((rules & RULE_KAMIKAZE) !== 0 && capPiece !== 0) {
      // Both pieces disappear!
      if (moved === WK) this.kingSq[0] = -1;
      else if (moved === BK) this.kingSq[1] = -1;
      else this.nonKingCount -= 1;
    } else {
      var placed = moved;
      if (promo !== 0) {
        placed = (moved > 6 ? 6 : 0) + promo;
      }
      board[to] = placed;
      lo ^= Z_PIECE_LO[(placed << 6) | to];
      hi ^= Z_PIECE_HI[(placed << 6) | to];
      if (placed === WK) this.kingSq[0] = to;
      else if (placed === BK) this.kingSq[1] = to;

      // Two-step pawn push creates en passant target
      if ((moved === WP || moved === BP) && !capPiece && (from & 7) === (to & 7)) {
        var dy = (to >>> 3) - (from >>> 3);
        if (dy === 2 || dy === -2) {
          this.epSq = (((from >>> 3) + (to >>> 3)) >> 1) << 3 | (to & 7);
          this.epPawnSq = to;
          this.epColor = moved === WP ? WHITE : BLACK;
        }
      }
    }

    this.castling = castling;
    var newEpIdx = this.epSq >= 0 ? this.epSq : 64;
    lo ^= Z_EP_LO[newEpIdx] ^ Z_CASTLE_LO[castling] ^ Z_TURN_LO;
    hi ^= Z_EP_HI[newEpIdx] ^ Z_CASTLE_HI[castling] ^ Z_TURN_HI;

    this.turn ^= 1;
    if (this.turn === WHITE) this.fullmoveNumber += 1;
    this.hashLo = lo >>> 0;
    this.hashHi = hi >>> 0;
    this.sp = sp + 1;
  };

  FastBoard.prototype.unmakeMove = function unmakeMove(move) {
    var sp = this.sp - 1;
    var board = this.board;
    var from = move & 63;
    var to = (move >>> 6) & 63;
    var moved = (move >>> 20) & 15;
    var isCastle = (move & FLAG_CASTLE) !== 0;
    var capPiece = this.uCaptured[sp];
    var capSq = this.uCapSq[sp];

    this.sp = sp;
    if (this.turn === WHITE) this.fullmoveNumber -= 1;
    this.turn ^= 1;

    this.castling = this.uCastling[sp];
    this.epSq = this.uEpSq[sp];
    this.epPawnSq = this.uEpPawnSq[sp];
    this.epColor = this.uEpColor[sp];
    this.hashLo = this.uHashLo[sp];
    this.hashHi = this.uHashHi[sp];
    this.nonKingCount = this.uNonKing[sp];
    this.kingSq[0] = this.uWKing[sp];
    this.kingSq[1] = this.uBKing[sp];

    if (isCastle) {
      var rookFrom, rookTo, rookPiece;
      if (to === 62) { rookFrom = 63; rookTo = 61; rookPiece = WR; }
      else if (to === 58) { rookFrom = 56; rookTo = 59; rookPiece = WR; }
      else if (to === 6) { rookFrom = 7; rookTo = 5; rookPiece = BR; }
      else { rookFrom = 0; rookTo = 3; rookPiece = BR; }

      board[to] = 0;
      board[rookTo] = 0;
      board[rookFrom] = rookPiece;
      board[from] = moved;
    } else {
      board[to] = 0;
      board[from] = moved;
      if (capPiece !== 0) {
        board[capSq] = capPiece;
      }
    }
  };

  // Generate all pseudo-legal moves (or captures+promotions only when capturesOnly=true)
  // into `out` Int32Array starting at `offset`. Returns new count (end index).
  FastBoard.prototype.generatePseudoMoves = function generatePseudoMoves(out, offset, capturesOnly) {
    var board = this.board;
    var turn = this.turn;
    var rules = this.rules;
    var friendlyFire = (rules & RULE_FRIENDLY_FIRE) !== 0;
    var kamikaze = (rules & RULE_KAMIKAZE) !== 0;
    var wrap = (rules & RULE_WRAP_AROUND) !== 0;
    var doublePawn = (rules & RULE_DOUBLE_PAWN) !== 0;
    var jumpPawn = (rules & RULE_JUMP_PAWN) !== 0;
    var epSq = this.epSq;
    var epColor = this.epColor;
    var epPawnSq = this.epPawnSq;
    var minPiece = turn === WHITE ? 1 : 7;
    var maxPiece = turn === WHITE ? 6 : 12;
    var promoRank = turn === WHITE ? 0 : 7;
    var homePawnRank = turn === WHITE ? 6 : 1;
    var baseDir = turn === WHITE ? -1 : 1;
    var n = offset;
    var sq, p, type, x, y, i, nx, ny, to, target, wrapped, flags;
    var seen = this._seen;
    var seenIdx = this._seenIdx;

    for (sq = 0; sq < 64; sq += 1) {
      p = board[sq];
      if (p < minPiece || p > maxPiece) continue;

      type = turn === WHITE ? p : p - 6;
      x = sq & 7;
      y = sq >>> 3;

      if (type === TYPE_P) {
        var dirCount = doublePawn ? 2 : 1;
        for (var d = 0; d < dirCount; d += 1) {
          var dir = d === 0 ? baseDir : -baseDir;
          ny = y + dir;
          if (ny < 0 || ny > 7) continue;

          // Forward / backward pushes
          to = (ny << 3) | x;
          if (board[to] === 0) {
            if (ny === promoRank) {
              out[n++] = packMove(sq, to, TYPE_Q, 0, p, 0);
              out[n++] = packMove(sq, to, TYPE_R, 0, p, 0);
              out[n++] = packMove(sq, to, TYPE_B, 0, p, 0);
              out[n++] = packMove(sq, to, TYPE_N, 0, p, 0);
            } else if (!capturesOnly) {
              out[n++] = packMove(sq, to, 0, 0, p, 0);
            }

            // Two-step push
            var canTwoStep = jumpPawn || (d === 0 && y === homePawnRank);
            if (canTwoStep) {
              var ny2 = y + (dir << 1);
              if (ny2 >= 0 && ny2 <= 7) {
                var to2 = (ny2 << 3) | x;
                if (board[to2] === 0) {
                  if (ny2 === promoRank) {
                    out[n++] = packMove(sq, to2, TYPE_Q, 0, p, 0);
                    out[n++] = packMove(sq, to2, TYPE_R, 0, p, 0);
                    out[n++] = packMove(sq, to2, TYPE_B, 0, p, 0);
                    out[n++] = packMove(sq, to2, TYPE_N, 0, p, 0);
                  } else if (!capturesOnly) {
                    out[n++] = packMove(sq, to2, 0, 0, p, 0);
                  }
                }
              }
            }
          }

          // Diagonal captures & en passant
          for (var lat = -1; lat <= 1; lat += 2) {
            nx = x + lat;
            wrapped = false;
            if (nx < 0 || nx > 7) {
              if (!wrap) continue;
              nx = (nx + 8) & 7;
              wrapped = true;
            }
            to = (ny << 3) | nx;
            target = board[to];

            if (target !== 0) {
              if (target === WK || target === BK) continue;
              var isFriendly = (target >= minPiece && target <= maxPiece);
              if (isFriendly && !friendlyFire) continue;
              flags = FLAG_CAPTURE | (isFriendly ? FLAG_FRIENDLY : 0) | (wrapped ? FLAG_WRAP : 0);
              if (!kamikaze && ny === promoRank) {
                out[n++] = packMove(sq, to, TYPE_Q, flags, p, target);
                out[n++] = packMove(sq, to, TYPE_R, flags, p, target);
                out[n++] = packMove(sq, to, TYPE_B, flags, p, target);
                out[n++] = packMove(sq, to, TYPE_N, flags, p, target);
              } else {
                out[n++] = packMove(sq, to, 0, flags, p, target);
              }
            } else if (to === epSq && epColor !== turn) {
              var epTarget = board[epPawnSq];
              flags = FLAG_CAPTURE | FLAG_EP | (wrapped ? FLAG_WRAP : 0);
              if (!kamikaze && ny === promoRank) {
                out[n++] = packMove(sq, to, TYPE_Q, flags, p, epTarget);
                out[n++] = packMove(sq, to, TYPE_R, flags, p, epTarget);
                out[n++] = packMove(sq, to, TYPE_B, flags, p, epTarget);
                out[n++] = packMove(sq, to, TYPE_N, flags, p, epTarget);
              } else {
                out[n++] = packMove(sq, to, 0, flags, p, epTarget);
              }
            }
          }
        }
      } else if (type === TYPE_N) {
        for (i = 0; i < 8; i += 1) {
          ny = y + KNIGHT_DY[i];
          if (ny < 0 || ny > 7) continue;
          nx = x + KNIGHT_DX[i];
          wrapped = false;
          if (nx < 0 || nx > 7) {
            if (!wrap) continue;
            nx = (nx + 8) & 7;
            wrapped = true;
          }
          to = (ny << 3) | nx;
          target = board[to];
          if (target === 0) {
            if (!capturesOnly) {
              out[n++] = packMove(sq, to, 0, wrapped ? FLAG_WRAP : 0, p, 0);
            }
          } else {
            if (target === WK || target === BK) continue;
            var nFriendly = (target >= minPiece && target <= maxPiece);
            if (nFriendly && !friendlyFire) continue;
            flags = FLAG_CAPTURE | (nFriendly ? FLAG_FRIENDLY : 0) | (wrapped ? FLAG_WRAP : 0);
            out[n++] = packMove(sq, to, 0, flags, p, target);
          }
        }
      } else if (type === TYPE_K) {
        for (i = 0; i < 8; i += 1) {
          ny = y + KING_DY[i];
          if (ny < 0 || ny > 7) continue;
          nx = x + KING_DX[i];
          wrapped = false;
          if (nx < 0 || nx > 7) {
            if (!wrap) continue;
            nx = (nx + 8) & 7;
            wrapped = true;
          }
          to = (ny << 3) | nx;
          target = board[to];
          if (target === 0) {
            if (!capturesOnly) {
              out[n++] = packMove(sq, to, 0, wrapped ? FLAG_WRAP : 0, p, 0);
            }
          } else if (!kamikaze) {
            if (target === WK || target === BK) continue;
            var kFriendly = (target >= minPiece && target <= maxPiece);
            if (kFriendly && !friendlyFire) continue;
            flags = FLAG_CAPTURE | (kFriendly ? FLAG_FRIENDLY : 0) | (wrapped ? FLAG_WRAP : 0);
            out[n++] = packMove(sq, to, 0, flags, p, target);
          }
        }

        // Castling (only when not capturesOnly)
        if (!capturesOnly) {
          var homeRank = turn === WHITE ? 7 : 0;
          var kingHome = (homeRank << 3) | 4;
          if (sq === kingHome) {
            var kRight = turn === WHITE ? (this.castling & CASTLE_WK) : (this.castling & CASTLE_BK);
            var qRight = turn === WHITE ? (this.castling & CASTLE_WQ) : (this.castling & CASTLE_BQ);
            var ownRook = turn === WHITE ? WR : BR;
            var enemy = turn ^ 1;
            var checked = -1;

            if (kRight && board[kingHome + 3] === ownRook &&
                board[kingHome + 1] === 0 && board[kingHome + 2] === 0) {
              checked = this.isSquareAttacked(kingHome, enemy) ? 1 : 0;
              if (checked === 0 &&
                  !this.isSquareAttacked(kingHome + 1, enemy) &&
                  !this.isSquareAttacked(kingHome + 2, enemy)) {
                out[n++] = packMove(kingHome, kingHome + 2, 0, FLAG_CASTLE, p, 0);
              }
            }
            if (qRight && board[kingHome - 4] === ownRook &&
                board[kingHome - 1] === 0 && board[kingHome - 2] === 0 && board[kingHome - 3] === 0) {
              if (checked === -1) checked = this.isSquareAttacked(kingHome, enemy) ? 1 : 0;
              if (checked === 0 &&
                  !this.isSquareAttacked(kingHome - 1, enemy) &&
                  !this.isSquareAttacked(kingHome - 2, enemy)) {
                out[n++] = packMove(kingHome, kingHome - 2, 0, FLAG_CASTLE, p, 0);
              }
            }
          }
        }
      } else {
        // Sliding pieces: Bishop, Rook, Queen
        var dxs, dys, numDirs;
        if (type === TYPE_B) { dxs = BISHOP_DX; dys = BISHOP_DY; numDirs = 4; }
        else if (type === TYPE_R) { dxs = ROOK_DX; dys = ROOK_DY; numDirs = 4; }
        else { dxs = QUEEN_DX; dys = QUEEN_DY; numDirs = 8; }

        var stamp = 0;
        if (wrap) {
          this._stamp += 1;
          stamp = this._stamp;
        }

        for (i = 0; i < numDirs; i += 1) {
          var sdx = dxs[i];
          var sdy = dys[i];
          var cx = x;
          var cy = y;
          wrapped = false;

          for (var step = 0; step < 7; step += 1) {
            nx = cx + sdx;
            if (nx < 0 || nx > 7) {
              if (!wrap) break;
              nx = (nx + 8) & 7;
              wrapped = true;
            }
            ny = cy + sdy;
            if (ny < 0 || ny > 7) break;

            cx = nx;
            cy = ny;
            to = (cy << 3) | cx;
            if (to === sq) break;

            target = board[to];
            if (target === 0) {
              if (!capturesOnly) {
                if (wrap) {
                  if (seen[to] === stamp) {
                    if (!wrapped && (out[seenIdx[to]] & FLAG_WRAP) !== 0) {
                      out[seenIdx[to]] = packMove(sq, to, 0, 0, p, 0);
                    }
                  } else {
                    seen[to] = stamp;
                    seenIdx[to] = n;
                    out[n++] = packMove(sq, to, 0, wrapped ? FLAG_WRAP : 0, p, 0);
                  }
                } else {
                  out[n++] = packMove(sq, to, 0, 0, p, 0);
                }
              }
              continue;
            }

            // Occupied square: capture if allowed, then stop ray
            if (target !== WK && target !== BK) {
              var sFriendly = (target >= minPiece && target <= maxPiece);
              if (!sFriendly || friendlyFire) {
                flags = FLAG_CAPTURE | (sFriendly ? FLAG_FRIENDLY : 0) | (wrapped ? FLAG_WRAP : 0);
                if (wrap) {
                  if (seen[to] === stamp) {
                    if (!wrapped && (out[seenIdx[to]] & FLAG_WRAP) !== 0) {
                      out[seenIdx[to]] = packMove(sq, to, 0, flags & ~FLAG_WRAP, p, target);
                    }
                  } else {
                    seen[to] = stamp;
                    seenIdx[to] = n;
                    out[n++] = packMove(sq, to, 0, flags, p, target);
                  }
                } else {
                  out[n++] = packMove(sq, to, 0, flags, p, target);
                }
              }
            }
            break;
          }
        }
      }
    }

    return n;
  };

  // Generate strictly legal moves into `out` starting at `offset`. Returns end index.
  FastBoard.prototype.generateLegalMoves = function generateLegalMoves(out, offset, capturesOnly) {
    var end = this.generatePseudoMoves(out, offset, capturesOnly);
    var write = offset;
    var us = this.turn;
    var i, move;

    for (i = offset; i < end; i += 1) {
      move = out[i];
      this.makeMove(move);
      if (!this.isInCheck(us)) {
        out[write++] = move;
      }
      this.unmakeMove(move);
    }

    return write;
  };

  // Check if an en passant capture is actually legal in the current position.
  FastBoard.prototype.hasLegalEnPassant = function hasLegalEnPassant() {
    if (this.epSq < 0) return false;
    var board = this.board;
    var turn = this.turn;
    var ownPawn = turn === WHITE ? WP : BP;
    var doublePawn = (this.rules & RULE_DOUBLE_PAWN) !== 0;
    var wrap = (this.rules & RULE_WRAP_AROUND) !== 0;
    var epX = this.epSq & 7;
    var epY = this.epSq >>> 3;
    var baseDir = turn === WHITE ? -1 : 1;
    var dirCount = doublePawn ? 2 : 1;
    var epTarget = board[this.epPawnSq];

    for (var d = 0; d < dirCount; d += 1) {
      var dir = d === 0 ? baseDir : -baseDir;
      var fromY = epY - dir;
      if (fromY < 0 || fromY > 7) continue;
      for (var lat = -1; lat <= 1; lat += 2) {
        var fromX = epX - lat;
        var wrapped = false;
        if (fromX < 0 || fromX > 7) {
          if (!wrap) continue;
          fromX = (fromX + 8) & 7;
          wrapped = true;
        }
        var fromSq = (fromY << 3) | fromX;
        if (board[fromSq] === ownPawn && this.epColor !== turn) {
          var move = packMove(fromSq, this.epSq, 0, FLAG_CAPTURE | FLAG_EP | (wrapped ? FLAG_WRAP : 0), ownPawn, epTarget);
          this.makeMove(move);
          var legal = !this.isInCheck(turn);
          this.unmakeMove(move);
          if (legal) return true;
        }
      }
    }
    return false;
  };

  // Repetition-safe 64-bit hash key string (omits EP square unless EP is legal)
  FastBoard.prototype.repetitionHash = function repetitionHash() {
    var lo = this.hashLo;
    var hi = this.hashHi;
    if (this.epSq >= 0 && !this.hasLegalEnPassant()) {
      lo = (lo ^ Z_EP_LO[this.epSq] ^ Z_EP_LO[64]) >>> 0;
      hi = (hi ^ Z_EP_HI[this.epSq] ^ Z_EP_HI[64]) >>> 0;
    }
    return lo * 4294967296 + hi;
  };

  // Convert packed move to {from: {x, y}, to: {x, y}, promotion: string|null}
  function unpackMove(move) {
    var from = move & 63;
    var to = (move >>> 6) & 63;
    var promo = (move >>> 12) & 7;
    return {
      from: { x: from & 7, y: from >>> 3 },
      to: { x: to & 7, y: to >>> 3 },
      promotion: promo ? TYPE_TO_CHAR[promo] : null
    };
  }

  function moveToUci(move) {
    var from = move & 63;
    var to = (move >>> 6) & 63;
    var promo = (move >>> 12) & 7;
    var uci = engine.coordToAlgebraic(from & 7, from >>> 3) +
      engine.coordToAlgebraic(to & 7, to >>> 3);
    return promo ? uci + TYPE_TO_CHAR[promo] : uci;
  }

  // Extract active 842-dim canonical feature indices directly from FastBoard
  // (matches ChessPlusFeatures.encodeActiveStateIndices(state, {encoding: "canonical"}))
  function encodeActiveCanonicalIndices(fb, out) {
    var board = fb.board;
    var turn = fb.turn;
    var rules = fb.rules;
    var cr = fb.castling;
    var n = 0;
    var sq, p, plane, idx, i;

    for (sq = 0; sq < 64; sq += 1) {
      p = board[sq];
      if (p === 0) continue;
      if (turn === WHITE) {
        plane = p - 1; // WP=1..WK=6 -> 0..5, BP=7..BK=12 -> 6..11
        idx = sq;
      } else {
        plane = p > 6 ? p - 7 : p + 5; // BP=7..BK=12 -> 0..5, WP=1..WK=6 -> 6..11
        idx = 63 - sq;
      }
      out[n++] = (plane << 6) | idx;
    }

    // Insertion sort on small active piece list (typically 10..32 elements)
    // to preserve exact floating-point addition order with encodeActiveStateIndices.
    for (i = 1; i < n; i += 1) {
      var val = out[i];
      var j = i - 1;
      while (j >= 0 && out[j] > val) {
        out[j + 1] = out[j];
        j -= 1;
      }
      out[j + 1] = val;
    }

    // Canonical side-to-move flag (always 1 at index 768)
    out[n++] = 768;

    // Castling rights (indices 769..772)
    if (turn === WHITE) {
      if (cr & CASTLE_WK) out[n++] = 769;
      if (cr & CASTLE_WQ) out[n++] = 770;
      if (cr & CASTLE_BK) out[n++] = 771;
      if (cr & CASTLE_BQ) out[n++] = 772;
    } else {
      if (cr & CASTLE_BK) out[n++] = 769;
      if (cr & CASTLE_BQ) out[n++] = 770;
      if (cr & CASTLE_WK) out[n++] = 771;
      if (cr & CASTLE_WQ) out[n++] = 772;
    }

    // En passant plane (indices 773..836)
    if (fb.epSq >= 0) {
      out[n++] = 773 + (turn === WHITE ? fb.epSq : 63 - fb.epSq);
    }

    // Rule flags (indices 837..841)
    if (rules & RULE_FRIENDLY_FIRE) out[n++] = 837;
    if (rules & RULE_KAMIKAZE) out[n++] = 838;
    if (rules & RULE_WRAP_AROUND) out[n++] = 839;
    if (rules & RULE_DOUBLE_PAWN) out[n++] = 840;
    if (rules & RULE_JUMP_PAWN) out[n++] = 841;

    return n;
  }

  return {
    EMPTY: EMPTY,
    WP: WP, WN: WN, WB: WB, WR: WR, WQ: WQ, WK: WK,
    BP: BP, BN: BN, BB: BB, BR: BR, BQ: BQ, BK: BK,
    TYPE_P: TYPE_P, TYPE_N: TYPE_N, TYPE_B: TYPE_B, TYPE_R: TYPE_R, TYPE_Q: TYPE_Q, TYPE_K: TYPE_K,
    WHITE: WHITE, BLACK: BLACK,
    RULE_FRIENDLY_FIRE: RULE_FRIENDLY_FIRE,
    RULE_KAMIKAZE: RULE_KAMIKAZE,
    RULE_WRAP_AROUND: RULE_WRAP_AROUND,
    RULE_DOUBLE_PAWN: RULE_DOUBLE_PAWN,
    RULE_JUMP_PAWN: RULE_JUMP_PAWN,
    CASTLE_WK: CASTLE_WK, CASTLE_WQ: CASTLE_WQ, CASTLE_BK: CASTLE_BK, CASTLE_BQ: CASTLE_BQ,
    FLAG_CAPTURE: FLAG_CAPTURE,
    FLAG_EP: FLAG_EP,
    FLAG_CASTLE: FLAG_CASTLE,
    FLAG_FRIENDLY: FLAG_FRIENDLY,
    FLAG_WRAP: FLAG_WRAP,
    FastBoard: FastBoard,
    packMove: packMove,
    moveFrom: moveFrom,
    moveTo: moveTo,
    movePromo: movePromo,
    moveIsCapture: moveIsCapture,
    moveIsEp: moveIsEp,
    moveIsCastle: moveIsCastle,
    moveIsFriendly: moveIsFriendly,
    moveIsWrap: moveIsWrap,
    movePiece: movePiece,
    moveCaptured: moveCaptured,
    rulesToMask: rulesToMask,
    pieceType: pieceType,
    pieceColor: pieceColor,
    unpackMove: unpackMove,
    moveToUci: moveToUci,
    encodeActiveCanonicalIndices: encodeActiveCanonicalIndices
  };
}));
