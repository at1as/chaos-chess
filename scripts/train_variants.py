"""Fit matched value networks on the published Friendly fire / Kamikaze split."""

import argparse
import copy
import hashlib
import json
import math
import platform
from pathlib import Path

import numpy as np
import torch
from torch import nn

from value_mlp import MlpValueNet


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "ml/experiments/friendly-fire-kamikaze"
OUTPUT = DATA.with_name("friendly-fire-kamikaze-models")
CHECKSUMS = ROOT / "experiments/friendly-fire-kamikaze.sha256"
SEEDS = (53, 54, 55)
INPUTS = 842
FLAGS = 5
HIDDEN = 64
EPOCHS = 24
BATCH = 512
LR = 0.001
DECAY = 0.0003


def read_split(path, count, expected_sha):
    # Keep the binary inputs in one byte each. Only a minibatch needs floats.
    x = np.empty((count, INPUTS), dtype=np.uint8)
    y = np.empty(count, dtype=np.float32)
    digest = hashlib.sha256()
    n = 0
    with path.open("rb") as stream:
        for line in stream:
            digest.update(line)
            row = json.loads(line)
            if n >= count or len(row["features"]) != INPUTS or row["featureEncoding"] != "canonical":
                raise ValueError(f"Unexpected row {n + 1} in {path}")
            x[n] = row["features"]
            y[n] = row["targetValue"]
            n += 1
    if n != count or digest.hexdigest() != expected_sha:
        raise ValueError(f"Expected the published split in {path}. Check the dataset archive.")
    return torch.from_numpy(x), torch.from_numpy(y)


def load_training_data():
    hashes = {Path(name).name: sha for sha, name in
              (line.split() for line in CHECKSUMS.read_text().splitlines())}
    manifest = (DATA / "manifest.json").read_bytes()
    if hashlib.sha256(manifest).hexdigest() != hashes["manifest.json"]:
        raise ValueError("Expected the published Friendly fire / Kamikaze manifest.")
    splits = json.loads(manifest)["splits"]
    # Neither test file nor the game replays are opened by the trainer.
    return [read_split(DATA / f"{name}.jsonl", splits[name]["kept"], hashes[f"{name}.jsonl"])
            for name in ("train", "validation")]


def inputs(batch, blind):
    out = batch.float()
    if blind:
        out[:, -FLAGS:] = 0
    return out


@torch.no_grad()
def validation_mse(model, validation, blind):
    model.eval()
    x, y = validation
    total = 0.0
    for start in range(0, len(y), BATCH):
        # Match createValueModelEvaluator's clamp before it converts to engine scores.
        pred = model(inputs(x[start:start+BATCH], blind)).clamp(-0.995, 0.995)
        total += (pred - y[start:start+BATCH]).square().sum().item()
    return total / len(y)


def fit(train, validation, seed, blind, epochs=EPOCHS):
    torch.manual_seed(seed)
    model = MlpValueNet(INPUTS, HIDDEN)
    if blind:
        # The exported network must also ignore the flags when given a real board.
        with torch.no_grad():
            model.hidden.weight[:, -FLAGS:] = 0
    optimizer = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=DECAY)
    order = torch.Generator().manual_seed(seed)
    x, y = train
    best_mse = math.inf
    history = []
    for epoch in range(1, epochs + 1):
        model.train()
        for idx in torch.randperm(len(y), generator=order).split(BATCH):
            optimizer.zero_grad(set_to_none=True)
            pred = model(inputs(x[idx], blind))
            loss = nn.functional.mse_loss(pred, y[idx])
            loss.backward()
            optimizer.step()
        mse = validation_mse(model, validation, blind)
        if not math.isfinite(mse):
            raise ValueError("Non-finite validation loss")
        history.append(mse)
        if mse < best_mse:
            best_mse = mse
            best_epoch = epoch
            best_state = copy.deepcopy(model.state_dict())
    model.load_state_dict(best_state)
    return model, best_epoch, history


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=OUTPUT)
    args = parser.parse_args()
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    train, validation = load_training_data()
    print(f"{len(train[1])} training positions, {len(validation[1])} validation positions", flush=True)
    args.out.mkdir(parents=True, exist_ok=True)
    report = {
        "python": platform.python_version(), "torch": torch.__version__, "numpy": np.__version__,
        "dataset": hashlib.sha256(CHECKSUMS.read_bytes()).hexdigest(),
        "trainingMean": train[1].double().mean().item(), "runs": []
    }
    for seed in SEEDS:
        for mode in ("rules", "blind"):
            model, epoch, history = fit(train, validation, seed, mode == "blind")
            config = {
                "featureEncoding": "canonical", "hiddenSize": HIDDEN, "seed": seed,
                "mode": mode, "optimizer": "AdamW", "learningRate": LR, "weightDecay": DECAY,
                "batchSize": BATCH, "epochs": EPOCHS, "bestEpoch": epoch, "device": "cpu"
            }
            payload = {"format": "chaos-chess-value-model-v2-torch",
                       "trainingConfig": config, "model": model.export()}
            filename = f"{mode}-{seed}.json"
            data = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
            (args.out / filename).write_bytes(data)
            report["runs"].append({"file": filename, "sha256": hashlib.sha256(data).hexdigest(),
                                   "config": config, "validationMse": history})
            print(f"{mode} seed {seed} selected epoch {epoch}, validation RMSE "
                  f"{math.sqrt(history[epoch - 1]):.5f}", flush=True)
    (args.out / "training.json").write_text(json.dumps(report, allow_nan=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
