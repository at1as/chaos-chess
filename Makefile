.DEFAULT_GOAL := help

PORT ?= 8000
EXPERIMENT ?= experiments/friendly-fire-kamikaze.json

.PHONY: help serve test check selfplay benchmark benchmark-sweep export-dataset export-policy-dataset export-policy-distill-dataset export-candidate-score-dataset export-pairwise-policy-dataset train-value train-value-torch train-policy-torch train-policy-distill-torch train-policy-pairwise-torch eval-value setup-torch

help:
	@printf '%s\n' \
		'Available targets:' \
		'  make serve          Start a local web server on port $(PORT)' \
		'  make test           Test the rules, puzzles and AI' \
		'  make check          Check JavaScript and Python syntax' \
		'  make dataset-plan   Show the 2.0 holdout and game counts' \
		'  make dataset-smoke  Build and verify a short run of all 31 variants' \
		'  make train-variants Fit three pairs of networks on the bundled dataset' \
		'  make eval-variants  Score the saved models on familiar and unseen rules' \
		'  make test-training  Test the PyTorch training controls (.venv)' \
		'  make selfplay       Generate a small self-play dataset' \
		'  make export-dataset Build train/validation value datasets' \
		'  make export-policy-dataset Build train/validation policy datasets' \
		'  make export-policy-distill-dataset Build train/validation soft-policy datasets' \
		'  make export-candidate-score-dataset Build train/validation candidate-score datasets' \
		'  make export-pairwise-policy-dataset Build train/validation pairwise ranking datasets' \
		'  make train-value    Train the first value model' \
		'  make train-value-torch Train a PyTorch value model (.venv)' \
		'  make train-policy-torch Train a PyTorch policy model (.venv)' \
		'  make train-policy-distill-torch Train a PyTorch soft-policy model (.venv)' \
		'  make train-policy-pairwise-torch Train a PyTorch pairwise ranking model (.venv)' \
		'  make eval-value     Evaluate a saved value model' \
		'  make setup-torch    Install PyTorch deps into .venv' \
		'  make benchmark      Compare search and heuristic bots' \
		'  make benchmark-sweep Smoke-test the bundled model with both colors' \
		'' \
		'Optional variables:' \
		'  PORT=9000           Override the local server port'

serve:
	python3 -m http.server $(PORT)

test:
	npm test

check:
	@for file in src/*.js scripts/*.js tests/*.js; do node --check "$$file" || exit 1; done
	PYTHONPYCACHEPREFIX="$${TMPDIR:-/tmp}/chaos-chess-pycache" python3 -m py_compile scripts/*.py

.PHONY: dataset-plan dataset-smoke train-variants eval-variants test-training
dataset-plan:
	@node scripts/variant-dataset.js plan --config "$(EXPERIMENT)"

dataset-smoke:
	node scripts/variant-dataset.js build --config "$(EXPERIMENT)" --smoke

train-variants:
	./.venv/bin/python scripts/train_variants.py

eval-variants:
	node scripts/evaluate-variants.js

test-training:
	PYTHONPATH=scripts ./.venv/bin/python -m unittest discover -s tests -p 'test_train_variants.py'

selfplay:
	node scripts/selfplay.js

benchmark:
	node scripts/benchmark.js

benchmark-sweep:
	node scripts/benchmark-sweep.js --games-per-seed 1 --seeds smoke --rules friendlyFire --move-time 100 --max-plies 16

export-dataset:
	node scripts/export-dataset.js

export-policy-dataset:
	node scripts/export-policy-dataset.js

export-policy-distill-dataset:
	node scripts/export-policy-distill-dataset.js

export-candidate-score-dataset:
	node scripts/export-candidate-score-dataset.js --train-input ml/datasets/policy-distill-train.jsonl --validation-input ml/datasets/policy-distill-validation.jsonl

export-pairwise-policy-dataset:
	node scripts/export-pairwise-policy-dataset.js

train-value:
	python3 scripts/train-value-model.py

train-value-torch:
	./.venv/bin/python scripts/train-value-model-torch.py

train-policy-torch:
	./.venv/bin/python scripts/train-policy-model-torch.py

train-policy-distill-torch:
	./.venv/bin/python scripts/train-policy-distill-torch.py

train-policy-pairwise-torch:
	./.venv/bin/python scripts/train-policy-pairwise-torch.py

eval-value:
	python3 scripts/eval-value-model.py

setup-torch:
	test -d .venv || python3 -m venv .venv
	./.venv/bin/python -m pip install -r requirements-torch.txt
