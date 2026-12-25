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

### Incremental dual-perspective FiLM NNUE in the browser

Because the five rules never change mid-search, [src/fast-search.js](src/fast-search.js) precomputes all 32 FiLM `(γ, β)` modulation tables once at model load time (zero per-node rule-hypernetwork cost) and maintains **dual White/Black Layer-1 accumulators incrementally** on `makeMove` / `unmakeMove`—including Kamikaze’s dual-piece vanishing. That speeds up neural search by **1.3×–2.87×** (up to ~224k NPS in JS) while matching from-scratch inference to `< 1e-9` across all 32 rule masks.

### Does the network beat pure search at equal clock?

**No—not yet, and the reason is crisp.** In a color-balanced **62-game match** across all 31 variants at 120 ms/move (`node scripts/benchmark-film-elo.js`), `Fast + FiLM (15% blend)` scored **1W – 46L – 4D** (11 move-limit, 3/51 finished points, est. **−482 Elo**) against `Fast` plain search.

Every millisecond spent running Layer 2 (`64 × 64`) at quiescence leaves is a millisecond the plain engine spends searching: at equal clock, plain search runs at **~2.0M NPS** (depth 6–7) vs. **~200k NPS** (depth 4–5) with FiLM. In chaotic variants, giving up two full plies of tactical depth outweighs a 15% leaf evaluation blend. The network shines as a **fast static rule-shift intuition** inside **AI Mind**, while pure search dominates on raw clock speed.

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
