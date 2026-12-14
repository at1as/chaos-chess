# Can I teach the network two rules separately?

I’d like to know whether it can play [Friendly fire and Kamikaze together](https://www.jasonwillems.com/chaos-chess/?play=3.f1e2). That’s an opening in which White manages to lose a bishop and a pawn before Black has taken a turn.

There’s a small catch. If I leave that one variant out of training, I can still give the game away seven other ways. Add Wrap around and the bishop still disappears.

The [first experiment](../experiments/friendly-fire-kamikaze.json) leaves out **all eight** combinations containing both rules. The other 23 go into training. I’ve left ordinary chess out altogether.

## See which games we’re going to play

Run these commands from the repo root with Node.js 20 or newer.

```sh
make dataset-plan
make dataset-smoke
node scripts/variant-dataset.js verify --smoke
```

The plan prints the settings and the variant numbers. The short run plays 154 six-ply games, two per variant in each applicable split. It checks the files with a one-ply teacher and a separate seed. It’s useful for finding bugs. I wouldn’t train a serious opponent on it.

The short run goes in `ml/experiments/friendly-fire-kamikaze-smoke/`. The full run has its own directory and the following budget.

| File | Variants | Games per variant | Total | Purpose |
| --- | ---: | ---: | ---: | --- |
| `train.jsonl` | 23 | 100 | 2,300 | Fit the weights |
| `validation.jsonl` | 23 | 10 | 230 | Choose the model and settings |
| `familiar.jsonl` | 23 | 10 | 230 | Test on new games under familiar rules |
| `unseen.jsonl` | 8 | 10 | 80 | Test on combinations the network never saw |

I’ll leave both test sets alone until I’ve picked the model. The familiar set gives me a comparison. If the network does badly on both sets, I’d have a hard time blaming the new rules.

The numbers in the [game links](../src/challenges.js) add up. Friendly fire is 1, Kamikaze 2, Wrap around 4, Two-way pawns 8 and Jump pawns 16. The eight unseen variants are **3, 7, 11, 15, 19, 23, 27 and 31**.

## Generate the full dataset

```sh
node scripts/variant-dataset.js build
node scripts/variant-dataset.js verify
```

The full run can take hours. To stop, press Ctrl+C. Run the same build command again to pick up from the last complete game. Each game has its own seed. I can replay game 93 without having to play the first 92.

- The first four half-moves are random legal moves. I skip those positions when exporting. Otherwise I’d have 2,840 examples of the starting position.
- Variant Search plays the one-ply heuristic in 80% of the games and a random opponent in the rest. Each opponent plays both colours equally often. Each game gets a fresh opening.
- The game ends at checkmate, stalemate or 44 half-moves. That leaves at most 40 labelled positions per game, or 113,600 before filtering.
- The teacher searches two half-moves with the clock switched off. When Variant Search makes a move I already have that score. On the opponent’s turn I run the same search separately.
- Each example has [842 inputs](ai-architecture.md#what-the-network-sees) from the perspective of the player to move. The target is `tanh(teacherScore / 600)`. I’ve left the game result out of the target this time. Reaching the move limit tells me very little about who’s winning.

To try another pair, copy the JSON config, change `holdout` and pass `--config path/to/config.json` to the plan, build and verify commands. Any two of `friendlyFire`, `kamikaze`, `wrapAround`, `doubleDirectionPawns` and `jumpPawns` work. The list of opponents cycles once per pair of games. Repeated names set the proportions.

## Can the same position turn up twice?

In the [original experiment](experiment-log.md#a-correction-to-the-may-results), 141 of the 281 validation examples had already turned up in training. Even assigning whole games to different files wouldn’t have fixed it. Two games can start with the same moves.

The [generator](../scripts/variant-experiment.js) assigns each game to one file **before** playing it. It goes through training first, then validation, then the familiar and unseen tests. A later file can never change which examples made it into training.

The counts in `manifest.json` show what survived, by file and variant. Each position falls into one category.

| Count | What happened |
| --- | --- |
| `kept` | The position went into the dataset. |
| `repeat` | The same 842 inputs already appeared in this file. |
| `inputOverlap` | The same inputs already appeared in an earlier file. |
| `otherRulesInTrain` | The same pieces appeared in training under different rules. |
| `boardOverlap` | Another match on the piece planes alone, including differences in castling or en passant rights. |

The last two checks use just the first 768 inputs, after rotating Black’s positions into the player’s perspective. This matters when I train the control network without the five rule switches. It could otherwise see identical boards in training and testing.

## Check a run

The [build script](../scripts/variant-dataset.js) writes `plan.json` before the first game. It records the config, Node version and a hash of the generator and engine code. If any of those change, choose a fresh directory with `--out` on both build and verify. The compressed games under `games/` let an interrupted run resume.

`games.jsonl` lists the players, game IDs, seeds, rules, results and moves. Take a row’s `source.gameId`, look it up there and append the `replay` value to `?replay=` in the game URL. The position at `source.ply` is the one the teacher evaluated before that move.

Verification reconstructs the retained positions from the moves, checks their inputs and target calculation, and checks for overlapping positions and missing variants. It also compares SHA-256 checksums for all five JSONL files. It doesn’t repeat the teacher search. The build writes `manifest.json` only after verification succeeds.

The four position files go straight into the [value trainer](../scripts/train-value-model-torch.py) using `--train` and `--validation` for the first two. The older `make export-dataset` command reshuffles positions and belongs to the [earlier experiments](training.md).
