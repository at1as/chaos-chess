(function () {
  "use strict";
  const chess = window.ChessPlus;
  const links = window.Challenges;
  const $ = id => document.getElementById(id);
  const names = {
    friendlyFire: ["Friendly fire", "You can take your own pieces (except the king)."],
    wrapAround: ["Wrap around", "Move off the left side of the board and you’ll come back on the right. Checks don’t wrap."],
    kamikaze: ["Kamikaze", "Take a piece and you lose yours as well. Kings can’t capture."],
    doubleDirectionPawns: ["Two-way pawns", "Pawns can move and capture backwards. They still have to cross the board to get promoted."],
    jumpPawns: ["Jump pawns", "Pawns can move two squares at a time, even after their first move. Both squares have to be clear."]
  };
  const engineName = {
    "variant-ml-hybrid": "ML Hybrid", "variant-search-prototype": "Variant Search",
    "classic-stockfish": "Stockfish", "prototype-heuristic": "Heuristic"
  };
  const color = side => side === "w" ? "White" : "Black";
  const square = coord => chess.coordToAlgebraic(coord.x,coord.y);
  const rulesKey = "chaos-chess.variant-settings";
  let puzzles, comboPuzzles, puzzle, match, mode, pending, shared;
  let puzzleReplyTimer;
  const params = new URLSearchParams(location.search);
  // Save positions in the address bar without reporting each move as navigation.
  // Capture the browser method before the deferred Google tag wraps it.
  const replaceGameURL = history.replaceState.bind(history);
  const main = document.querySelector("main");
  const defaults = () => read(rulesKey) || {friendlyFire:true};
  const summaries = {
    friendlyFire: "Take your own pieces, except the king.",
    kamikaze: "Both pieces disappear in a capture.",
    wrapAround: "The left and right edges meet.",
    doubleDirectionPawns: "Move and capture backwards, too.",
    jumpPawns: "Move two squares if the path is clear."
  };
  let previewTimer, exampleRule;
  let savedSetup;

  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing */ }
  }

  function url(key, value) {
    const result = new URL(location.href);
    result.search = result.hash = "";
    if (key) result.searchParams.set(key, value);
    return result.href;
  }

  function setLocation(key, value) {
    const next = url(key, value);
    if (next !== location.href && location.protocol !== "file:") replaceGameURL(null, "", next);
  }

  function ruleText(key) {
    const p = document.createElement("p");
    const strong = document.createElement("strong");
    strong.textContent = names[key][0];
    p.append(strong, " " + names[key][1]);
    return p;
  }

  function showRules(rules) {
    const active = links.keys.filter(k => rules[k]);
    $("rules").replaceChildren();
    if (!active.length) $("rules").textContent = "Ordinary chess. The pawns only go forwards.";
    if (active.length === 1) $("rules").append(ruleText(active[0]));
    if (active.length > 1) {
      for (const key of active) {
        const tag = document.createElement("button");
        tag.textContent = names[key][0];
        tag.onclick = () => $("how").showModal();
        $("rules").append(tag);
      }
    }
  }

  function status(title, description, style = "") {
    $("status-text").textContent = title;
    $("status-text").className = style;
    $("detail").textContent = description;
  }

  function render() {
    const setup = mode === "setup";
    const daily = mode === "daily";
    const replay = mode === "replay";
    clearTimeout(previewTimer);
    const changed = main.dataset.mode !== mode;
    main.dataset.mode = mode;
    $("picker").hidden = daily || replay;
    $("new-game").hidden = $("opening").hidden = !setup;
    $("intro").hidden = document.querySelector(".controls").hidden = setup;
    $("daily").setAttribute("aria-pressed", daily);
    $("play").setAttribute("aria-pressed", !daily);
    $("play").textContent = daily && savedSetup ? "Game setup" :
      daily && match ? (match.moves ? "Resume replay" : "Resume game") : "Play a game";
    $("calendar").hidden = $("puzzle-actions").hidden = !daily;
    $("ladder").hidden = !daily || !comboPuzzles;
    $("match").hidden = $("game-options").hidden = daily;
    $("game-actions").hidden = daily || replay;
    $("replay-actions").hidden = !replay;
    $("secondary").hidden = !daily;
    if (setup) updateDraft();
    else if (daily) renderPuzzle();
    else renderGame();
    $("captured").hidden = setup || daily;
    if (changed && main.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
  }

  function puzzleKeyFor(day, tier) {
    return "chaos-chess.puzzle." + day + (tier === 1 ? ".combo" : tier === 2 ? ".m2" : "");
  }

  function findMateIn1Move(game) {
    for (const m of game.analysis.legalMoves) {
      const next = chess.applyMove(game.state, m, m.promotion);
      const a = chess.analyzeState(next);
      if (a.status === "checkmate") return chess.moveToUci(m, m.promotion);
    }
    return null;
  }

  function openPuzzle(day, fromLink = false, tier = 0) {
    clearTimeout(puzzleReplyTimer);
    const useTier = comboPuzzles ? tier : 0;
    const next = useTier === 0
      ? {...links.daily(puzzles, day), tier: 0, matesIn: 1}
      : links.comboDaily(comboPuzzles, day, useTier);
    const key = puzzleKeyFor(day, useTier);
    const stats = read(key) || {attempts:0, hint:false, revealed:false, solved:false};
    puzzle = {...next, stats, key};
    if (!fromLink && useTier === 0 && (stats.solved || stats.revealed)) links.playMove(puzzle.game, puzzle.answer);
    mode = "daily";
    setLocation("puzzle", day === links.today() ? "today" : day);
    render();
  }

  function attempt(move, reveal = false) {
    clearTimeout(puzzleReplyTimer);
    const {game, answer, stats, key, matesIn} = puzzle;

    // Mate-in-2 flow
    if (matesIn === 2) {
      if (reveal) {
        while (game.history.length) game.undo();
        links.playMove(game, answer);
        const reply = game.analysis.legalMoves[0];
        if (reply) links.playMove(game, chess.moveToUci(reply, reply.promotion));
        const finish = findMateIn1Move(game);
        if (finish) links.playMove(game, finish);
        if (!stats.solved && !stats.revealed) {
          stats.revealed = true;
          save(key, stats);
        }
        puzzle.shown = true;
        puzzle.waitingReply = false;
        puzzle.wrongFirst = false;
        render();
        return;
      }

      if (game.history.length === 0) {
        const uci = chess.moveToUci(move, move.promotion);
        const result = links.playMove(game, uci);
        window.ChaosSound?.playMove(result.move, game.state.rules, result.analysis);
        if (uci === answer && result.analysis.status === "active") {
          puzzle.waitingReply = true;
          puzzle.wrongFirst = false;
          render();
          puzzleReplyTimer = setTimeout(() => {
            if (!puzzle || puzzle.game !== game) return;
            const reply = game.analysis.legalMoves[0];
            if (reply) {
              const r = links.playMove(game, chess.moveToUci(reply, reply.promotion));
              window.ChaosSound?.playMove(r.move, game.state.rules, r.analysis);
            }
            puzzle.waitingReply = false;
            render();
          }, 320);
          return;
        }
        // Wrong first move
        if (!stats.solved && !stats.revealed) {
          stats.attempts++;
          save(key, stats);
        }
        puzzle.wrongFirst = true;
        render();
        return;
      }

      // Move 2 (White delivering checkmate)
      const uci2 = chess.moveToUci(move, move.promotion);
      const res2 = links.playMove(game, uci2);
      window.ChaosSound?.playMove(res2.move, game.state.rules, res2.analysis);
      if (!stats.solved && !stats.revealed) {
        stats.attempts++;
        stats.solved = res2.analysis.status === "checkmate";
        save(key, stats);
      }
      render();
      return;
    }

    // Standard Mate-in-1 flow (Tier 0 & Tier 1)
    if (game.history.length) game.undo();
    const uci = reveal ? answer : chess.moveToUci(move);
    const result = links.playMove(game, uci);
    window.ChaosSound?.playMove(result.move, game.state.rules, result.analysis);
    if (!stats.solved && !stats.revealed) {
      if (reveal) stats.revealed = true;
      else {
        stats.attempts++;
        stats.solved = result.analysis.status === "checkmate";
      }
      save(key, stats);
    }
    puzzle.shown = reveal;
    render();
  }

  function explanation(move) {
    const piece = chess.PIECE_NAMES[move.piece.type].toLowerCase();
    const dest = square(move.to);
    switch (puzzle.rule) {
      case "friendlyFire": return "Your " + piece + " takes your own " + chess.PIECE_NAMES[move.capture.piece.type].toLowerCase() + " on " + dest + ". Black has no way out.";
      case "wrapAround": return "The " + piece + " crosses the edge to reach " + dest + ". The check itself stays on the board.";
      case "kamikaze": return "The " + piece + " and the piece on " + dest + " both disappear, opening a line to the king.";
      case "doubleDirectionPawns": return "The pawn backs up to " + dest + " and puts the king in check.";
      case "jumpPawns": return "The pawn moves two squares to " + dest + " in a single turn.";
      default: return "Black has no escape under this rule combination.";
    }
  }

  function renderPuzzle() {
    const {game, day, stats, answer, tier, matesIn} = puzzle;
    const played = game.uciHistory.length > 0;
    const won = game.analysis.status === "checkmate";
    const date = new Date(day).toLocaleDateString("en-US", {month:"short",day:"numeric",timeZone:"UTC"});
    const prefix = document.createElement("span");
    prefix.className = "today";
    prefix.textContent = day === links.today() ? "Today · " : "";
    const year = document.createElement("span");
    if (day.slice(0,4) === links.today().slice(0,4)) year.className = "year";
    year.textContent = ", " + day.slice(0,4);
    $("date").replaceChildren(prefix, date, year);
    $("headline").textContent = matesIn === 2 ? "Mate in two" : "Mate in one";
    showRules(game.state.rules);

    for (const btn of $("ladder").children) {
      const t = Number(btn.dataset.tier);
      btn.setAttribute("aria-selected", t === tier);
      const s = read(puzzleKeyFor(day, t));
      btn.classList.toggle("solved", Boolean(s && s.solved));
    }

    const activeHintUci = matesIn === 2 && game.history.length === 2 ? (findMateIn1Move(game) || answer) : answer;
    const locked = Boolean(puzzle.waitingReply) || won || (matesIn === 1 && played) ||
      (matesIn === 2 && (puzzle.wrongFirst || game.history.length >= 3));

    if (won) {
      const lastUci = game.uciHistory.at(-1);
      const prevState = game.history.at(-1).state;
      const move = chess.getAllLegalMoves(prevState).find(m => chess.moveToUci(m, m.promotion) === lastUci);
      const title = stats.revealed || puzzle.shown ? "Solution" : "Checkmate";
      status(title + " · " + lastUci.slice(0,2) + (move?.capture ? " × " : " → ") + lastUci.slice(2), move ? explanation(move) : "Checkmate.", "success");
    } else if (puzzle.waitingReply) {
      status("Good move!", "Black is forced to reply…", "b");
    } else if (matesIn === 2 && game.history.length === 2 && !locked) {
      if (puzzle.hint) {
        status("Finish the mate", "Try the " + chess.PIECE_NAMES[game.getPieceAt(...coordPair(activeHintUci)).type].toLowerCase() + " on " + activeHintUci.slice(0,2) + ".", "w");
      } else {
        status("White to move · Move 2", "Now deliver checkmate in one!", "w");
      }
    } else if (played) {
      const reply = game.analysis.legalMoves[0];
      if (!reply) status("Stalemate", "Black can’t move, but the king isn’t in check.");
      else if (matesIn === 2 && puzzle.wrongFirst) status("Not forcing", "That doesn’t force mate in two. Try a different first move.");
      else status("Black can still move", "For instance, " + square(reply.from) + " to " + square(reply.to) + ".");
    } else if (puzzle.hint) {
      status("White to move", "Try the " + chess.PIECE_NAMES[game.getPieceAt(...coordPair(activeHintUci)).type].toLowerCase() + " on " + activeHintUci.slice(0,2) + ".", "w");
    } else status("White to move", matesIn === 2 ? "Find the forcing move that mates in two." : "Which move puts Black in checkmate?", "w");

    const hasNextTier = comboPuzzles && tier < 2;
    $("hint").querySelector("span").textContent = won ? (hasNextTier ? "Next tier" : "Next puzzle") : locked ? "Try again" : puzzle.hint ? "Hide hint" : "Hint";
    $("hint").querySelector("svg").toggleAttribute("hidden", locked);
    $("solution").textContent = won ? "Reset" : "Show solution";
    $("share-puzzle").setAttribute("aria-label", stats.solved ? "Share result" : "Share puzzle");
    $("action").disabled = false;
    $("action").querySelector("span").textContent = tier === 0 ? "Play with this rule" : "Play with these rules";
    $("secondary").textContent = day === links.today() ? "Choose your own rules" : "Back to today’s puzzle";
    ChessBoard.update({game, locked, highlight:puzzle.hint && !locked ? activeHintUci.slice(0,2) : "", onMove:attempt});
  }

  function coordPair(uci) {
    const {x,y} = chess.algebraicToCoord(uci.slice(0,2));
    return [x,y];
  }

  $("hint").onclick = () => {
    clearTimeout(puzzleReplyTimer);
    if (puzzle.game.analysis.status === "checkmate") {
      if (comboPuzzles && puzzle.tier < 2) return openPuzzle(puzzle.day, false, puzzle.tier + 1);
      return changeDay(1);
    }
    const needReset = puzzle.matesIn === 1 ? puzzle.game.history.length > 0 : (puzzle.wrongFirst || puzzle.game.history.length >= 3);
    if (needReset) {
      while (puzzle.game.history.length) puzzle.game.undo();
      puzzle.hint = false;
      puzzle.wrongFirst = false;
      puzzle.waitingReply = false;
    } else {
      puzzle.hint = !puzzle.hint;
      if (!puzzle.stats.solved && !puzzle.stats.revealed) {
        puzzle.stats.hint = true;
        save(puzzle.key, puzzle.stats);
      }
    }
    render();
  };
  $("solution").onclick = () => {
    clearTimeout(puzzleReplyTimer);
    if (puzzle.game.analysis.status !== "checkmate") return attempt(null, true);
    while (puzzle.game.history.length) puzzle.game.undo();
    puzzle.hint = false;
    puzzle.wrongFirst = false;
    puzzle.waitingReply = false;
    render();
  };
  for (const btn of $("ladder").children) {
    btn.onclick = () => openPuzzle(puzzle.day, false, Number(btn.dataset.tier));
  }
  function changeDay(delta) { openPuzzle(links.shiftDate(puzzle.day,delta), false, 0); }
  $("previous").onclick = () => changeDay(-1);
  $("next").onclick = () => changeDay(1);
  $("daily").onclick = () => loadPuzzle(links.today());

  function defaultEngine(rules) {
    return chess.isClassicRules(rules) ? "classic-stockfish" : "variant-ml-hybrid";
  }

  function start(game, settings = {}, replay = false) {
    Opponent.stop();
    savedSetup = null;
    const {rules} = game.state;
    const side = settings.side || game.state.turn;
    const engine = settings.engine || "auto";
    match = {
      game, side, flipped:side === "b", engine, time:settings.time || 600,
      computer:settings.opponent !== "human",
      backend:engine === "auto" ? defaultEngine(rules) : engine,
      moves: replay ? game.getUciMoves() : null
    };
    if (replay) {
      match.game = new chess.ChessGame(rules);
      match.side = "w";
      match.flipped = false;
    }
    enterGame();
  }

  function enterGame() {
    mode = match.moves ? "replay" : "play";
    const encoded = match.moves ? [links.maskFor(match.game.state.rules), ...match.moves].join(".") : links.encodeGame(match.game);
    setLocation(mode, encoded);
    render();
    computerTurn();
  }

  function drawState(game) {
    if (game.analysis.status !== "active") return null;
    if (window.ChessPlusComputer?.bareKings(game.state)) {
      return {title: "Draw", detail: "Only the two kings remain."};
    }
    if (window.ChessPlusComputer?.repetitionKey && game.history.length >= 4) {
      const currentKey = ChessPlusComputer.repetitionKey(game.state, game.analysis);
      let count = 1;
      for (const entry of game.history) {
        if (ChessPlusComputer.repetitionKey(entry.state) === currentKey) {
          count++;
          if (count >= 3) {
            return {title: "Draw", detail: "Threefold repetition."};
          }
        }
      }
    }
    return null;
  }

  function computerToMove() {
    return match.computer && !match.moves && match.game.analysis.status === "active" && !drawState(match.game) && match.game.state.turn !== match.side;
  }

  async function computerTurn() {
    if (!computerToMove() || match.busy || match.failure) return;
    match.busy = true;
    render();
    try {
      const result = await Opponent.request(match.game, match.backend, match.time);
      if (!result) return;
      match.busy = false;
      if (result.fallback) {
        match.backend = "variant-search-prototype";
        match.fallback = true;
      }
      const {from,to,promotion} = result.move;
      const moveRes = match.game.move(from.x,from.y,to.x,to.y,promotion);
      if (!moveRes.ok) throw new Error("Illegal reply");
      match.telemetry = {
        depth: result.depth,
        nodes: result.nodes,
        nps: result.nps,
        score: result.score,
        pv: result.pv || [],
        modelType: result.modelType,
        turn: moveRes.move.piece.color
      };
      window.ChaosSound?.playMove(moveRes.move, match.game.state.rules, moveRes.analysis);
    } catch {
      match.busy = false;
      match.failure = true;
    }
    if (mode === "play") render();
  }

  function humanMove(move, promotion) {
    if (move.promotion && !promotion) {
      pending = move;
      for (const button of $("promotion-options").children) {
        button.replaceChildren(ChessBoard.pieceIcon(button.dataset.piece,move.piece.color),chess.PIECE_NAMES[button.dataset.piece]);
      }
      $("promotion-panel").showModal();
      return;
    }
    const result = match.game.move(move.from.x,move.from.y,move.to.x,move.to.y,promotion);
    if (!result.ok) return;
    window.ChaosSound?.playMove(result.move, match.game.state.rules, result.analysis);
    render();
    computerTurn();
  }

  function renderGame() {
    const {game, backend, moves, flipped, failure, computer, side} = match;
    const {turn, rules} = game.state;
    const {status:state, winner, inCheck} = game.analysis;
    const count = game.history.length;
    const last = game.moveHistory.at(-1);
    const draw = drawState(game);
    const finished = state !== "active" || Boolean(draw);
    if (!moves && !computerToMove() && count <= 512) {
      setLocation("play", links.encodeGame(game));
    }
    $("match").textContent = moves ? "Game replay" : computer ? engineName[backend] + " · You play " + color(side) : "Two players · Same board";
    $("headline").textContent = moves ? "Move " + count + " of " + moves.length : chess.isClassicRules(rules) ? "Classic chess" : "Your game";
    showRules(rules);
    $("recovery").hidden = !failure;
    $("undo-button").disabled = count === 0 || (computer && side === "b" && count === 1);
    if (failure) status("The computer couldn’t move", "Try again or finish the game with a friend.");
    else if (draw) status(draw.title, draw.detail, "success");
    else if (finished) status(winner ? color(winner) + " wins" : "Stalemate", winner ? "Checkmate. " + last : "No legal moves left.", "success");
    else {
      const title = match.busy ? color(turn) + " is thinking…" : color(turn) + " to move" + (inCheck ? " · Check" : "");
      status(title, match.fallback ? "Model unavailable. Using Variant Search." : last ? "Last move · " + last : "Pick a piece, then a square.",turn);
    }
    $("move-log").replaceChildren();
    for (const text of game.moveHistory) {
      const item = document.createElement("li");
      item.textContent = text;
      $("move-log").append(item);
    }
    $("move-log").parentElement.hidden = !count;
    $("move-log").scrollTop = $("move-log").scrollHeight;
    $("action").querySelector("span").textContent = moves ? "Play from here" : "New game";
    $("action").disabled = !!moves && finished;
    if (!moves) {
      checkRules(rules);
      $("variant-note").textContent = "Change a rule to set up a new game.";
    }
    if (moves) {
      $("timeline").max = moves.length;
      $("timeline").value = count;
      $("back").disabled = !count;
      $("forward").disabled = count === moves.length;
    }
    ChessBoard.update({game, flipped, locked:!!moves || finished || computerToMove(), onMove:humanMove});
    renderCaptured(game);
    renderAiMind(game, finished);
  }

  function formatEval(score, sideToMove) {
    if (!Number.isFinite(score)) return "—";
    const whiteScore = sideToMove === "w" ? score : -score;
    if (Math.abs(whiteScore) >= 900000) {
      const plies = Math.max(1, 1000000 - Math.abs(whiteScore));
      const moves = Math.ceil(plies / 2);
      return (whiteScore > 0 ? "+M" : "-M") + moves;
    }
    const pawns = whiteScore / 100;
    return (pawns > 0 ? "+" : "") + pawns.toFixed(1);
  }

  function renderCaptured(game) {
    const startCounts = {w: {q: 1, r: 2, b: 2, n: 2, p: 8}, b: {q: 1, r: 2, b: 2, n: 2, p: 8}};
    const values = {q: 9, r: 5, b: 3, n: 3, p: 1};
    const glyphs = {
      w: {q: "♕", r: "♖", b: "♗", n: "♘", p: "♙"},
      b: {q: "♛", r: "♜", b: "♝", n: "♞", p: "♟"}
    };
    const cur = {w: {q: 0, r: 0, b: 0, n: 0, p: 0}, b: {q: 0, r: 0, b: 0, n: 0, p: 0}};
    let wMat = 0, bMat = 0;
    for (const p of game.state.board) {
      if (!p || p.type === "k") continue;
      cur[p.color][p.type]++;
      if (p.color === "w") wMat += values[p.type];
      else bMat += values[p.type];
    }
    const makeGroup = (lostColor, diff) => {
      const div = document.createElement("div");
      div.className = "cap-group";
      for (const t of ["q", "r", "b", "n", "p"]) {
        const lost = Math.max(0, startCounts[lostColor][t] - cur[lostColor][t]);
        for (let i = 0; i < lost; i++) {
          const span = document.createElement("span");
          span.className = "cap-piece " + lostColor;
          span.textContent = glyphs[lostColor][t];
          div.append(span);
        }
      }
      if (diff > 0) {
        const badge = document.createElement("span");
        badge.className = "cap-diff";
        badge.textContent = "+" + diff;
        div.append(badge);
      }
      return div;
    };
    const container = $("captured");
    const wDiff = wMat - bMat;
    // Left: Black pieces off the board (White's advantage); Right: White pieces off the board (Black's advantage)
    container.replaceChildren(makeGroup("b", wDiff), makeGroup("w", -wDiff));
    container.hidden = mode !== "play" && mode !== "replay";
  }

  function renderAiMind(game, finished) {
    const panel = $("ai-mind");
    const show = mode === "play" && match.backend !== "classic-stockfish";
    panel.hidden = !show;
    if (!show) return;

    const t = match.telemetry;
    if (t && Number.isFinite(t.score)) {
      const whiteScore = t.turn === "w" ? t.score : -t.score;
      const pct = Math.max(4, Math.min(96, 50 + Math.tanh(whiteScore / 500) * 46));
      $("eval-fill").style.width = pct.toFixed(1) + "%";
      $("eval-score").textContent = formatEval(t.score, t.turn);
      const npsText = t.nps ? (t.nps >= 1000000 ? (t.nps / 1000000).toFixed(2) + "M" : Math.round(t.nps / 1000) + "k") + " nps" : "";
      const modelTag = (t.modelType === "film-res-v1" || t.modelType === "film-residual-1l-v1") ? "FiLM NN" : t.modelType ? "MLP NN" : "Search";
      const pvText = t.pv && t.pv.length ? " · PV: " + t.pv.slice(0, 4).join(" ") : "";
      $("ai-telemetry").textContent = "Depth " + t.depth + (npsText ? " · " + npsText : "") + " · " + modelTag + pvText;
    } else {
      $("eval-fill").style.width = "50%";
      $("eval-score").textContent = "0.0";
      $("ai-telemetry").textContent = "Make a move or click a rule below to test a live counterfactual.";
    }

    const cfButtons = $("cf-buttons");
    cfButtons.replaceChildren();
    $("cf-section").hidden = finished;
    if (finished) return;

    for (const key of links.keys) {
      const active = Boolean(game.state.rules[key]);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = (active ? "Without " : "With ") + names[key][0];
      btn.onclick = async () => {
        if (btn.getAttribute("aria-pressed") === "true") {
          btn.setAttribute("aria-pressed", "false");
          $("cf-result").textContent = "";
          ChessBoard.setArrows([]);
          return;
        }
        for (const other of cfButtons.children) other.setAttribute("aria-pressed", other === btn);
        $("cf-result").textContent = "Running counterfactual search…";
        ChessBoard.setArrows([]);
        try {
          const altRules = {...game.state.rules, [key]: !active};
          const res = await Opponent.counterfactual(game.state, altRules, match.backend, 220);
          if (!res.current || !res.alt) {
            $("cf-result").textContent = "No legal moves to compare.";
            return;
          }
          const arrows = [{from: res.current.uci.slice(0, 2), to: res.current.uci.slice(2, 4), kind: "current"}];
          if (res.alt.uci !== res.current.uci) {
            arrows.push({from: res.alt.uci.slice(0, 2), to: res.alt.uci.slice(2, 4), kind: "alt"});
          }
          ChessBoard.setArrows(arrows);

          const turn = game.state.turn;
          const curStr = res.current.uci + " (" + formatEval(res.current.score, turn) + ", d" + res.current.depth + ")";
          const altStr = res.alt.uci + " (" + formatEval(res.alt.score, turn) + ", d" + res.alt.depth + ")";
          const changed = res.current.uci !== res.alt.uci
            ? "Move changes! Green = now, blue dashed = " + btn.textContent.toLowerCase() + ". "
            : "Same top move (green arrow). ";
          let nnNote = "";
          if (res.nnCurrent !== null && res.nnAlt !== null) {
            const delta = ((turn === "w" ? 1 : -1) * (res.nnAlt - res.nnCurrent)) / 100;
            nnNote = " FiLM NN shift: " + (delta >= 0 ? "+" : "") + delta.toFixed(2) + ".";
          }
          $("cf-result").textContent = changed + "Now: " + curStr + " → " + btn.textContent + ": " + altStr + "." + nnNote;
        } catch {
          $("cf-result").textContent = "Counterfactual search unavailable.";
        }
      };
      cfButtons.append(btn);
    }
  }

  function seek(position) {
    const {game, moves} = match;
    while (game.history.length > position) game.undo();
    while (game.history.length < position) links.playMove(game,moves[game.history.length]);
    render();
  }
  $("timeline").oninput = event => seek(Number(event.target.value));
  $("back").onclick = () => seek(match.game.history.length-1);
  $("forward").onclick = () => seek(match.game.history.length+1);
  $("undo-button").onclick = () => {
    Opponent.stop();
    match.failure = match.busy = false;
    match.game.undo();
    if (computerToMove()) match.game.undo();
    render();
    computerTurn();
  };
  $("retry").onclick = () => { match.failure = false; computerTurn(); };
  $("local").onclick = () => { match.failure = match.computer = false; render(); };
  $("flip").onclick = () => { match.flipped = !match.flipped; render(); };
  $("play").onclick = () => {
    if (mode === "setup") return;
    if (mode === "daily" && savedSetup) return openSettings(savedSetup.rules, savedSetup);
    if (mode === "daily" && match) return enterGame();
    openSettings(match?.game.state.rules || defaults());
  };

  function draftRules() {
    return Object.fromEntries(links.keys.map(k => [k, $(k).checked]));
  }

  function checkRules(rules) {
    for (const key of links.keys) $(key).checked = !!rules[key];
    const mask = links.maskFor(rules);
    $("classic").setAttribute("aria-pressed", mask === 0);
    $("scorched-earth").setAttribute("aria-pressed", mask === 3);
    $("cylinder-blitz").setAttribute("aria-pressed", mask === 20);
    $("all-rules").setAttribute("aria-pressed", mask === 31);
  }

  // Demonstrate the last rule switched on, using the actual combination selected.
  function exampleFor(rules) {
    if (!rules[exampleRule]) exampleRule = links.keys.find(key => rules[key]);
    switch (exampleRule) {
      case "friendlyFire": return rules.kamikaze
        ? ["Watch White lose two pieces in one move", "White lost a bishop and a pawn. Black hasn’t moved yet.", "f1e2"]
        : ["Watch the king take his own queen", "Black is up a queen without having made a move.", "e1d1"];
      case "kamikaze": return ["Watch both pawns disappear", "White took the pawn on d5. Both pawns disappeared.", "e2e4", "d7d5", "e4d5"];
      case "wrapAround": return ["Watch a knight go from a3 to h5", "The knight went off the left edge and landed on h5.", "b1a3", "g8f6", "a3h5"];
      case "doubleDirectionPawns": return ["Watch a pawn back up", "White had second thoughts about e4.", "e2e4", "d7d5", "e4e3"];
      case "jumpPawns": return ["Watch a pawn move four squares in two turns", "Two moves in and White’s pawn is already on b6.", "b2b4", "d7d5", "b4b6"];
    }
  }

  function showOpening(rules, black) {
    clearTimeout(previewTimer);
    $("continue-example").hidden = true;
    const preview = new chess.ChessGame(rules);
    const moves = preview.analysis.legalMoves;
    const own = moves.filter(m => m.isFriendlyCapture).length;
    $("opening-count").textContent = moves.length + " possible opening moves." +
      (own ? " " + own + " of them take your own pieces." : "");
    const example = exampleFor(rules);
    $("example").hidden = !example;
    // Starting from a preview move is safe only when there's no match to replace.
    ChessBoard.update({game:preview, flipped:black, locked:black || !!match, onMove:move => {
      applySettings(preview);
      humanMove(move);
    }});
    if (!example) return;
    const [title, explanation, ...sequence] = example;
    $("example").querySelector("span").textContent = title;
    $("example").querySelector("use").setAttribute("href", "./assets/icons.svg#play");
    $("example").onclick = () => {
      $("example").onclick = () => showOpening(rules, black);
      $("example").querySelector("span").textContent = "Reset board";
      $("example").querySelector("use").setAttribute("href", "./assets/icons.svg#undo");
      const step = () => {
        links.playMove(preview, sequence.shift());
        ChessBoard.update({game:preview, flipped:black, locked:true});
        if (sequence.length) {
          $("opening-count").textContent = preview.moveHistory.join(" · ");
          previewTimer = setTimeout(step, 750);
        } else {
          $("opening-count").textContent = explanation;
          $("continue-example").hidden = !!match;
          $("continue-example").onclick = () => applySettings(preview);
        }
      };
      step();
    };
  }

  function updateDraft() {
    const rules = draftRules();
    const human = $("opponent").value === "human";
    const black = !human && $("side").value === "b";
    const classic = chess.isClassicRules(rules);
    $("side-field").hidden = $("engines").hidden = human;
    for (const option of $("engine").options) {
      option.disabled = (option.value === "classic-stockfish" && !classic) ||
        (option.value === "variant-ml-hybrid" && classic);
    }
    if ($("engine").selectedOptions[0]?.disabled) $("engine").value = "auto";
    $("engine").options[0].textContent = "Auto · " + engineName[defaultEngine(rules)];
    $("time").disabled = $("engine").value === "prototype-heuristic";
    $("apply").hidden = !match || !!match.moves || match.game.analysis.status !== "active" || Boolean(drawState(match.game)) ||
      !match.game.history.length || links.maskFor(match.game.state.rules) !== links.maskFor(rules);
    $("cancel-setup").hidden = !match;
    $("cancel-setup").textContent = match?.moves ? "Back to replay" : "Back to game";
    const engine = $("engine").value === "auto" ? defaultEngine(rules) : $("engine").value;
    const hybrid = !human && engine === "variant-ml-hybrid";
    $("edit-match").querySelector("span").textContent = human ? "Two players · Same board" :
      "Play " + color($("side").value) + " vs. " + engineName[engine];
    $("engine-note").textContent = human ? "Take turns on this board." :
      hybrid ? "The same neural network helps my engine play all 31 variants." :
      engine === "classic-stockfish" ? "Stockfish plays ordinary chess." :
      engine === "prototype-heuristic" ? "Looks one move ahead." : "My search engine, with the neural network turned off.";
    $("ai-note").hidden = !hybrid;
    $("variant-note").textContent = classic ? "All five off. Ordinary chess." : "Combine any of the five rules.";
    showOpening(rules, black);
  }

  function openSettings(rules, settings = match) {
    if (mode !== "setup") {
      $("side").value = settings?.side || "w";
      $("opponent").value = settings?.computer === false ? "human" : "computer";
      $("engine").value = settings?.engine || "auto";
      $("time").value = settings?.time || 600;
    }
    mode = "setup";
    savedSetup = null;
    checkRules(rules);
    if (!match) setLocation();
    render();
  }

  for (const key of links.keys) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.id = input.name = key;
    input.setAttribute("aria-label", names[key][0]);
    input.setAttribute("aria-describedby", key + "-summary");
    const summary = document.createElement("span");
    summary.id = key + "-summary";
    summary.textContent = summaries[key];
    const title = document.createElement("strong");
    title.textContent = names[key][0];
    label.append(title, summary, input);
    $("variants").append(label);
    $("rule-guide").append(ruleText(key));
  }
  for (const type of ["q","r","b","n"]) {
    const button = document.createElement("button");
    button.dataset.piece = type;
    button.onclick = () => {
      $("promotion-panel").close();
      humanMove(pending,type);
    };
    $("promotion-options").append(button);
  }
  $("promotion-panel").onclose = () => { pending = null; };
  $("new-game").onchange = updateDraft;
  $("edit-match").onclick = () => {
    const expand = $("edit-match").getAttribute("aria-expanded") !== "true";
    $("edit-match").setAttribute("aria-expanded", expand);
    $("edit-match").querySelector("strong").textContent = expand ? "Done" : "Edit";
  };
  $("variants").onchange = event => {
    if (event.target.checked) exampleRule = event.target.id;
    openSettings(draftRules());
  };
  $("random").onclick = () => openSettings(links.randomRules(draftRules()));
  $("classic").onclick = () => openSettings(chess.DEFAULT_RULES);
  $("scorched-earth").onclick = () => openSettings(links.rulesFor(3));
  $("cylinder-blitz").onclick = () => openSettings(links.rulesFor(20));
  $("all-rules").onclick = () => openSettings(links.rulesFor(31));
  if ($("mute") && window.ChaosSound) {
    const syncMute = () => {
      const m = window.ChaosSound.isMuted();
      $("mute").textContent = m ? "🔇" : "🔊";
      $("mute").setAttribute("aria-pressed", m);
      $("mute").setAttribute("aria-label", m ? "Sound off" : "Sound on");
    };
    syncMute();
    $("mute").onclick = () => { window.ChaosSound.toggleMute(); syncMute(); };
  }
  $("cancel-setup").onclick = () => {
    savedSetup = null;
    enterGame();
  };
  $("apply").onclick = () => applySettings(match.game);
  $("new-game").onsubmit = event => {
    event.preventDefault();
    applySettings(new chess.ChessGame(draftRules()));
  };
  function applySettings(game) {
    save(rulesKey,game.state.rules);
    start(game, {opponent:$("opponent").value,side:$("side").value,
      time:Number($("time").value),engine:$("engine").value});
  }
  $("action").onclick = () => {
    if (mode === "daily" && match?.game.history.length && match.game.analysis.status === "active") openSettings(puzzle.game.state.rules);
    else if (mode === "daily") start(new chess.ChessGame(puzzle.game.state.rules));
    else if (mode === "replay") start(match.game);
    else openSettings(match.game.state.rules);
  };
  $("secondary").onclick = () => {
    if (mode === "daily" && puzzle.day !== links.today()) return openPuzzle(links.today());
    openSettings(puzzle.game.state.rules);
  };
  $("help").onclick = () => $("how").showModal();
  $("ai-note").onclick = $("about").onclick = () => $("info").showModal();
  $("custom").onclick = () => {
    $("how").close();
    if (mode !== "setup") openSettings(mode === "daily" ? puzzle.game.state.rules : match.game.state.rules);
  };
  for (const button of document.querySelectorAll(".close")) {
    button.onclick = () => button.closest("dialog").close();
  }
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const area = dialog.getBoundingClientRect();
      if (event.clientX < area.left || event.clientX > area.right || event.clientY < area.top || event.clientY > area.bottom) dialog.close();
    });
  }

  function share(title, choices) {
    $("share-title").textContent = title;
    $("share-options").replaceChildren();
    $("share-options").hidden = choices.length === 1;
    $("send").hidden = !navigator.share;
    for (const item of choices) {
      const button = document.createElement("button");
      button.textContent = item.name;
      button.onclick = () => {
        shared = item;
        for (const other of $("share-options").children) other.setAttribute("aria-pressed", other === button);
        $("share-description").textContent = item.description;
        $("share-link").value = [item.text, item.url].filter(Boolean).join("\n");
        $("copy").querySelector("span").textContent = item.text ? "Copy result" : "Copy link";
        $("copy-status").textContent = "";
      };
      $("share-options").append(button);
    }
    $("share-options").firstChild.click();
    $("sharing").showModal();
  }
  $("share-puzzle").onclick = () => {
    const {day, stats, rule, tier, matesIn} = puzzle;
    const link = url("puzzle",day);
    const choices = [{name:"Puzzle", description:"The link opens the original position, without the solution.",url:link}];
    if (stats.solved) {
      const tries = stats.attempts === 1 ? "on my first try" : "in " + stats.attempts + " tries";
      const label = rule ? names[rule][0] : (matesIn === 2 ? "Chaos Mate in 2" : "Combo Mate in 1");
      const mateLabel = matesIn === 2 ? "Mate in two, " : "Mate in one, ";
      choices.unshift({name:"Result",description:"Your friend gets the same puzzle, without the answer.",url:link,
        text:"Chaos Chess · " + day + " · " + label + "\n" + mateLabel + tries + (stats.hint ? " (with a hint)." : ".")});
    }
    if (comboPuzzles) {
      const tiles = [0, 1, 2].map(t => {
        const s = read(puzzleKeyFor(day, t));
        return s?.solved ? (s.hint ? "🟨" : "🟩") : s?.revealed ? "🟥" : "⬜";
      });
      const solvedCount = [0, 1, 2].filter(t => read(puzzleKeyFor(day, t))?.solved).length;
      if (solvedCount > 0 && tier > 0) {
        choices.unshift({name:"Ladder",description:"Share your 3-tier Daily Chaos Ladder grid.",url:link,
          text:"Chaos Chess · " + day + " · Daily Ladder (" + solvedCount + "/3)\n" + tiles.join(" ")});
      }
    }
    share("Share puzzle",choices);
  };
  $("share-game").onclick = () => {
    const {game} = match;
    if (game.history.length > 512) {
      $("notice-title").textContent = "Game too long to share";
      $("error").textContent = "Links support up to 256 moves per player.";
      $("notice").showModal();
      return;
    }
    const encoded = links.encodeGame(game);
    const choices = [];
    if (game.analysis.status === "active" && !drawState(game)) choices.push({name:"Challenge",description:"Your friend plays " + color(game.state.turn) + " against the computer from this position.",url:url("play",encoded)});
    if (game.history.length) choices.push({name:"Replay",description:"Step through the game from the first move.",url:url("replay",encoded)});
    share("Share game",choices);
  };
  $("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("share-link").value);
      $("copy-status").textContent = "Copied.";
    } catch {
      $("share-link").focus();
      $("share-link").select();
      $("copy-status").textContent = "Select and copy the text above.";
    }
  };
  $("send").onclick = async () => {
    try { await navigator.share({title:"Chaos Chess",text:shared.text,url:shared.url}); }
    catch (error) { if (error.name !== "AbortError") $("copy-status").textContent = "Try copying the link instead."; }
  };

  function linkError(message) {
    if (!mode) openSettings(defaults());
    $("error").textContent = message;
    $("notice").showModal();
  }

  async function loadPuzzle(day, fromLink = false) {
    if (!puzzles) {
      $("daily").disabled = true;
      main.inert = $("play").disabled = $("help").disabled = true;
      try {
        const [response, comboRes] = await Promise.all([
          fetch("./assets/puzzles.json"),
          fetch("./assets/combo-puzzles.json").catch(() => null)
        ]);
        if (!response.ok) throw new Error();
        puzzles = await response.json();
        if (comboRes && comboRes.ok) comboPuzzles = await comboRes.json();
      } catch {
        return linkError("Couldn’t load the puzzles. You can still play a game.");
      } finally {
        $("daily").disabled = false;
        main.inert = $("play").disabled = $("help").disabled = false;
      }
    }
    if (mode === "setup") {
      savedSetup = {rules:draftRules(), side:$("side").value, computer:$("opponent").value === "computer",
        engine:$("engine").value, time:$("time").value};
    }
    try {
      openPuzzle(day, fromLink);
    } catch (error) {
      linkError(error.message);
    }
  }

  if (params.has("replay") || params.has("play")) {
    try {
      const replay = params.has("replay");
      const game = links.decodeGame(params.get(replay ? "replay" : "play"));
      start(game,{},replay);
    } catch (error) {
      linkError(error.message);
    }
  } else if (params.has("puzzle")) {
    const day = params.get("puzzle");
    loadPuzzle(day === "today" ? links.today() : day, day !== "today");
  } else {
    openSettings(defaults());
  }
}());
