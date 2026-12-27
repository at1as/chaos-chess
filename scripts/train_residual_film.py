"""Train a fast 1-layer Residual FiLM NNUE (837 -> 64 FiLM -> 1) on residual-over-static targets.

Key differences from v1:
1. Target is `tanh((depth4Q_score - static_score) / 350)` — pure strategic/tactical residual
   over exact static material evaluation. The network never wastes capacity re-learning
   material counting and never injects 200cp of material noise.
2. Single hidden layer (837 -> 64 -> 1): output head is only 64 multiply-adds (64x fewer ops
   than a 64x64 Layer 2!), enabling near-plain-search NPS in pure JavaScript.
3. Trained with MSE + pairwise rule-contrastive delta loss on identical boards across 4 masks.
"""

import copy
import json
import math
from pathlib import Path

import numpy as np
import torch
from torch import nn


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "ml/experiments/residual-film-v1"
ASSET_OUT = ROOT / "assets/models/variant-film-v1.json"
REPORT_OUT = ROOT / "ml/reports/residual-film-v1-eval.json"

BOARD_INPUTS = 837
RULE_INPUTS = 5
HIDDEN = 64
RULE_HIDDEN = 16
RESIDUAL_SCALE = 350.0
EPOCHS = 35
BATCH_BOARDS = 64
LR = 0.0012
DECAY = 0.001
LAMBDA_DELTA = 3.0


def mask_to_flags(mask):
    return [(mask >> b) & 1 for b in range(5)]


def load_split(path):
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    rows = [r for r in rows if len(r["entries"]) == 4]
    n = len(rows)
    xb = np.zeros((n, BOARD_INPUTS), dtype=np.uint8)
    rf = np.zeros((n, 4, RULE_INPUTS), dtype=np.float32)
    y = np.zeros((n, 4), dtype=np.float32)
    for i, row in enumerate(rows):
        for idx in row["boardActive"]:
            xb[i, idx] = 1
        for k, entry in enumerate(row["entries"]):
            rf[i, k] = mask_to_flags(entry["mask"])
            y[i, k] = entry["target"]
    return torch.from_numpy(xb), torch.from_numpy(rf), torch.from_numpy(y)


class ResidualFilmNet(nn.Module):
    """Single-hidden-layer FiLM Residual NNUE: 837 -> 64 (FiLM + tanh) -> 1."""

    def __init__(self, board_dim=BOARD_INPUTS, rule_dim=RULE_INPUTS, hidden=HIDDEN, rule_hidden=RULE_HIDDEN):
        super().__init__()
        self.fc1 = nn.Linear(board_dim, hidden)
        self.out = nn.Linear(hidden, 1)

        # Tiny rule hypernetwork: 5 -> 16 -> 2 * 64 (dgamma1, beta1)
        self.rule_fc1 = nn.Linear(rule_dim, rule_hidden)
        self.rule_fc2 = nn.Linear(rule_hidden, 2 * hidden)
        nn.init.zeros_(self.rule_fc2.weight)
        nn.init.zeros_(self.rule_fc2.bias)

    def forward_grouped(self, xb, rf):
        h_raw = self.fc1(xb).unsqueeze(1)  # [B, 1, H]
        film = 0.35 * torch.tanh(self.rule_fc2(torch.tanh(self.rule_fc1(rf))))  # [B, K, 2H]
        dg1, b1 = film.chunk(2, dim=-1)
        h1 = torch.tanh(h_raw * (1.0 + dg1) + b1)
        return self.out(h1).squeeze(-1)

    def export(self):
        return {
            "modelType": "film-residual-1l-v1",
            "boardInputs": BOARD_INPUTS,
            "ruleInputs": RULE_INPUTS,
            "hiddenSize": HIDDEN,
            "ruleHiddenSize": RULE_HIDDEN,
            "residualScale": RESIDUAL_SCALE,
            "filmScale": 0.35,
            "fc1Weights": self.fc1.weight.detach().tolist(),
            "fc1Biases": self.fc1.bias.detach().tolist(),
            "ruleFc1Weights": self.rule_fc1.weight.detach().tolist(),
            "ruleFc1Biases": self.rule_fc1.bias.detach().tolist(),
            "ruleFc2Weights": self.rule_fc2.weight.detach().tolist(),
            "ruleFc2Biases": self.rule_fc2.bias.detach().tolist(),
            "outputWeights": self.out.weight.detach().squeeze(0).tolist(),
            "outputBias": self.out.bias.detach().item(),
        }


def contrastive_loss(pred, y, lam=LAMBDA_DELTA):
    abs_loss = nn.functional.mse_loss(pred, y)
    dp = pred.unsqueeze(2) - pred.unsqueeze(1)
    dy = y.unsqueeze(2) - y.unsqueeze(1)
    return abs_loss + lam * nn.functional.mse_loss(dp, dy)


@torch.no_grad()
def eval_split(model, split):
    model.eval()
    xb, rf, y = split
    preds = []
    for s in range(0, len(xb), BATCH_BOARDS):
        p = model.forward_grouped(xb[s:s + BATCH_BOARDS].float(), rf[s:s + BATCH_BOARDS]).clamp(-0.995, 0.995)
        preds.append(p)
    pred = torch.cat(preds, dim=0)
    rmse = math.sqrt(nn.functional.mse_loss(pred, y).item())
    zero_rmse = math.sqrt(nn.functional.mse_loss(torch.zeros_like(y), y).item())
    idx_i, idx_j = torch.triu_indices(4, 4, offset=1)
    dp = pred[:, idx_i] - pred[:, idx_j]
    dy = y[:, idx_i] - y[:, idx_j]
    delta_rmse = math.sqrt(nn.functional.mse_loss(dp, dy).item())
    sig = dy.abs() >= 0.08
    sign_acc = float(((dp[sig] * dy[sig]) > 0).float().mean().item()) if sig.any() else 0.0
    return {"rmse": rmse, "zeroRmse": zero_rmse, "deltaRmse": delta_rmse, "deltaSignAcc": sign_acc}


def train_one(train_split, val_split, seed):
    torch.manual_seed(seed)
    model = ResidualFilmNet()
    opt = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=DECAY)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=EPOCHS)
    order = torch.Generator().manual_seed(seed)
    xb, rf, y = train_split
    best_obj = math.inf
    best_state = None
    best_ep = 0

    for ep in range(1, EPOCHS + 1):
        model.train()
        for idx in torch.randperm(len(xb), generator=order).split(BATCH_BOARDS):
            opt.zero_grad(set_to_none=True)
            pred = model.forward_grouped(xb[idx].float(), rf[idx])
            loss = contrastive_loss(pred, y[idx])
            loss.backward()
            opt.step()
        sched.step()
        m = eval_split(model, val_split)
        obj = m["rmse"] + m["deltaRmse"]
        if obj < best_obj:
            best_obj = obj
            best_ep = ep
            best_state = copy.deepcopy(model.state_dict())

    model.load_state_dict(best_state)
    return model, best_ep, best_obj


def main():
    torch.set_num_threads(2)
    train_split = load_split(DATA / "train.jsonl")
    val_split = load_split(DATA / "val.jsonl")
    fam_split = load_split(DATA / "test-familiar.jsonl")
    unseen_split = load_split(DATA / "test-unseen.jsonl")

    print(f"Loaded residual boards (x4 masks): train={len(train_split[0])}, val={len(val_split[0])}, fam={len(fam_split[0])}, unseen={len(unseen_split[0])}")

    best_model = None
    best_val = math.inf
    fam_res, unseen_res = [], []

    for seed in (42, 43, 44):
        model, ep, val_obj = train_one(train_split, val_split, seed)
        fm = eval_split(model, fam_split)
        um = eval_split(model, unseen_split)
        fam_res.append(fm)
        unseen_res.append(um)
        print(
            f"  [residual-film-1L s={seed} ep={ep:2d}] "
            f"fam: rmse={fm['rmse']:.4f} (zero={fm['zeroRmse']:.4f}) Δacc={fm['deltaSignAcc']*100:5.1f}% | "
            f"unseen: rmse={um['rmse']:.4f} (zero={um['zeroRmse']:.4f}) Δacc={um['deltaSignAcc']*100:5.1f}%"
        )
        if val_obj < best_val:
            best_val = val_obj
            best_model = model

    summary = {
        "familiar": {k: float(np.mean([x[k] for x in fam_res])) for k in fam_res[0]},
        "unseen": {k: float(np.mean([x[k] for x in unseen_res])) for k in unseen_res[0]},
    }
    print("\n=== 3-Seed Mean (1-Layer Residual FiLM NNUE) ===")
    print(f"  Familiar: RMSE={summary['familiar']['rmse']:.4f} (vs zero={summary['familiar']['zeroRmse']:.4f}) | ΔAcc={summary['familiar']['deltaSignAcc']*100:.1f}%")
    print(f"  Unseen:   RMSE={summary['unseen']['rmse']:.4f} (vs zero={summary['unseen']['zeroRmse']:.4f}) | ΔAcc={summary['unseen']['deltaSignAcc']*100:.1f}%")

    payload = {
        "format": "chaos-chess-film-residual-v1",
        "trainingConfig": {
            "featureEncoding": "canonical",
            "architecture": "film-residual-1l-v1",
            "objective": f"residual_mse + {LAMBDA_DELTA}*rule_contrastive_delta_mse",
            "residualScale": RESIDUAL_SCALE,
            "hiddenSize": HIDDEN,
            "ruleHiddenSize": RULE_HIDDEN,
            "epochs": EPOCHS,
        },
        "evaluation": summary,
        "model": best_model.export(),
    }
    ASSET_OUT.write_text(json.dumps(payload, separators=(",", ":")))
    REPORT_OUT.parent.mkdir(parents=True, exist_ok=True)
    REPORT_OUT.write_text(json.dumps(summary, indent=2) + "\n")
    print(f"\nExported 1-layer Residual FiLM NNUE to {ASSET_OUT} ({ASSET_OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
