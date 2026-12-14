# Training and benchmarking

For the experiment on unseen rule combinations, [unpack the games included in the repo](variant-dataset.md#use-the-games-in-this-repo). Pass `ml/experiments/friendly-fire-kamikaze/train.jsonl` and `ml/experiments/friendly-fire-kamikaze/validation.jsonl` to the value trainer with `--train` and `--validation`. Save `familiar.jsonl` and `unseen.jsonl` for testing.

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

Run timed matches one at a time. The sweep counts stalemates and unfinished games separately but gives both half a point in the aggregate score. Check how many games finished before drawing any conclusions.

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
