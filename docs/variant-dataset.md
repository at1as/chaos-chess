# Can I teach the network two rules separately?

I’d like to know whether it can play [Friendly fire and Kamikaze together](https://www.jasonwillems.com/chaos-chess/?play=3.f1e2). That’s an opening in which White manages to lose a bishop and a pawn before Black has taken a turn.

There’s a small catch. If I leave that one variant out of training, I can still give the game away seven other ways. Add Wrap around and the bishop still disappears.

The [first experiment](../experiments/friendly-fire-kamikaze.json) leaves out **all eight** combinations containing both rules. The other 23 go into training. I’ve left ordinary chess out altogether.

## Use the games in this repo

I’ve included [the 2,840 games and their scored positions](../experiments/datasets/friendly-fire-kamikaze-v1.tar.gz). The archive takes up 7.76 MiB and expands to about 212 MiB. Run these commands from the repo root.

```sh
tar -xkzf experiments/datasets/friendly-fire-kamikaze-v1.tar.gz
shasum -a 256 -c experiments/friendly-fire-kamikaze.sha256
```

You should see seven files marked `OK` under `ml/experiments/friendly-fire-kamikaze/`. The `k` flag keeps tar from overwriting existing files. If you’ve already unpacked the archive or generated the data yourself, just run the checksum command.

For training, use `train.jsonl` and `validation.jsonl` directly. The positions are already split by game, so skip `make export-dataset`. The [replay check](#check-a-run) is optional and needs the same Node.js version I used. You can also [play the games from scratch](#generate-the-full-dataset) if you have half a day to spare.

## The first 2,840 games

On December 14, 2026, I finished generating **95,808 positions**. I used them to [compare networks trained with and without the rules](variant-results.md).

| File | Variants | Games | Positions kept | What I used it for |
| --- | ---: | ---: | ---: | --- |
| `train.jsonl` | 23 | 2,300 | 77,558 | Fit the weights |
| `validation.jsonl` | 23 | 230 | 7,905 | Choose the model and settings |
| `familiar.jsonl` | 23 | 230 | 7,855 | Test on new games under familiar rules |
| `unseen.jsonl` | 8 | 80 | 2,490 | Test on combinations the network never saw |
| **Total** | **31 distinct** | **2,840** | **95,808** | |

Of the 2,840 games, 1,238 ended in checkmate. I stopped the other 1,602 after 44 half-moves. I can still use those positions because I have a score from a two-ply search for each one. I don’t need to pretend the games ended in a draw.

After skipping the openings I had 97,357 labelled positions. I threw out 1,539 repeats within individual files and another 10 positions from `familiar.jsonl` where the pieces had turned up on the same squares in training under different rules. After filtering, no two files shared a board.

I picked each checkpoint on the validation set before scoring either test set. The familiar set gives me a comparison. If the network does badly on both sets, I’d have a hard time blaming the new rules.

The numbers in the [game links](../src/challenges.js) add up. Friendly fire is 1, Kamikaze 2, Wrap around 4, Two-way pawns 8 and Jump pawns 16. The eight unseen variants are **3, 7, 11, 15, 19, 23, 27 and 31**.

## How a pawn and a knight gave me the same position

In [one of the training games](https://www.jasonwillems.com/chaos-chess/?replay=14.g2g3.e7e6.g3g2.f8h2), White played g3 and then put the pawn back on g2. In [one of the test games](https://www.jasonwillems.com/chaos-chess/?replay=30.g1f3.e7e6.f3g1.f8h2), White did the same thing with the knight on g1.

Black played e6 both times, then sent the bishop off the left edge of the board to take the pawn on h2. Kamikaze took care of the bishop.

It’s White’s turn again. The only difference in the 842 inputs is the very last one. In the second game [Jump pawns](rules.md#jump-pawns) is switched on. When I hide the five rule inputs from the network, the two examples are identical. I kept the training example and dropped the other one.

## Try a short run

Run these commands from the repo root with Node.js 20 or newer.

```sh
make dataset-plan
make dataset-smoke
node scripts/variant-dataset.js verify --smoke
```

The plan prints the settings and the variant numbers. The short run plays 154 six-ply games, two per variant in each applicable split. It uses a one-ply teacher, a separate seed and its own directory under `ml/experiments/friendly-fire-kamikaze-smoke/`. It’s useful for finding bugs. I wouldn’t train a serious opponent on it.

## Generate the full dataset

If you unpacked the archive above, the build command will find the completed run and verify it. To play the games again, give **both** commands a fresh directory with `--out ml/experiments/repeat`.

```sh
node scripts/variant-dataset.js build
node scripts/variant-dataset.js verify
```

I used Node.js 20.19.0 on an M1 Pro. The first 46 games took 13 minutes. I reused those games and the remaining 2,794 took just under 12 hours including export and verification. The files and checkpoints took up 233 MiB.

To stop, press Ctrl+C. Run the same build command again to pick up from the last complete game. Each game has its own seed. I can replay game 93 without having to play the first 92.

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

The [build script](../scripts/variant-dataset.js) writes `plan.json` before the first game. It records the config, Node version and a hash of the generator and engine code. If any of those change, generate new games in a fresh directory with `--out` on both build and verify. The compressed games under `games/` let an interrupted run resume.

The published archive predates the change to how the search handles repetitions. You can still verify it with the original config and Node version. The script checks the plan and manifest against the published checksums before accepting the older engine hash. It can’t resume an interrupted build across engine versions.

`games.jsonl` lists the players, game IDs, seeds, rules, results and moves. Take a row’s `source.gameId`, look it up there and append the `replay` value to `?replay=` in the game URL. The position at `source.ply` is the one the teacher evaluated before that move.

Verification reconstructs the retained positions from the moves, checks their inputs and target calculation, and checks for overlapping positions and missing variants. It also compares SHA-256 checksums for all five JSONL files. It doesn’t repeat the teacher search. The build writes `manifest.json` only after verification succeeds.

To replay the positions in the archive, use Node.js 20.19.0 and run this from the repo root.

```sh
node scripts/variant-dataset.js verify
```

The [published checksums](../experiments/friendly-fire-kamikaze.sha256) cover the five JSONL files, the plan and the manifest. The archive leaves out the per-game checkpoints. You only need those to resume an interrupted build.
