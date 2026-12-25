# Chaos Chess

**Can I teach one neural network to play 31 different versions of chess?**

White has 20 possible opening moves in chess. If you let players take their own pieces, that number goes up to 39. One of the new options is for the king to take his own queen.

I was curious what Stockfish would make of this. It quite reasonably considers it an illegal move.

So I wrote a chess engine with five optional rules, generated 1,407 positions from 40 games and trained a [small neural network](assets/models/variant-ml-hybrid-v1.json) in [PyTorch](scripts/train-value-model-torch.py) to estimate who’s ahead. My alpha-beta search uses the same network in all 31 variants.

I picked the rules for each game at random. When I [went back and counted](docs/ml-status.md#which-variants-did-it-see), I’d missed nine variants. One was Friendly fire on its own. Naturally, that’s the default.

[Play Chaos Chess](https://www.jasonwillems.com/chaos-chess/) · [How the AI works](docs/how-the-ai-works.md) · [Train a model](docs/training.md) · [Experiment log](docs/experiment-log.md)

## Does the network pay any attention to the rules?

Five of the network’s 842 inputs tell it which rules are in effect. I tried turning them off without telling the rest of the engine. For each variant I let the engine look ahead exactly two half-moves, White’s opening and Black’s reply.

| First move as White | Search alone | Search + network | Same network, five inputs set to zero |
| --- | :---: | :---: | :---: |
| Friendly fire | e4 | b3 | b3 |
| Kamikaze | e4 | e4 | e4 |
| Friendly fire + Kamikaze | e4 | **b3** | **e4** |
| All five rules | e4 | b3 | b3 |

Adding the network changed the opening move in **16 of 31 variants**. Four of those broke ties in the original evaluation. At this depth I can reproduce the hybrid’s opening repertoire with one line of code.

```js
return rules.friendlyFire ? "b3" : "e4";
```

The odd part is that hiding the rules from the network only changed **two** of those moves. The engine still knows what’s legal, so the positions the network sees can be quite different. It’s also possible for the scores to change without changing which move comes out on top.

You can [run the experiment](scripts/compare-openings.js) with Node.js and the weights in this repo. The browser plays against a clock and may search to a different depth.

```sh
node scripts/compare-openings.js 3   # Friendly fire + Kamikaze
node scripts/compare-openings.js     # All 31 variants
```

## Does the network make the engine stronger?

I don’t know yet. In two earlier tests against my original search engine, the hybrid won five variant games and lost two. I stopped the other 69 after 30 moves apiece. I’d originally counted those as draws. I also found that 141 of the 281 validation positions had identical inputs in training. [Here’s what I got wrong.](docs/experiment-log.md#a-correction-to-the-may-results)

In [24 games with the new networks](docs/experiment-log.md#can-the-search-see-a-repetition-coming), the hybrids were ahead 5–4 when I stopped them after 60 moves apiece. I [doubled the limit for the unfinished games](docs/experiment-log.md#what-happened-to-the-13-unfinished-games). The hybrids lost all five of the extra games that ended in checkmate.

## What if I teach it two rules separately?

I trained a new network on games with Friendly fire and games with Kamikaze. I left out [all eight variants](docs/variant-dataset.md) where both were switched on. Then I asked it to score 2,490 positions from those eight variants.

I got two different answers to the question of whether it helps to tell the network the rules. Hiding them after training made its estimates worse. Training a second network without them from the start worked slightly better. My handwritten evaluation got closer to the search scores than either network in all eight variants.

[The results and an opening where White takes its own pawn with the queen](docs/variant-results.md) · [Repeat the experiment](docs/variant-results.md#repeat-the-experiment)

## What’s new: Fast engine, rule-contrastive FiLM, AI Mind & Daily Chaos Ladder

After the initial depth-2/3 benchmarks, I rewrote the hot search core and trained a rule-conditioned **FiLM** (Feature-wise Linear Modulation) residual network on rule-contrastive depth-4+quiescence positions.

### 1. Fast typed-array engine core ([src/fast-engine.js](src/fast-engine.js), [src/fast-search.js](src/fast-search.js))

- **Zero-allocation make/unmake** on an `Int8Array(64)` board, packed 32-bit moves, 64-bit Zobrist hashing, flat typed-array transposition table, PVS, quiescence search, killer/history heuristics, and live threefold-repetition and bare-kings draw adjudication.
- **1.3M–3.6M nodes/sec** in pure JavaScript (**976×–18,113×** faster than the legacy search at depth 3), reaching **depth 6–8 in 600 ms** across all 31 variants (up from depth 1–2).
- Solves **128/128** of the [Friendly fire + Kamikaze tactical pairs](experiments/friendly-fire-tactics.json) in **0.23 seconds total** (up from 1/128 at depth 2) and wins **12–0** against the legacy Variant Search at equal clock (`node scripts/benchmark-fast-engine.js`).

### 2. Rule-contrastive FiLM network ([scripts/train_contrastive_film.py](scripts/train_contrastive_film.py))

When you score a single board under a single rule set, material balance dominates ~95% of MSE loss—so networks trained with or without rule flags look almost identical on overall RMSE.

Instead, I sampled **3,200 unique middlegame boards** and scored each board under **four contrasting rule masks** at depth 4+Q (holding out all eight Friendly fire + Kamikaze combinations), then trained with a combined value + **pairwise rule-delta loss**:

| Model (3-seed mean) | Familiar RMSE | Familiar ΔAcc | Unseen (FF+K) RMSE | Unseen ΔAcc |
| --- | ---: | ---: | ---: | ---: |
| **FiLM + contrastive loss** | 0.3509 | **74.0%** | **0.3491** | 72.0% |
| FiLM (MSE only) | 0.3526 | 70.7% | 0.3556 | 74.8% |
| Concat + contrastive loss | **0.3503** | 71.3% | 0.3501 | **75.1%** |
| Blind (no rule inputs) | 0.3508 | 0.0% | 0.3310 | 0.0% |

*ΔAcc measures how often the network predicts the right direction of the evaluation swing when a rule is toggled on the exact same board (`|Δ| ≥ 0.08`).* Because the rules never change mid-search, the browser precomputes all 32 FiLM `(γ, β)` tables once at model load time in [src/fast-search.js](src/fast-search.js) for zero per-node rule-hypernetwork overhead.

### 3. Interactive AI Mind & Daily Chaos Ladder

- **AI Mind · Rule counterfactuals**: open the drawer during any game to see the live eval bar, depth/NPS/PV telemetry, and click any rule to run a live counterfactual search showing how the AI’s move and FiLM evaluation flip if that rule is toggled.
- **Daily Chaos Ladder**: every day now has three tiers—**1 · Warmup** (1-rule mate in 1), **2 · Combo** (2-rule mate in 1), and **3 · Chaos M2** (multi-rule mate in 2 with automatic opponent replies)—plus a Wordle-style ladder share card.
- **Gameplay polish**: Web Audio sound effects (with mute toggle), cylindrical wrap-around edge-portal animations, amber friendly-fire capture rings, kamikaze burst animations, captured-pieces material tray, and named presets (*Scorched earth*, *Cylinder blitz*).

## What’s in the engine?

- **[Search](src/computer-engines.js)** uses iterative deepening, alpha-beta pruning and a transposition table. I use the same engine to [generate games](scripts/selfplay.js) and, with a separate search budget, to score the positions for training.
- **[The value network](scripts/train-value-model-torch.py)** sees the board [from the perspective of the player to move](src/position-encoder.js). A single hidden layer of 64 tanh units maps the 842 inputs to a score. The model has 54,017 parameters.
- **[Browser inference](src/variant-worker.js)** runs in a Web Worker. ML Hybrid gives the network 10% of the evaluation at the end of each line. Choose Variant Search to play against the same engine with the network switched off.

I’ve also tried teaching the engine [which move to consider first](scripts/train-policy-model-torch.py), [how the search scores are distributed across moves](scripts/train-policy-distill-torch.py) and [which of two moves it should prefer](scripts/train-policy-pairwise-torch.py). Every millisecond spent asking the network for advice is a millisecond I could have spent searching.

I asked both evaluators [how bad it was to take my own queen](docs/ai-architecture.md). They disagreed by about a queen.

## The game

<a href="https://www.jasonwillems.com/chaos-chess/">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/chaos-chess-screenshot.png">
    <img src="assets/chaos-chess-demo.gif" alt="Chaos Chess with five rule switches beside the board. White takes its own queen, then tries a knight move across the edge of the board.">
  </picture>
</a>

[Watch the demo (WebM)](assets/chaos-chess-demo.webm) · [Play Black after the knight jumps from a3 to h5](https://www.jasonwillems.com/chaos-chess/?play=5.b1a3.g8f6.a3h5)

You can change one rule at a time or turn on [all five at once](https://www.jasonwillems.com/chaos-chess/?play=31). Turn them all off and you can play Stockfish.

- **Friendly fire** lets you take your own pieces, with the exception of your king.
- **Kamikaze** costs you the piece you capture with. Trading a queen for a pawn gets expensive fairly quickly.
- **Wrap around** connects the left and right edges of the board. You can move across the seam, but you can’t give check across it.
- **Two-way pawns** can move and capture backwards.
- **Jump pawns** can advance two squares on any turn, provided both squares are empty.

There’s a [mate in one](https://www.jasonwillems.com/chaos-chess/?puzzle=today) every day. If you’re in the middle of a game and think a friend could do a better job getting you out of trouble, **Share** gives them your position to play against the computer. You can also send a replay.

[The finer points of the rules](docs/rules.md) include what happens to en passant when a pawn can move two squares backwards.

The game on jasonwillems.com uses Google Analytics for visit counts. Local copies skip analytics, and you can play with the Google tag blocked.

## Running locally

With Python 3 installed, run `make serve` and open [localhost:8000](http://localhost:8000/). The game, puzzles and trained model are included in the checkout.

- `npm run test:fast` runs the core engine, search, puzzle, and UI tests in ~1.5 seconds.
- `make test` runs the full Node.js test suite (140+ tests, including all 365 daily puzzles, 60 combo/M2 puzzles, and archived experiment replays).
- `make check` checks the JavaScript and Python files.
- `make dataset-smoke` plays 154 short games and checks for [overlap between training and test positions](docs/variant-dataset.md#can-the-same-position-turn-up-twice).
- `make benchmark-sweep` plays two short games with the engines switching sides. It takes a few seconds.
- `python3 scripts/browser-smoke.py` tests the running site in Chrome. Install the Python bindings with `python3 -m pip install playwright==1.58.0` in a virtual environment.

[Pull requests](.github/workflows/checks.yml) run the syntax checks and Node tests, then start a local server for the Chrome tests.

The daily puzzle follows your local date. The sequence repeats after 365 days. A shared puzzle link specifies the date. Game links contain the rules and moves, up to 256 moves per side. Two-player games use one board.

The classic engine is the lite, single-threaded build of [Stockfish.js](https://github.com/nmrugg/stockfish.js) from the [stockfish 18.0.7 package](https://www.npmjs.com/package/stockfish/v/18.0.7). Its [GPLv3 license](vendor/stockfish/Copying.txt) is included.
