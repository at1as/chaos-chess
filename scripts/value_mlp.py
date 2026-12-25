"""The single-hidden-layer value network used by the JavaScript engine."""

import torch
from torch import nn


class MlpValueNet(nn.Module):
    def __init__(self, input_size: int, hidden_size: int):
        super().__init__()
        self.hidden = nn.Linear(input_size, hidden_size)
        self.output = nn.Linear(hidden_size, 1)

    def forward(self, inputs):
        hidden = torch.tanh(self.hidden(inputs))
        return self.output(hidden).squeeze(-1)

    def export(self):
        return {
            "modelType": "mlp",
            "inputSize": self.hidden.in_features,
            "hiddenSize": self.hidden.out_features,
            "hiddenWeights": self.hidden.weight.detach().cpu().tolist(),
            "hiddenBiases": self.hidden.bias.detach().cpu().tolist(),
            "outputWeights": self.output.weight.detach().cpu().squeeze(0).tolist(),
            "outputBias": float(self.output.bias.detach().cpu().item())
        }
