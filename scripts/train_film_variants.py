"""Train and compare Rule-Conditioned FiLM vs Concat MLP vs Blind MLP on depth-4+Q self-play data."""

import copy
import json
import math
from pathlib import Path

import numpy as np
import torch
from torch import nn


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "ml/experiments/fast-film-v1"
ASSET_OUT = ROOT / "assets/models/variant-film-v1.json"
REPORT_OUT = ROOT / "ml/reports/variant-film-v1-eval.json"

BOARD_INPUTS = 837
RULE_INPUTS = 5
TOTAL_INPUTS = 842
HIDDEN = 64
RULE_HIDDEN = 16
EPOCHS = 30
BATCH = 256
LR = 0.001
DECAY = 0.001


def load_split(path):
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    n = len(rows)
    x = np.zeros((n, TOTAL_INPUTS), dtype=np.uint8)
    y = np.empty(n, dtype=np.float32)
    masks = np.empty(n, dtype=np.int32)
    for i, row in enumerate(rows):
        for idx in row["active"]:
            x[i, idx] = 1
        y[i] = row["target"]
        masks[i] = row["mask"]
    return torch.from_numpy(x), torch.from_numpy(y), masks


class FilmValueNet(nn.Module):
    """Rule-conditioned FiLM Residual Value Network.

    The 5 rule flags drive a tiny hypernetwork that generates multiplicative
    scale (gamma) and additive shift (beta) vectors for both hidden layers.
    At inference time in the browser, the rule hypernetwork runs ONCE per search
    (since rules are fixed for the game), so FiLM adds near-zero per-node cost.
    """

    def __init__(self, board_dim=BOARD_INPUTS, rule_dim=RULE_INPUTS, hidden=HIDDEN, rule_hidden=RULE_HIDDEN):
        super().__init__()
        self.fc1 = nn.Linear(board_dim, hidden)
        self.fc2 = nn.Linear(hidden, hidden)
        self.out = nn.Linear(hidden, 1)

        # Rule FiLM generator: 5 -> 32 -> 4 * 64 (dgamma1, beta1, dgamma2, beta2)
        self.rule_fc1 = nn.Linear(rule_dim, rule_hidden)
        self.rule_fc2 = nn.Linear(rule_hidden, 4 * hidden)
        # Initialize FiLM output near identity (gamma = 1, beta = 0)
        nn.init.zeros_(self.rule_fc2.weight)
        nn.init.zeros_(self.rule_fc2.bias)

    def forward(self, x):
        board = x[:, :BOARD_INPUTS]
        rules = x[:, BOARD_INPUTS:]

        film = 0.25 * torch.tanh(self.rule_fc2(torch.tanh(self.rule_fc1(rules))))
        dg1, b1, dg2, b2 = film.chunk(4, dim=-1)

        h1 = torch.tanh(self.fc1(board) * (1.0 + dg1) + b1)
        h2 = torch.tanh(self.fc2(h1) * (1.0 + dg2) + b2) + h1
        return self.out(h2).squeeze(-1)

    def export(self):
        return {
            "modelType": "film-res-v1",
            "boardInputs": BOARD_INPUTS,
            "ruleInputs": RULE_INPUTS,
            "hiddenSize": HIDDEN,
            "ruleHiddenSize": RULE_HIDDEN,
            "fc1Weights": self.fc1.weight.detach().tolist(),
            "fc1Biases": self.fc1.bias.detach().tolist(),
            "fc2Weights": self.fc2.weight.detach().tolist(),
            "fc2Biases": self.fc2.bias.detach().tolist(),
            "ruleFc1Weights": self.rule_fc1.weight.detach().tolist(),
            "ruleFc1Biases": self.rule_fc1.bias.detach().tolist(),
            "ruleFc2Weights": self.rule_fc2.weight.detach().tolist(),
            "ruleFc2Biases": self.rule_fc2.bias.detach().tolist(),
            "outputWeights": self.out.weight.detach().squeeze(0).tolist(),
            "outputBias": self.out.bias.detach().item(),
        }


class ConcatResNet(nn.Module):
    """Matched 2-layer Residual MLP with rule flags concatenated to inputs."""

    def __init__(self, blind=False):
        super().__init__()
        self.blind = blind
        self.fc1 = nn.Linear(TOTAL_INPUTS, HIDDEN)
        self.fc2 = nn.Linear(HIDDEN, HIDDEN)
        self.out = nn.Linear(HIDDEN, 1)

    def forward(self, x):
        if self.blind:
            x = x.clone()
            x[:, BOARD_INPUTS:] = 0
        h1 = torch.tanh(self.fc1(x))
        h2 = torch.tanh(self.fc2(h1)) + h1
        return self.out(h2).squeeze(-1)


@torch.no_grad()
def eval_rmse(model, split):
    model.eval()
    x, y, _ = split
    total = 0.0
    for s in range(0, len(y), BATCH):
        pred = model(x[s:s + BATCH].float()).clamp(-0.995, 0.995)
        total += (pred - y[s:s + BATCH]).square().sum().item()
    return math.sqrt(total / len(y))


def train_model(model, train_split, val_split, seed):
    torch.manual_seed(seed)
    film_params = []
    base_params = []
    for pname, param in model.named_parameters():
        if "rule_" in pname:
            film_params.append(param)
        else:
            base_params.append(param)
    param_groups = [{"params": base_params, "weight_decay": DECAY}]
    if film_params:
        param_groups.append({"params": film_params, "weight_decay": 0.02, "lr": LR * 0.5})
    opt = torch.optim.AdamW(param_groups, lr=LR)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=EPOCHS)
    order = torch.Generator().manual_seed(seed)
    x, y, _ = train_split
    best_rmse = math.inf
    best_state = None
    best_epoch = 0

    for epoch in range(1, EPOCHS + 1):
        model.train()
        for idx in torch.randperm(len(y), generator=order).split(BATCH):
            opt.zero_grad(set_to_none=True)
            pred = model(x[idx].float())
            loss = nn.functional.mse_loss(pred, y[idx])
            loss.backward()
            opt.step()
        sched.step()
        rmse = eval_rmse(model, val_split)
        if rmse < best_rmse:
            best_rmse = rmse
            best_epoch = epoch
            best_state = copy.deepcopy(model.state_dict())

    model.load_state_dict(best_state)
    return model, best_epoch, best_rmse


def main():
    torch.set_num_threads(2)
    train_split = load_split(DATA / "train.jsonl")
    val_split = load_split(DATA / "val.jsonl")
    fam_split = load_split(DATA / "test-familiar.jsonl")
    unseen_split = load_split(DATA / "test-unseen.jsonl")

    print(
        f"Loaded train={len(train_split[1])}, val={len(val_split[1])}, "
        f"familiar={len(fam_split[1])}, unseen(FF+K)={len(unseen_split[1])}"
    )

    results = {}
    best_film_model = None
    best_film_val = math.inf

    for name, factory in [
        ("film", lambda: FilmValueNet()),
        ("concat", lambda: ConcatResNet(blind=False)),
        ("blind", lambda: ConcatResNet(blind=True)),
    ]:
        fam_rmses = []
        unseen_rmses = []
        val_rmses = []
        for seed in (42, 43, 44):
            torch.manual_seed(seed)
            m = factory()
            m, ep, v_rmse = train_model(m, train_split, val_split, seed)
            f_rmse = eval_rmse(m, fam_split)
            u_rmse = eval_rmse(m, unseen_split)
            val_rmses.append(v_rmse)
            fam_rmses.append(f_rmse)
            unseen_rmses.append(u_rmse)
            print(f"  [{name:6s} seed={seed}] ep={ep:2d} val={v_rmse:.4f} fam={f_rmse:.4f} unseen={u_rmse:.4f}")
            if name == "film" and v_rmse < best_film_val:
                best_film_val = v_rmse
                best_film_model = m

        results[name] = {
            "valRmseMean": float(np.mean(val_rmses)),
            "familiarRmseMean": float(np.mean(fam_rmses)),
            "unseenRmseMean": float(np.mean(unseen_rmses)),
            "seeds": {"val": val_rmses, "familiar": fam_rmses, "unseen": unseen_rmses},
        }

    print("\n=== Summary (3-seed mean RMSE, lower is better) ===")
    for name, r in results.items():
        print(f"  {name:6s}: val={r['valRmseMean']:.4f} | familiar={r['familiarRmseMean']:.4f} | unseen(FF+K)={r['unseenRmseMean']:.4f}")

    # Export best FiLM model for browser & FastSearcher
    ASSET_OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "format": "chaos-chess-film-model-v1",
        "trainingConfig": {
            "featureEncoding": "canonical",
            "architecture": "film-res-v1",
            "hiddenSize": HIDDEN,
            "ruleHiddenSize": RULE_HIDDEN,
            "target": "0.70*tanh(depth4Q/600) + 0.30*outcome",
            "epochs": EPOCHS,
        },
        "evaluation": results,
        "model": best_film_model.export(),
    }
    ASSET_OUT.write_text(json.dumps(payload, separators=(",", ":")))
    REPORT_OUT.parent.mkdir(parents=True, exist_ok=True)
    REPORT_OUT.write_text(json.dumps(results, indent=2) + "\n")
    print(f"\nExported FiLM model to {ASSET_OUT} ({ASSET_OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
