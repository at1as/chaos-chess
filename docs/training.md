# Training and benchmarking

Use Node.js 20 or newer for the game scripts and Python 3 for the reference trainer. Run commands from the project root. The examples write to the default paths in `ml/`. Give each run a unique `--game-prefix` when combining datasets.

## Value model

```sh
make selfplay
make export-dataset
make train-value
make eval-value
```

For a policy dataset with teacher labels, generate the positions with a teacher first.

```sh
node scripts/selfplay.js --games 4 --rules random --white search --black heuristic --teacher search --teacher-move-time 400 --encoding canonical
```

The exporters split positions at random. Repeated positions can land in both partitions. A validation score here measures fit to these examples. To test a claim about new rules, reserve whole rule combinations before training.

Export train/validation policy datasets:

```bash
make export-policy-dataset
```

Export train/validation soft-policy distillation datasets:

```bash
make export-policy-distill-dataset
```

Both policy exporters can also mine harder states directly with flags like:

- `--min-teacher-gap 40`
- `--min-root-margin 40`

Export train/validation candidate-score datasets from teacher root scores:

```bash
make export-candidate-score-dataset
```

Export train/validation pairwise move-ranking datasets:

```bash
make export-pairwise-policy-dataset
```

Train a baseline value model:

```bash
make train-value
```

Install the Torch stack into a local virtualenv:

```bash
make setup-torch
```

Train with PyTorch:

```bash
make train-value-torch
```

Train a grouped policy-ordering model with PyTorch:

```bash
make train-policy-torch
```

Train a soft-policy distillation model with PyTorch:

```bash
make train-policy-distill-torch
```

Train a pairwise move-ranking model with PyTorch:

```bash
make train-policy-pairwise-torch
```

Evaluate a saved value model:

```bash
make eval-value
```

Run a benchmark:

```bash
make benchmark
```

To check the browser model and the benchmark scripts, play two short games with the engines switching sides.

```bash
make benchmark-sweep
```

These are the commands I use to run longer experiments.

```bash
node scripts/selfplay.js --games 40 --rules random --white search --black heuristic --teacher search --teacher-move-time 400 --encoding canonical
node scripts/export-dataset.js --input ml/datasets/selfplay.jsonl --search-weight 1 --outcome-weight 0
node scripts/export-policy-dataset.js --input ml/datasets/selfplay.jsonl --label-field teacher
node scripts/export-policy-distill-dataset.js --input ml/datasets/selfplay.jsonl --teacher-model assets/models/variant-ml-hybrid-v1.json --teacher-blend 0.10
node scripts/export-policy-distill-dataset.js --input ml/datasets/selfplay.jsonl --teacher-model assets/models/variant-ml-hybrid-v1.json --teacher-blend 0.10 --only-disagreements true --min-teacher-gap 40 --candidate-top-k 6
node scripts/export-candidate-score-dataset.js --train-input ml/datasets/policy-distill-train.jsonl --validation-input ml/datasets/policy-distill-validation.jsonl --score-field targetScoreDelta
node scripts/export-pairwise-policy-dataset.js --train-input ml/datasets/policy-distill-train.jsonl --validation-input ml/datasets/policy-distill-validation.jsonl --pair-mode best_vs_rest
python3 scripts/train-value-model.py --model linear --epochs 20
./.venv/bin/python scripts/train-value-model-torch.py --model mlp --hidden-size 64 --epochs 24
./.venv/bin/python scripts/train-value-model-torch.py --model dense --hidden-sizes 128,64 --epochs 20
./.venv/bin/python scripts/train-policy-model-torch.py --model mlp --hidden-size 256 --epochs 18
./.venv/bin/python scripts/train-policy-distill-torch.py --model mlp --hidden-size 256 --epochs 18
./.venv/bin/python scripts/train-policy-pairwise-torch.py --model mlp --hidden-size 256 --epochs 24
python3 scripts/eval-value-model.py --model ml/models/value-model.json
node scripts/benchmark.js --games 12 --rules random --white search --black heuristic
node scripts/benchmark-sweep.js --candidate hybrid --reference search --games-per-seed 8 --seeds s1,s2,s3
```

`make benchmark-sweep` is a short installation check. The CLI uses the browser model at 10% by default for the hybrid candidate. When passing a different value model, specify `--candidate-blend 0.10` to use the same weighting. Run timing comparisons sequentially. An unfinished game receives half a point for comparability with older results and is listed separately from a stalemate.

See the [experiment log](experiment-log.md) for earlier runs.
