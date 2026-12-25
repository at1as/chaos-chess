"""Train Rule-Conditioned FiLM vs Concat vs Blind with a Rule-Contrastive Delta Loss.

Every board in the dataset is scored under 4 different rule masks at depth 4+Q.
By adding a pairwise rule-delta loss on the same board:
    L = MSE(pred(x, r), y(x, r)) + LAMBDA_DELTA * MSE(pred(x, r_i) - pred(x, r_j), y(x, r_i) - y(x, r_j))
the gradient directly teaches the FiLM modulation layers how each rule shifts
piece values and tactics—something a blind network is provably unable to represent.
"""

import copy
import json
import math
from pathlib import Path

import numpy as np
import torch
from torch import nn


ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "ml/experiments/contrastive-film-v1"
ASSET_OUT = ROOT / "assets/models/variant-film-v1.json"
REPORT_OUT = ROOT / "ml/reports/contrastive-film-v1-eval.json"

BOARD_INPUTS = 837
RULE_INPUTS = 5
TOTAL_INPUTS = 842
HIDDEN = 64
RULE_HIDDEN = 16
EPOCHS = 35
BATCH_BOARDS = 64  # 64 boards * 4 masks = 256 positions per batch
LR = 0.0012
DECAY = 0.0008
LAMBDA_DELTA = 3.0


def mask_to_flags(mask):
    return [(mask >> b) & 1 for b in range(5)]


def load_grouped_split(path):
    """Returns (x_board [N, 837], r_flags [N, 4, 5], y [N, 4], masks [N, 4])."""
    rows = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
    # Keep rows with exactly 4 scored masks for clean vectorized pairwise deltas
    rows = [r for r in rows if len(r["entries"]) == 4]
    n = len(rows)
    xb = np.zeros((n, BOARD_INPUTS), dtype=np.uint8)
    rf = np.zeros((n, 4, RULE_INPUTS), dtype=np.float32)
    y = np.zeros((n, 4), dtype=np.float32)
    masks = np.zeros((n, 4), dtype=np.int32)
    for i, row in enumerate(rows):
        for idx in row["boardActive"]:
            xb[i, idx] = 1
        for k, entry in enumerate(row["entries"]):
            rf[i, k] = mask_to_flags(entry["mask"])
            y[i, k] = entry["target"]
            masks[i, k] = entry["mask"]
    return torch.from_numpy(xb), torch.from_numpy(rf), torch.from_numpy(y), masks


class FilmValueNet(nn.Module):
    def __init__(self, board_dim=BOARD_INPUTS, rule_dim=RULE_INPUTS, hidden=HIDDEN, rule_hidden=RULE_HIDDEN):
        super().__init__()
        self.fc1 = nn.Linear(board_dim, hidden)
        self.fc2 = nn.Linear(hidden, hidden)
        self.out = nn.Linear(hidden, 1)

        self.rule_fc1 = nn.Linear(rule_dim, rule_hidden)
        self.rule_fc2 = nn.Linear(rule_hidden, 4 * hidden)
        nn.init.zeros_(self.rule_fc2.weight)
        nn.init.zeros_(self.rule_fc2.bias)

    def forward_grouped(self, xb, rf):
        # xb: [B, 837], rf: [B, K, 5] -> pred: [B, K]
        h_raw = self.fc1(xb).unsqueeze(1)  # [B, 1, H]
        film = 0.25 * torch.tanh(self.rule_fc2(torch.tanh(self.rule_fc1(rf))))  # [B, K, 4H]
        dg1, b1, dg2, b2 = film.chunk(4, dim=-1)
        h1 = torch.tanh(h_raw * (1.0 + dg1) + b1)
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
    def __init__(self, blind=False):
        super().__init__()
        self.blind = blind
        self.fc1 = nn.Linear(TOTAL_INPUTS, HIDDEN)
        self.fc2 = nn.Linear(HIDDEN, HIDDEN)
        self.out = nn.Linear(HIDDEN, 1)

    def forward_grouped(self, xb, rf):
        B, K, _ = rf.shape
        xb_exp = xb.unsqueeze(1).expand(B, K, BOARD_INPUTS)
        r_in = torch.zeros_like(rf) if self.blind else rf
        x = torch.cat([xb_exp, r_in], dim=-1)
        h1 = torch.tanh(self.fc1(x))
        h2 = torch.tanh(self.fc2(h1)) + h1
        return self.out(h2).squeeze(-1)


def contrastive_loss(pred, y, lam=LAMBDA_DELTA):
    abs_loss = nn.functional.mse_loss(pred, y)
    # All 6 unordered pairs among K=4 masks on the exact same board
    diff_pred = pred.unsqueeze(2) - pred.unsqueeze(1)  # [B, 4, 4]
    diff_y = y.unsqueeze(2) - y.unsqueeze(1)
    delta_loss = nn.functional.mse_loss(diff_pred, diff_y)
    return abs_loss + lam * delta_loss


@torch.no_grad()
def evaluate_split(model, split):
    model.eval()
    xb, rf, y, masks = split
    preds = []
    for s in range(0, len(xb), BATCH_BOARDS):
        p = model.forward_grouped(xb[s:s + BATCH_BOARDS].float(), rf[s:s + BATCH_BOARDS]).clamp(-0.995, 0.995)
        preds.append(p)
    pred = torch.cat(preds, dim=0)

    abs_rmse = math.sqrt(nn.functional.mse_loss(pred, y).item())

    # Rule-delta metrics across all pairs (i < j) on the same board
    idx_i, idx_j = torch.triu_indices(4, 4, offset=1)
    dp = pred[:, idx_i] - pred[:, idx_j]
    dy = y[:, idx_i] - y[:, idx_j]
    delta_rmse = math.sqrt(nn.functional.mse_loss(dp, dy).item())

    # Sign accuracy on meaningful rule shifts (|dy| >= 0.08, ~50 centipawns)
    sig = dy.abs() >= 0.08
    sign_acc = float(((dp[sig] * dy[sig]) > 0).float().mean().item()) if sig.any() else 0.0

    # Also measure specifically on the unseen FF+Kamikaze slots (columns 2 & 3 in test-unseen)
    unseen_col_rmse = math.sqrt(nn.functional.mse_loss(pred[:, 2:], y[:, 2:]).item())

    return {
        "rmse": abs_rmse,
        "unseenColsRmse": unseen_col_rmse,
        "deltaRmse": delta_rmse,
        "deltaSignAcc": sign_acc,
        "significantPairs": int(sig.sum().item()),
    }


def train_model(model, train_split, val_split, seed, lam=LAMBDA_DELTA):
    torch.manual_seed(seed)
    opt = torch.optim.AdamW(model.parameters(), lr=LR, weight_decay=DECAY)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=EPOCHS)
    order = torch.Generator().manual_seed(seed)
    xb, rf, y, _ = train_split

    best_score = math.inf
    best_state = None
    best_epoch = 0

    for epoch in range(1, EPOCHS + 1):
        model.train()
        for idx in torch.randperm(len(xb), generator=order).split(BATCH_BOARDS):
            opt.zero_grad(set_to_none=True)
            pred = model.forward_grouped(xb[idx].float(), rf[idx])
            loss = contrastive_loss(pred, y[idx], lam=lam)
            loss.backward()
            opt.step()
        sched.step()

        metrics = evaluate_split(model, val_split)
        # Select best checkpoint on combined validation objective
        score = metrics["rmse"] + metrics["deltaRmse"]
        if score < best_score:
            best_score = score
            best_epoch = epoch
            best_state = copy.deepcopy(model.state_dict())

    model.load_state_dict(best_state)
    return model, best_epoch


def main():
    torch.set_num_threads(2)
    train_split = load_grouped_split(DATA / "train.jsonl")
    val_split = load_grouped_split(DATA / "val.jsonl")
    fam_split = load_grouped_split(DATA / "test-familiar.jsonl")
    unseen_split = load_grouped_split(DATA / "test-unseen.jsonl")

    print(
        f"Loaded boards (x4 masks each): train={len(train_split[0])}, val={len(val_split[0])}, "
        f"familiar={len(fam_split[0])}, unseen={len(unseen_split[0])}"
    )

    configs = [
        ("film-contrastive", lambda: FilmValueNet(), LAMBDA_DELTA),
        ("film-mse-only", lambda: FilmValueNet(), 0.0),
        ("concat-contrastive", lambda: ConcatResNet(blind=False), LAMBDA_DELTA),
        ("blind", lambda: ConcatResNet(blind=True), 0.0),
    ]

    summary = {}
    best_film_model = None
    best_film_obj = math.inf

    for name, factory, lam in configs:
        fam_list, unseen_list = [], []
        for seed in (42, 43, 44):
            torch.manual_seed(seed)
            m = factory()
            m, ep = train_model(m, train_split, val_split, seed, lam=lam)
            fm = evaluate_split(m, fam_split)
            um = evaluate_split(m, unseen_split)
            fam_list.append(fm)
            unseen_list.append(um)
            print(
                f"  [{name:18s} s={seed} ep={ep:2d}] "
                f"fam: rmse={fm['rmse']:.4f} Δrmse={fm['deltaRmse']:.4f} Δacc={fm['deltaSignAcc']*100:5.1f}% | "
                f"unseen: rmse={um['unseenColsRmse']:.4f} Δrmse={um['deltaRmse']:.4f} Δacc={um['deltaSignAcc']*100:5.1f}%"
            )
            if name == "film-contrastive":
                vm = evaluate_split(m, val_split)
                obj = vm["rmse"] + vm["deltaRmse"]
                if obj < best_film_obj:
                    best_film_obj = obj
                    best_film_model = m

        summary[name] = {
            "familiar": {k: float(np.mean([x[k] for x in fam_list])) for k in fam_list[0]},
            "unseen": {k: float(np.mean([x[k] for x in unseen_list])) for k in unseen_list[0]},
        }

    print("\n=== 3-Seed Mean Comparison ===")
    print(f"{'Model':20s} | {'Fam RMSE':>8s} | {'Fam ΔRMSE':>9s} | {'Fam ΔAcc':>8s} | {'Unseen RMSE':>11s} | {'Unseen ΔRMSE':>12s} | {'Unseen ΔAcc':>11s}")
    print("-" * 96)
    for name, s in summary.items():
        f, u = s["familiar"], s["unseen"]
        print(
            f"{name:20s} | {f['rmse']:8.4f} | {f['deltaRmse']:9.4f} | {f['deltaSignAcc']*100:7.1f}% | "
            f"{u['unseenColsRmse']:11.4f} | {u['deltaRmse']:12.4f} | {u['deltaSignAcc']*100:10.1f}%"
        )

    ASSET_OUT.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "format": "chaos-chess-film-model-v1",
        "trainingConfig": {
            "featureEncoding": "canonical",
            "architecture": "film-res-v1",
            "objective": f"mse + {LAMBDA_DELTA}*rule_contrastive_delta_mse",
            "hiddenSize": HIDDEN,
            "ruleHiddenSize": RULE_HIDDEN,
            "epochs": EPOCHS,
        },
        "evaluation": summary,
        "model": best_film_model.export(),
    }
    ASSET_OUT.write_text(json.dumps(payload, separators=(",", ":")))
    REPORT_OUT.parent.mkdir(parents=True, exist_ok=True)
    REPORT_OUT.write_text(json.dumps(summary, indent=2) + "\n")
    print(f"\nExported contrastive FiLM model to {ASSET_OUT} ({ASSET_OUT.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
