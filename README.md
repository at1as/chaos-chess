# Chaos Chess

**A fast multi-variant chess engine, a rule-conditioned FiLM NNUE, and a live counterfactual board—all running in your browser.**

White has 20 possible opening moves in chess. If you let players take their own pieces, that number goes up to 39. One of the new options is for the king to take his own queen.

I was curious what Stockfish would make of this. It quite reasonably considers it an illegal move.

So I built a chess sandbox with five toggleable rules (31 variants + classic Stockfish), wrote a **2M+ nodes/sec pure-JavaScript engine** that plays all 31 variants, trained a **rule-conditioned FiLM neural network** with a rule-contrastive loss, and added a live **AI Mind · Rule counterfactuals** lens right beside the board so you can toggle any rule mid-game and watch the AI’s best move jump.

[Play Chaos Chess](https://www.jasonwillems.com/chaos-chess/) · [Daily Chaos Ladder](https://www.jasonwillems.com/chaos-chess/?puzzle=today) · [How the AI works](docs/how-the-ai-works.md) · [Experiment log](docs/experiment-log.md)

<a href="https://www.jasonwillems.com/chaos-chess/?play=3.e2e4.d7d5">
  <img src="assets/ai-mind-counterfactuals.png" alt="Chaos Chess playing Scorched earth (Friendly fire + Kamikaze) with AI Mind · Rule counterfactuals open. A solid green arrow shows the current best move (h2 to h4) and a dashed blue arrow shows how the move changes without Kamikaze (b1 to c3).">
</a>

*Live counterfactual in Scorched earth (Friendly fire + Kamikaze): toggling **Without Kamikaze** shifts the AI’s move from `h2→h4` (green) to `b1→c3` (blue dashed) and shifts the FiLM network’s evaluation by +0.46.*

---

## 1. The fast engine core (2M+ NPS in pure JS)

My first prototype cloned a 64-object board array on every move and generated legal moves twice per node. At 600 ms it often only reached depth 1–2 and solved **1/128** of my [Friendly fire + Kamikaze mate-in-2 tactical pairs](experiments/friendly-fire-tactics.json).

I rewrote the hot core ([src/fast-engine.js](src/fast-engine.js), [src/fast-search.js](src/fast-search.js)) using zero-allocation `Int8Array(64)` make/unmake, packed 32-bit moves, 64-bit Zobrist hashing, a flat typed-array transposition table, PVS, quiescence search, killer/history heuristics, and live threefold-repetition and bare-kings draws—verified move-for-move against the reference rules engine across all 32 rule masks.

| Metric | Legacy Variant Search | Fast Engine Core |
| --- | ---: | ---: |
| Depth at Normal (600 ms) | d=1 to d=2 | **d=6 to d=8** (1.3M–3.6M NPS) |
| Fixed depth-3 speedup (no Q) | 1× (0.8s–21.8s) | **976× – 18,113×** (0.7 ms–1.8 ms) |
| 128 Friendly fire + Kamikaze tactical pairs | 1 / 128 (at d=2) | **128 / 128** (in 0.23s total) |
| Head-to-head match (12 games, 150 ms/move) | 0W – 12L – 0D | **12W – 0L – 0D** (all checkmates) |

Run the benchmark locally with `node scripts/benchmark-fast-engine.js`.

---

## 2. Can one neural network learn how rules change a position?

Early on, I concatenated five rule bits onto an 842-input MLP and trained it on single-variant positions. The catch: on any individual board, raw material balance explains ~95% of the score, so networks trained *with* or *without* the rule flags looked nearly identical on overall RMSE ([earlier ablation results](docs/variant-results.md)).

To directly test rule understanding, I sampled **3,200 unique middlegame boards** and scored the *exact same board* under **four contrasting rule masks** at depth 4+Q—strictly holding out all eight combinations where both **Friendly fire** and **Kamikaze** are active ([scripts/generate-contrastive-dataset.js](scripts/generate-contrastive-dataset.js)). I then trained a **FiLM** (Feature-wise Linear Modulation) residual network with a combined value + **pairwise rule-delta loss** ([scripts/train_contrastive_film.py](scripts/train_contrastive_film.py)):

| Model (3-seed mean) | Familiar RMSE | Familiar ΔAcc | Unseen (FF+K) RMSE | Unseen ΔAcc |
| --- | ---: | ---: | ---: | ---: |
| **FiLM + contrastive loss** | 0.3509 | **74.0%** | **0.3491** | 72.0% |
| FiLM (MSE only) | 0.3526 | 70.7% | 0.3556 | 74.8% |
| Concat + contrastive loss | **0.3503** | 71.3% | 0.3501 | **75.1%** |
| Blind (no rule inputs) | 0.3508 | 0.0% | 0.3310 | 0.0% |

*ΔAcc measures how often the network predicts the right sign of the evaluation swing when a rule is toggled on the exact same board (`|Δ| ≥ 0.08`).*

### Incremental 1-layer Residual FiLM NNUE in the browser

Because the five rules never change mid-search, [src/fast-search.js](src/fast-search.js) precomputes all 32 FiLM `(γ, β)` modulation tables once at model load time (zero per-node rule-hypernetwork cost) and maintains **dual White/Black Layer-1 accumulators incrementally** on `makeMove` / `unmakeMove`—including Kamikaze’s dual-piece vanishing.

### Does the network make the engine stronger? (Isolating eval quality from search depth)

My first 2-layer FiLM network ran a 4,096-op Layer 2 at every quiescence leaf and lost **1W–46L–4D (−482 Elo)** against plain search at 120 ms/move. To separate **evaluation quality** from **search depth**, I ran a 4-arm controlled ablation across all 31 variants (62 color-balanced games per arm, [scripts/diagnose-film-loss.js](scripts/diagnose-film-loss.js)):

- At **equal depth (`d=3+Q`)**, the 15% blend was actually **+13 Elo** (`19W–17L–17D`)—the loss came from an **11× NPS drop** (`2.2M → 193k NPS`, costing −1.5 plies) plus material noise from predicting absolute scores.

Switching to a **64-op single-hidden-layer Residual FiLM NNUE** (`film-residual-1l-v1` in [scripts/train_residual_film.py](scripts/train_residual_film.py), trained to predict `searchScore − staticScore` so it never injects material noise, and skipping NNUE inside nested `qsearch` captures) recovered **+501 Elo** at equal clock:

| Benchmark (62 games, all 31 variants, vs. Plain) | 2-Layer FiLM (in qsearch) | **1-Layer Residual FiLM** (main-leaf) | Delta |
| --- | ---: | ---: | ---: |
| **Neural Search Throughput** | 193k NPS | **926k – 940k NPS** | **4.8× faster** |
| **Equal Depth (`d=3+Q`)** | 19–17–17 (+13 Elo) | **15–9–29 (+40 Elo, 55.7%)** | **+27 Elo** |
| **Clocked (`60 ms`): Speed-Only (`0%` effect)** | 2–43–10 (−334 Elo) | **10–20–23 (−66 Elo)** | **+268 Elo** |
| **Clocked (`60 ms`): Full Neural** | 1–52–3 (−532 Elo) | **10–14–21 (−31 Elo)** | **+501 Elo** |

At equal depth, Residual FiLM beats plain search by **+40 Elo** while keeping **74.3%** zero-shot rule-flip accuracy on unseen Friendly fire + Kamikaze combinations (`0.3665` vs `0.3961` static baseline RMSE). Under a 60 ms clock, adding the 0.35 residual eval **improves play by +35 Elo** over the speed-only control (`−66 → −31 Elo` at identical depth `4.31`), leaving just a narrow 31 Elo gap from the remaining ~2× NPS difference (`926k` vs `2.1M NPS`).

---

## 3. The game & Daily Chaos Ladder

You can toggle any combination of the five rules, pick a named preset (**Classic chess**, **Scorched earth**, **Cylinder blitz**, **All five**), or hit **Shuffle**. Turn all five off to play Stockfish 18.

- **Friendly fire** lets you take your own pieces, except your king.
- **Kamikaze** destroys both pieces in a capture—so kings can’t capture, and trading a queen for a pawn gets expensive quickly.
- **Wrap around** connects the `a` and `h` files into a cylinder. Pieces move across the seam, but checks don’t wrap.
- **Two-way pawns** can move and capture backwards.
- **Jump pawns** can advance two squares on any turn, provided both squares are empty.

Every day features a 3-tier **Daily Chaos Ladder**: **1 · Warmup** (1-rule mate in 1), **2 · Combo** (2-rule mate in 1), and **3 · Chaos M2** (multi-rule mate in 2 with automatic Black replies)—plus a Wordle-style shareable result grid (`🟩 🟩 🟩`).

<a href="https://www.jasonwillems.com/chaos-chess/?puzzle=today">
  <img src="assets/daily-chaos-ladder.png" alt="Daily Chaos Ladder showing tier 3 (Chaos M2): Mate in two with Friendly fire, Kamikaze, and Wrap around enabled.">
</a>

You can also share any live game position as a playable challenge or full move-by-move replay via URL (no backend required). [Read the full rules](docs/rules.md) or [watch the original demo (WebM)](assets/chaos-chess-demo.webm).

---

## Running locally

With Python 3 installed, run `make serve` and open [localhost:8000](http://localhost:8000/). The game, puzzles, Stockfish WASM, and trained FiLM model are all included in the checkout.

- `npm run test:fast` runs the core engine, search, puzzle, and UI tests in ~1.3 seconds.
- `make test` runs the full Node.js test suite (141 tests, including all 365 daily puzzles, 60 combo/M2 puzzles, and archived experiment replays).
- `make check` checks all JavaScript and Python files for syntax errors.
- `node scripts/benchmark-fast-engine.js` benchmarks the fast engine core against legacy search and the 128 tactical pairs.
- `node scripts/benchmark-film-elo.js` runs the 62-game color-balanced FiLM vs. plain search match across all 31 variants.
- `python3 scripts/browser-smoke.py` tests the running site in Chrome via Playwright.

[Pull requests](.github/workflows/checks.yml) run syntax checks, the full Node test suite, and the Chrome Playwright smoke tests.

The classic engine is the lite, single-threaded build of [Stockfish.js](https://github.com/nmrugg/stockfish.js) from the [stockfish 18.0.7 package](https://www.npmjs.com/package/stockfish/v/18.0.7) ([GPLv3 license](vendor/stockfish/Copying.txt)).
