# Training and benchmarking

To [repeat the experiment on unseen rule combinations](variant-results.md#repeat-the-experiment), unpack the bundled games, then use `make train-variants` and `make eval-variants`. The trainer reads only the training and validation positions. The evaluator uses the saved weights to score both test sets.

The commands below reproduce the earlier approach, which splits individual positions at random.

Run these commands from the repo root with Node.js 20 or newer and Python 3. Generated games, datasets, models and reports go under `ml/`. Repeating a command with the same output paths replaces the previous run. The game loads its own [copy of the weights](../assets/models/variant-ml-hybrid-v1.json).

## Try the engine first

```sh
node scripts/compare-openings.js 3 19
make benchmark-sweep
```

The first command [hides the rule inputs](ml-status.md) in the two openings where it made a difference. The second plays two short games of Friendly fire, swapping colours halfway through. I use it to check that the model loads.

## Train a small model with plain Python

```sh
make selfplay
make export-dataset
make train-value
make eval-value
```

This is the quickest way to try the whole process. The defaults use the scores from the engines playing the game and an absolute board orientation. Look in `ml/reports/value-eval-report.json` for the errors by rule combination.

## Train with the settings I used for ML Hybrid

I used two batches of games for [exp5](ml-status.md). Each side had 80 ms to pick a move. A separate search had 140 ms to score the position, including on turns where the weaker opponent played. These seeds reproduce the rule combinations. How far the search gets in 140 ms depends on the machine.

```sh
make setup-torch

node scripts/selfplay.js --games 20 --rules random --encoding canonical \
  --white search --black heuristic --move-time 80 --max-depth 3 --max-plies 40 \
  --teacher search --teacher-move-time 140 --teacher-max-depth 5 \
  --seed exp5a-search-heuristic --game-prefix a \
  --output ml/datasets/a.jsonl --metadata ml/datasets/a.metadata.json

node scripts/selfplay.js --games 20 --rules random --encoding canonical \
  --white heuristic --black search --move-time 80 --max-depth 3 --max-plies 40 \
  --teacher search --teacher-move-time 140 --teacher-max-depth 5 \
  --seed exp5b-heuristic-search --game-prefix b \
  --output ml/datasets/b.jsonl --metadata ml/datasets/b.metadata.json

cat ml/datasets/a.jsonl ml/datasets/b.jsonl > ml/datasets/selfplay.jsonl
node scripts/export-dataset.js --score-field teacherScore --search-weight 0.9 \
  --outcome-weight 0.1 --seed exp5-blend9010
./.venv/bin/python scripts/train-value-model-torch.py --model mlp --hidden-size 64 \
  --epochs 36 --batch-size 128 --learning-rate 0.001 --weight-decay 0.0003 --seed 53
python3 scripts/eval-value-model.py --model ml/models/value-model-torch.json
```

Give each batch a distinct `--game-prefix`. I originally ran both batches with the same prefix, so I ended up with two games called `selfplay-1`, two called `selfplay-2` and so on.

The exporters shuffle positions. Even with unique game IDs, duplicate positions can turn up in both training and validation. That [happened with exp5](experiment-log.md#a-correction-to-the-may-results). Testing on [unseen rule combinations](ml-roadmap.md) needs a different split.

## Play the new model against Variant Search

```sh
node scripts/benchmark-sweep.js --candidate hybrid --reference search \
  --candidate-model ml/models/value-model-torch.json --candidate-blend 0.10 \
  --games-per-seed 4 --seeds confirm-a,confirm-b,confirm-c,confirm-d,confirm-e \
  --rules random --move-time 100 --max-plies 60
```

That’s 40 games, four per seed in each colour. Omit both `--candidate-model` and `--candidate-blend` to play the bundled model at 10%. Use `--rules friendlyFire,kamikaze` to pick a specific combination. Random rules can include ordinary chess.

Run timed matches one at a time. A win is worth one point. Stalemates and games that get down to just the two kings are worth half a point each. Divide by the number of games that finished. The benchmark stops at the third occurrence of a position or when it hits the move limit. Those games count as unfinished and drop out of the score. If none finish, the sweep prints `n/a` (`null` in JSON).

## The 24-game pilot

You can inspect the schedule without training anything. To play the games, follow [the training instructions](variant-results.md#repeat-the-experiment) through `make train-variants` first.

```sh
node scripts/match-pilot.js plan
node --max-old-space-size=464 --max-semi-space-size=16 scripts/match-pilot.js run
node scripts/match-pilot.js verify
node scripts/report-match-pilot.js > ml/experiments/normal-pilot-v2/report.json
```

Each of four openings gets six games. Variant Search plays both colours against each of the three versions of ML Hybrid. Each side gets 600 ms per move (Normal) and up to 60 moves, including the two opening moves each. The network supplies 10% of the hybrid's evaluation.

Both players get the history of the game, including the opening. During search, a position that would occur for the third time scores zero. This lets a player take a repetition when the alternatives look worse. If it happens on the board, the benchmark still records an unfinished game.

The runner saves each game in `ml/experiments/normal-pilot-v2/`. Run the same command again to resume after an interruption. It checks the code, Node version, schedule and model checksums before resuming. To start over, pass a new directory to the run, verification and report commands. You can still check the original run with `node scripts/match-pilot.js verify ml/experiments/normal-pilot-v1` if you have those logs.

Timed searches can pick different moves on a second run. Verification replays the saved moves and checks the results without running a search. The report includes those replays, the number of pairs that finished in both colours and a count of moves at each completed search depth.

## Continue the 13 games that ran out of moves

The two original pilots predate the draw for bare kings. To reproduce the extension, use the same six models and Node.js 20.19.0. You can skip playing the first 60 moves apiece. The runner reads the [saved replays](../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-repetition.json) directly from the repository.

```sh
node --max-old-space-size=464 --max-semi-space-size=16 scripts/match-pilot.js extend
node scripts/match-pilot.js verify ml/experiments/normal-pilot-v3
node scripts/report-match-pilot.js ml/experiments/normal-pilot-v3 > ml/experiments/normal-pilot-v3/report.json
```

Replaying the moves restores the position counts for both players. Nine checkmates and two repetitions carry over. One game ends in a draw at move 50, when the last two pieces other than the kings disappear. The other 12 continue from move 61 at Normal, up to 120 moves per player in total.

The report covers all 24 games. `extension.previouslyCapped` counts just the 13 that hit the original limit. The search depths in `extension.depths` cover only the new moves. Run the same command to resume an interrupted extension. The runner checks the original report, source, models and settings before using its checkpoints.

## Try the same openings with and without Wrap around

The earlier games used a different set of rules for each opening. Here I keep Kamikaze and Jump pawns on throughout. Each opening gets four games, with ML Hybrid playing each colour once with Wrap around (22) and once without it (18). All 16 games start fresh, with the rules-aware model trained with seed 55 supplying 10% of the hybrid’s evaluation.

Use the same [trained models](variant-results.md#repeat-the-experiment) as above. Both players get 600 ms per move and up to 120 moves apiece, including the opening. Run one game at a time. The first command resumes from the last completed game if interrupted.

```sh
node --max-old-space-size=464 --max-semi-space-size=16 scripts/match-pilot.js wrap ml/experiments/normal-wrap-sparse
node scripts/match-pilot.js verify ml/experiments/normal-wrap-sparse
node scripts/report-match-pilot.js ml/experiments/normal-wrap-sparse > ml/experiments/normal-wrap-sparse/report.json
```

I kept the [first run](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json) in `normal-wrap` and used a fresh directory for the [run after speeding up the network](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap-sparse.json). The runner checks the source before resuming, so it won't mix games from different builds.

The report counts colour pairs separately for each set of rules. For each game, `audit` lists any mates in one that either player missed and the turns when switching off Wrap around on that board would have turned check into mate. Half-move 1 is White’s first move. The audit skips the four prescribed half-moves.

The [older games](experiment-log.md#what-happened-to-the-13-unfinished-games) predate the change to how the search scores mate. You can still verify their saved moves. Playing the openings again uses the current search.

## Give both players three half-moves

At Normal, ML Hybrid and Variant Search each get 600 ms. To see what happens when they look equally far ahead, I turned off the clock and gave both players three half-moves on every turn. That’s my move, your reply and my next move.

The runner checks the openings, colours, rules, Node version and model checksums against the [16 Normal games](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json). You need the same six model files and Node.js 20.19.0. Only the rules-aware network from seed 55 plays. The earlier search logs are optional.

```sh
node --max-old-space-size=112 --max-semi-space-size=5 scripts/match-pilot.js depth3
node scripts/match-pilot.js verify ml/experiments/depth3-wrap
node scripts/report-match-pilot.js ml/experiments/depth3-wrap > ml/experiments/depth3-wrap/report.json
```

With the clock off, three games can run at a time. The runner saves each game as it finishes. Run the first command again to resume. Verification rejects any move where the engine fell back to the heuristic or finished at a different depth.

In the report, `vsNormal.transitions` counts how each result at Normal changed at depth three, from ML Hybrid’s side. `vsNormal.scoredInBoth` compares the scores for the openings, rules and colours that finished under both settings. A repetition or a game still going at move 120 drops out of both sides of that comparison.

## Time the network on the same boards

This uses the [16 saved games](../experiments/results/friendly-fire-kamikaze-v1/depth3-wrap.json) and `rules-55.json` from [the training run](variant-results.md#repeat-the-experiment). The runner checks the model against the checksum in the game report. You can skip playing the games again.

```sh
node --max-old-space-size=464 --max-semi-space-size=16 scripts/measure-overhead.js
node scripts/report-overhead.js > ml/experiments/overhead-depth3-sparse/report.json
```

Run this on an otherwise quiet machine. It times one search at a time and saves each position in `ml/experiments/overhead-depth3-sparse/`. Use the same command to resume. To take fresh timings, pass a new directory to both scripts and direct the output of the second command there too.

The [original measurements](../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json) used the full 842-element vector. The [second run](../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3-sparse.json) lists just the active inputs. In both reports `encode` times the representation used by the network in that run. You can compare the saved scores, moves, node counts and network calls with `node --test tests/measure-overhead.test.js` without training a model.

I measured two things separately.

1. **Scoring a position.** I took every turn after the four opening half-moves. I timed the handwritten evaluation with legal moves already available, the board encoder alone and the network including the encoder. I discarded two warm-up passes and used the median of six passes through all 1,521 turns.
2. **Choosing a move.** I divided each game after the opening into six equal parts and picked a turn near the middle of each. I alternated colours, so each game contributed three turns per side. I replayed each game up to that turn to restore the board and repetition counts.

On each of those 96 boards I ran Variant Search, the network at 0% and ML Hybrid at 10%. All three searched three half-moves deep without a clock. At 0% the engine still calls the network and discards its answer. I checked that the move, score and node count matched Variant Search. At 10% the network can change which branches the engine explores.

After a warm-up search in each mode, I timed each mode three times per board, rotating the order so each went first, second and last once. The report keeps the raw milliseconds. `medianRatio` takes the median of the 96 per-board time ratios. `totalRatio` adds the median times for all 96 boards first, then divides. The latter gives longer searches more weight.

## Compare search depth at Normal

How often does skipping the zeroes buy an extra half-move? I used the same 96 boards as above and put the 600 ms clock back on. Both versions run the current search with the same weights and game history. Only the function that evaluates the network changes.

To repeat this with Node.js 20.19.0, use the same `rules-55.json` as above. Extract the four files needed to load the original evaluator once, from the commit just before the speedup. The script checks the sources and weights against the saved checksums and compares both predictions on all 1,521 positions before starting the clock.

```sh
mkdir -p ml/experiments/full-vector
git archive b4c7e5f src/engine.js src/computer-engines.js src/position-encoder.js src/move-encoder.js \
  | tar -x -k -C ml/experiments/full-vector
node --max-old-space-size=464 --max-semi-space-size=16 scripts/measure-normal-depth.js > ml/experiments/normal-depth.json
```

Run the last command on a quiet machine. After one warm-up each, both versions get three attempts per board. They take turns going first. The [report](../experiments/results/friendly-fire-kamikaze-v1/normal-depth.json) keeps all 576 searches. For each board I compare the median completed depth and the move chosen at that depth. `variedDepth` counts boards where one version reached different depths across its three attempts.

Normal aims for 600 ms. The [search](../src/computer-engines.js) picks a fallback move before starting the timer and checks the clock every 128 nodes. The elapsed time in `ms` includes that setup and can exceed 600 ms.

I also went back to the first move that changed in each pair of [timed games](experiment-log.md#what-did-the-hybrid-do-with-the-extra-time).

```sh
node --max-old-space-size=464 --max-semi-space-size=16 scripts/measure-normal-depth.js --replay > ml/experiments/normal-first-changes.json
```

This rebuilds the shared history up to each of the 15 changes. With the clock off it checks that depths one and two reproduce the two moves, then records both scores at each depth. It repeats the timed comparison on the 14 positions where ML Hybrid made the choice. I keep [those results](../experiments/results/friendly-fire-kamikaze-v1/normal-first-changes.json) separate because I picked these positions after seeing the games.

You can check the archived games and timings without model files or the old source using `node --test tests/match-pilot.test.js tests/normal-depth.test.js`.

## Repeat the same games at Normal

I kept the four openings from the [Wrap around comparison](#try-the-same-openings-with-and-without-wrap-around) and picked four more before playing any games.

| Original | Added |
| --- | --- |
| 1. c4 e5 2. Nc3 Nf6 | 1. b3 e5 2. Bb2 Nc6 |
| 1. Nf3 d5 2. g3 Nc6 | 1. f4 d5 2. Nf3 Nf6 |
| 1. d4 Nf6 2. Nf3 g6 | 1. g3 d5 2. Bg2 e5 |
| 1. e4 c5 2. Nf3 d6 | 1. Nc3 d5 2. e4 d4 |

Each opening gets four games per round. I switch Wrap around on and off and give ML Hybrid each colour. Kamikaze and Jump pawns stay on. That makes 32 starts. I play each from scratch in three rounds, rotating the order. No games carry over from earlier runs.

Use the [same six trained models](variant-results.md#repeat-the-experiment). Only the rules-aware network from seed 55 plays. It supplies 10% of the hybrid’s evaluation. Both players get Normal’s 600 ms per move, the game history and up to 120 moves apiece.

```sh
node --max-old-space-size=464 --max-semi-space-size=16 scripts/match-pilot.js repeat
node scripts/match-pilot.js verify ml/experiments/normal-repeat
node scripts/report-match-pilot.js ml/experiments/normal-repeat > ml/experiments/normal-repeat/report.json
node scripts/repeat-analysis.js ml/experiments/normal-repeat/report.json
```

The runner plays one game at a time. I used Node.js 20.19.0 on an M1 Pro. The games took about 63 minutes. The first command saves each game and resumes after an interruption. Verification replays the moves without searching. The last command restores each position where the three games first diverged. It turns off the clock and checks each choice at the depth recorded in that round.

In the [saved report](../experiments/results/friendly-fire-kamikaze-v1/normal-repeat.json), `searchDepths` has one digit per turn after the prescribed opening. The matching `elapsedMs` entries include setup time, rounded to the nearest millisecond. In `variation.starts`, `first.ply` counts from White’s first move, including the opening. I only compare depths up to and including the first difference, while the board and its history are identical across rounds.

`variation.matchedRounds` counts only the starts that scored in all three rounds. Each start also gives three comparisons between rounds (1 vs 2, 1 vs 3, 2 vs 3). These share games. In `variation.comparisons`, `bothScored` counts comparisons where both games ended in checkmate, stalemate or bare kings. A win becoming a draw counts as a changed score. Only a win becoming a loss or vice versa counts towards `oppositeWinners`. Repetitions and move limits stay unscored.

## Play the eight unseen variants

The [training split](variant-dataset.md) left out every game with both Friendly fire and Kamikaze. I took the eight openings above and played each under all eight of those combinations. For each opening and variant I gave the hybrid White and Black against Variant Search, then compared two ways of using the same weights.

* `rules` gives the network the five rule flags.
* `masked` sets those five inputs to zero at every evaluation. The engine still generates moves, checks for mate and scores the board under the real rules.

That gives 128 starts and 256 games. Both players search exactly two half-moves, with no clock and a limit of 120 moves apiece. The rules-aware network from seed 55 supplies 10% of the hybrid’s evaluation. The [separately trained networks](variant-results.md) with no rule inputs sit this one out.

Use the same [trained models](variant-results.md#repeat-the-experiment) as above. The first command plays up to three games at a time and saves each as it finishes. Run it again to resume. Verification replays the moves, checks the outcome and rejects a search that used the fallback or stopped at another depth.

```sh
node --max-old-space-size=112 --max-semi-space-size=5 scripts/match-pilot.js unseen
node scripts/match-pilot.js verify ml/experiments/unseen-depth2
node scripts/report-match-pilot.js ml/experiments/unseen-depth2 > ml/experiments/unseen-depth2/report.json
node scripts/unseen-analysis.js ml/experiments/unseen-depth2/report.json > ml/experiments/unseen-depth2/choices.jsonl
```

The last command checks the first move that differed in each pair. It restores the shared game history, runs the two searches again and prints [both moves’ scores under both settings](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2-choices.jsonl). With the models on disk, `node scripts/unseen-analysis.js` runs the same check on the [saved games](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json). Without the models, `node --test tests/match-pilot.test.js` verifies the replays and recomputes the results from the archive.

In the report, `inputComparison.matched` compares the hybrid’s scores on starts that finished both ways. A win scores one, a draw half and a loss zero. Repetitions and move limits stay unscored. `difference` is the mean score with the flags minus the mean with the flags masked. `bothColours` goes one step further and requires all four games for an opening and variant to finish.

I resample the eight openings with replacement 10,000 times. Each draw keeps both colours, both input settings and all variants for that opening together. I recalculate the matched difference for each sample with at least one scored pair and take the middle 95%. This measures sensitivity to the choice of opening with the same model and variants. In `byOpening`, `differenceWithout` gives the matched difference with just that opening left out.

## Test a friendly capture

The [128 pairs](../experiments/friendly-fire-tactics.json) are composed positions. I started with a rook behind its own pawn, an enemy king on the same file and a piece that could take the pawn. I tried different placements of the remaining pieces, keeping the ones where moving one enemy piece switched the solution. I used the mate sequences to pick the pairs. The networks had no say in which ones made the cut.

Each pair lists the common pieces, then the square and piece to add when the capture wins (`win`) or loses (`loss`). For instance, `brd1` puts a black rook on d1. Both boards use the same side to move, rules and two candidate moves. There’s no castling or en passant at the start. Each of the eight held-out variants has eight pairs where the king changes squares and eight where a rook does. I rotated alternate pairs and swapped colours, so each player gets half the problems.

I missed something in the first pass. Under Kamikaze a game starts with 32 pieces and loses two at a time. I’d given 72 pairs an odd number. I added the same enemy pawn to both boards in each of those pairs and reran the proofs. Two of those pawns needed a different file. A pawn can’t get past an opposing pawn on its file, since any pawn that captures disappears. The verifier checks both conditions now. I haven’t reconstructed complete games leading to these positions.

To [check the solutions](../scripts/tactical-positions.js) and recalculate the totals from the [saved scores](../experiments/results/friendly-fire-kamikaze-v1/tactics.json), all you need is Node.

```sh
node --test tests/tactical-positions.test.js
```

To run the [evaluation](../scripts/evaluate-tactics.js) from scratch, use the [unpacked dataset and trained models](variant-results.md#repeat-the-experiment) from the previous experiment.

```sh
node --max-old-space-size=112 --max-semi-space-size=5 scripts/evaluate-tactics.js > ml/experiments/tactics.json
```

The script checks all 256 starting positions and 512 resulting boards for duplicates and overlap with training or validation. It compares the piece planes from the side to move, ignoring rule flags. It verifies the archived weight checksums before inference.

* `proof.replies` gives a mating move for each defence after the solution. The verifier also tries every other first move, including underpromotions, and rejects any second mate in one or two. `punishment` gives an immediate mate after the wrong choice, if one exists. Every losing friendly capture has one.
* `staticScores` lists the score after taking the pawn first, then the score after the alternative. Higher is better for the original player. `rules55` and `masked55` use the same weights. `blind55` was trained without the flags. A tie gets no credit. `both` requires the right choice on both boards.
* `higherAfterWinningCapture` compares the two positions after the same capture. `betterMargin` counts pairs where the capture gained ground on the alternative when it worked. These are weaker tests than actually switching moves.
* `played` records the move each two-ply engine selected from **all** legal moves. `changed` counts changes in the network’s two-move preference for seed 55. `changedMove` counts changes in the hybrid’s actual move.

## Other experiments

These use the teacher-labelled `ml/datasets/selfplay.jsonl` from the two batches above.

| Prediction | Prepare the data | Train |
| --- | --- | --- |
| Teacher’s preferred move | `make export-policy-dataset` | `make train-policy-torch` |
| Distribution over legal moves | `make export-policy-distill-dataset` | `make train-policy-distill-torch` |
| Score difference from the best move | Run the distribution export, then `make export-candidate-score-dataset` | Use the value trainer with the candidate files below |
| Which of two moves to prefer | Run the distribution export, then `make export-pairwise-policy-dataset` | `make train-policy-pairwise-torch` |

```sh
./.venv/bin/python scripts/train-value-model-torch.py --model mlp \
  --train ml/datasets/candidate-score-train.jsonl \
  --validation ml/datasets/candidate-score-validation.jsonl \
  --output ml/models/candidate-score.json --checkpoint-output ml/models/candidate-score.pt \
  --report ml/reports/candidate-score.json
```

For the [hard-position experiments](experiment-log.md), I narrowed the set to positions where the teacher disagreed with the player. This replaces the default distribution files. Run the candidate or pairwise export again to use the new selection.

```sh
node scripts/export-policy-distill-dataset.js --teacher-model assets/models/variant-ml-hybrid-v1.json \
  --teacher-blend 0.10 --only-disagreements true --min-teacher-gap 40 --candidate-top-k 6
```
