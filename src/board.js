(function () {
  "use strict";
  const chess = window.ChessPlus;
  const board = document.getElementById("board");
  const arrowLayer = document.getElementById("board-arrows");
  const cells = new Map();
  let selected, drag, previous, options;
  let activeArrows = [];
  const square = coord => chess.coordToAlgebraic(coord.x, coord.y);

  function pieceIcon(type, color) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use");
    svg.setAttribute("class", "piece " + (color === "w" ? "white" : "black"));
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "./assets/pieces.svg#" + type);
    svg.append(use);
    return svg;
  }

  function focusCell(cell) {
    board.querySelector('[tabindex="0"]')?.setAttribute("tabindex", "-1");
    cell.tabIndex = 0;
  }

  function select(key) {
    if (options.locked) return;
    const legal = options.game.analysis.legalMoves;
    const move = legal.find(m => square(m.from) === selected && square(m.to) === key);
    if (move) {
      selected = null;
      options.onMove(move);
      return;
    }
    selected = selected !== key && legal.some(m => square(m.from) === key) ? key : null;
    paint();
  }

  function paint() {
    const {game, flipped, locked, highlight} = options;
    const uci = game.uciHistory.at(-1) || "";
    const moves = new Map();
    for (const m of game.analysis.legalMoves) {
      if (selected === square(m.from)) moves.set(square(m.to), m);
    }
    for (const [key, cell] of cells) {
      const {x, y} = chess.algebraicToCoord(key);
      const piece = game.getPieceAt(x, y);
      const index = y * 8 + x;
      const order = flipped ? 63 - index : index;
      const target = moves.get(key);
      const code = piece ? piece.color + piece.type : "";
      if (cell.dataset.piece !== code) {
        cell.replaceChildren();
        if (piece) cell.append(pieceIcon(piece.type, piece.color));
        cell.dataset.piece = code;
      }
      cell.style.order = order;
      cell.dataset.rank = order % 8 === 0 ? key[1] : "";
      cell.dataset.file = order >= 56 ? key[0] : "";
      const classes = ["square", (x + y) % 2 ? "dark" : "light"];
      if (key === selected) classes.push("selected");
      if (target) {
        if (target.isFriendlyCapture) classes.push("friendly-capture");
        else classes.push(target.capture ? "capture" : "legal");
        if (target.crossesWrap) classes.push("wrap-target");
      }
      if (key === uci.slice(0, 2) || key === uci.slice(2, 4)) classes.push("last");
      if (key === highlight) classes.push("hinted");
      if (piece?.type === "k" && piece.color === game.state.turn && game.analysis.inCheck) classes.push("check");
      cell.className = classes.join(" ");
      const name = piece ? (piece.color === "w" ? "white " : "black ") + chess.PIECE_NAMES[piece.type] : "empty";
      const action = target ? (target.isFriendlyCapture ? ", friendly capture" : target.capture ? ", capture" : ", legal move") : "";
      cell.setAttribute("aria-label", key + ", " + name + action + (key === highlight ? ", hint" : ""));
      cell.setAttribute("aria-pressed", key === selected);
      cell.disabled = locked;
    }
  }

  function triggerKamikazeBoom(cell) {
    const ring = document.createElement("span");
    ring.className = "kamikaze-boom";
    ring.setAttribute("aria-hidden", "true");
    cell.append(ring);
    setTimeout(() => ring.remove(), 420);
  }

  function drawArrows() {
    if (!arrowLayer) return;
    arrowLayer.replaceChildren();
    if (!activeArrows.length || !options) return;
    const ns = "http://www.w3.org/2000/svg";
    const defs = document.createElementNS(ns, "defs");
    const styles = {
      current: { color: "#2d7a46", dash: "" },
      alt: { color: "#2563eb", dash: "18 12" }
    };
    for (const [kind, cfg] of Object.entries(styles)) {
      const marker = document.createElementNS(ns, "marker");
      marker.setAttribute("id", "arrow-head-" + kind);
      marker.setAttribute("markerWidth", "4");
      marker.setAttribute("markerHeight", "4");
      marker.setAttribute("refX", "2.6");
      marker.setAttribute("refY", "2");
      marker.setAttribute("orient", "auto");
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("points", "0 0.4, 3.6 2, 0 3.6");
      poly.setAttribute("fill", cfg.color);
      marker.append(poly);
      defs.append(marker);
    }
    arrowLayer.append(defs);

    const flipped = Boolean(options.flipped);
    const center = sq => {
      const c = chess.algebraicToCoord(sq);
      if (!c) return null;
      const fx = flipped ? 7 - c.x : c.x;
      const fy = flipped ? 7 - c.y : c.y;
      return { x: fx * 100 + 50, y: fy * 100 + 50 };
    };

    for (const arrow of activeArrows) {
      const a = center(arrow.from);
      const b = center(arrow.to);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      // Shorten start/end slightly so arrow sits cleanly on piece centers
      const ux = dx / len;
      const uy = dy / len;
      const sx = a.x + ux * 18;
      const sy = a.y + uy * 18;
      const ex = b.x - ux * 24;
      const ey = b.y - uy * 24;
      const cfg = styles[arrow.kind] || styles.current;
      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", sx.toFixed(1));
      line.setAttribute("y1", sy.toFixed(1));
      line.setAttribute("x2", ex.toFixed(1));
      line.setAttribute("y2", ey.toFixed(1));
      line.setAttribute("stroke", cfg.color);
      line.setAttribute("stroke-opacity", "0.84");
      line.setAttribute("stroke-width", "14");
      line.setAttribute("stroke-linecap", "round");
      if (cfg.dash) line.setAttribute("stroke-dasharray", cfg.dash);
      line.setAttribute("marker-end", "url(#arrow-head-" + (styles[arrow.kind] ? arrow.kind : "current") + ")");
      arrowLayer.append(line);
    }
  }

  function setArrows(arrows) {
    activeArrows = Array.isArray(arrows) ? arrows : [];
    drawArrows();
  }

  function update(next) {
    selected = null;
    drag = null;
    const positionChanged = !previous || previous.game !== next.game || previous.length !== next.game.history.length;
    options = next;
    if (positionChanged) activeArrows = [];
    paint();
    drawArrows();
    const {game, flipped} = next;
    const uci = game.uciHistory.at(-1);
    const lastNotation = game.moveHistory.at(-1) || "";
    if (uci && previous?.game === game && game.history.length === previous.length + 1 &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const fromCell = cells.get(uci.slice(0, 2));
      const toCell = cells.get(uci.slice(2, 4));
      const from = fromCell.getBoundingClientRect();
      const end = toCell.getBoundingClientRect();

      if (lastNotation.includes("boom")) {
        triggerKamikazeBoom(toCell);
      } else if (lastNotation.includes("wrap") && toCell.firstElementChild?.animate) {
        // Animate emerging from the near edge across the cylindrical seam
        const edgeDir = end.x > from.x ? 1 : -1;
        toCell.firstElementChild.animate([
          { transform: "translate(" + (edgeDir * end.width * 1.15) + "px," + (from.y - end.y) * 0.5 + "px) scale(0.85)", opacity: 0.35 },
          { transform: "translate(0,0) scale(1)", opacity: 1 }
        ], { duration: 190, easing: "ease-out" });
      } else {
        toCell.firstElementChild?.animate?.([
          { transform: "translate(" + (from.x - end.x) + "px," + (from.y - end.y) + "px)" },
          { transform: "translate(0,0)" }
        ], { duration: 150, easing: "ease-out" });
      }
    }
    if (!previous || previous.game !== game || previous.flipped !== flipped) {
      focusCell(cells.get(flipped ? "e7" : "e2"));
    }
    previous = {game, length: game.history.length, flipped};
  }

  for (let i = 0; i < 64; i++) {
    const key = chess.coordToAlgebraic(i % 8, Math.floor(i / 8));
    const cell = document.createElement("button");
    cell.type = "button";
    cell.tabIndex = -1;
    cell.dataset.square = key;
    cell.addEventListener("focus", () => focusCell(cell));
    cell.addEventListener("click", () => select(key));
    cell.addEventListener("keydown", event => {
      const change = {ArrowUp:[0,-1], ArrowDown:[0,1], ArrowRight:[1,0], ArrowLeft:[-1,0]}[event.key];
      if (event.key === "Escape") { selected = null; paint(); }
      if (!change) return;
      event.preventDefault();
      const sign = options.flipped ? -1 : 1;
      const x = i % 8 + change[0] * sign;
      const y = Math.floor(i / 8) + change[1] * sign;
      cells.get(chess.coordToAlgebraic(x, y))?.focus();
    });
    cell.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse" && event.button === 0 && cell.dataset.piece[0] === options.game.state.turn) {
        drag = {key, x:event.clientX, y:event.clientY};
      }
    });
    cells.set(key, cell);
    board.append(cell);
  }
  window.addEventListener("pointerup", event => {
    const start = drag;
    drag = null;
    const end = event.target.closest?.(".square")?.dataset.square;
    if (!start || !end || start.key === end || Math.hypot(event.clientX-start.x, event.clientY-start.y) < 5) return;
    selected = start.key;
    select(end);
  });
  window.addEventListener("pointercancel", () => { drag = null; });
  window.ChessBoard = {update, pieceIcon, setArrows};
}());
