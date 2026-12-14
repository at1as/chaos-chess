# Does it help to tell the network the rules?

[Here’s the first position in the unseen test set.](https://www.jasonwillems.com/chaos-chess/?replay=3.c2c4.g8e7.d1e2.f8c5) Black has taken his own pawn with a knight. White has gone one better and used the queen. With Kamikaze switched on, neither piece survived the capture.

I’d taught the network to score positions where you can take your own pieces, and positions where you lose whatever you capture with. I’d kept [every combination of the two](variant-dataset.md) out of training. Could it work out how badly White was doing?

My search gave White **−0.584** after looking ahead two half-moves. The first network gave White −0.463. My old handwritten evaluation managed −0.579 without looking ahead at all.

## What happened over 310 games

I measured the root mean squared error (RMSE) against the search score, from the point of view of the player to move. Lower is better. Both columns contain games the networks had never seen.

| How I scored the position | Familiar rules (7,855 positions) | Unseen combinations (2,490 positions) |
| --- | ---: | ---: |
| Always guess the training mean | 0.7293 | 0.6943 |
| Handwritten evaluation | **0.1695** | **0.1167** |
| Network trained and tested with the rules | 0.1719 | 0.1592 |
| Same weights, five rule inputs switched off at test time | 0.1769 | 0.1689 |
| Network trained from scratch with those inputs off | 0.1729 | 0.1550 |

Had I stopped after switching off the five inputs, I’d have concluded that telling the network the rules helped. Then I tried leaving them off during training as well. On the unseen combinations that worked slightly better in all three runs. The board itself gives away quite a bit. A white pawn back on the first rank is a fairly good hint that it can move backwards.

There’s a catch with comparing the two columns. Every game on the right has Kamikaze switched on. The handwritten evaluation also had an easier time with those positions. I’d be reluctant to claim that the networks got better at variants they’d never seen.

The handwritten evaluation came closest in all eight unseen variants. It also happens to be the function I use at the leaves of the search that supplied the answers. Does adding a network help the engine win? In my [first 24 matches](experiment-log.md#how-many-games-finish-at-normal) under familiar rules, only six games finished. [Giving both players the game history](experiment-log.md#can-the-search-see-a-repetition-coming) brought that up to nine. When I [continued the unfinished games](experiment-log.md#what-happened-to-the-13-unfinished-games), the lead changed hands.

## How big was the difference?

I trained three pairs of networks. Within a pair I used the same initial weights for the shared inputs and shuffled the positions in the same order. I kept the epoch with the lowest validation error for each network. Then I scored both test sets with all six models.

| Seed | With rules, best epoch | Without rules, best epoch | Unseen RMSE with rules | Unseen RMSE without rules |
| ---: | ---: | ---: | ---: | ---: |
| 53 | 23 | 23 | 0.1565 | 0.1510 |
| 54 | 24 | 24 | 0.1615 | 0.1551 |
| 55 | 24 | 23 | 0.1597 | 0.1587 |

Each position counts equally in the first table. I averaged squared errors across positions and seeds before taking the square root. Positions from the same game tend to look alike, so I resampled whole games within each variant, keeping the predictions paired.

Across 2,000 bootstrap samples, the 95% interval for the difference in RMSE (with rules minus trained without) was **+0.0009 to +0.0078** on the unseen combinations and **−0.0020 to +0.0001** on familiar rules. That measures how much the result depends on the games I drew. It keeps the same seeds and the same eight unseen variants. I’ve only tried holding out one pair of rules.

[Errors by variant and seed](../experiments/results/friendly-fire-kamikaze-v1/evaluation.json) · [Validation curves and model checksums](../experiments/results/friendly-fire-kamikaze-v1/training.json)

## Repeat the experiment

Run these commands from the repo root. Skip the first line if you’ve already unpacked the games.

```sh
tar -xkzf experiments/datasets/friendly-fire-kamikaze-v1.tar.gz
shasum -a 256 -c experiments/friendly-fire-kamikaze.sha256
make setup-torch
make test-training
make train-variants
make eval-variants
```

I used Python 3.9.6, PyTorch 2.8.0, NumPy 2.0.2 and Node.js 20.19.0 on an M1 Pro. Training took about 38 seconds on one CPU thread. I got identical weights on a second run on the same machine.

The [trainer](../scripts/train_variants.py) reads 77,558 training and 7,905 validation positions. Each network has 842 inputs, one hidden layer of 64 tanh units and a linear output. I used AdamW for 24 epochs, batches of 512, a learning rate of 0.001 and weight decay of 0.0003. The target is `tanh(searchScore / 600)`. A score of zero means the search considers the position even.

The [evaluator](../scripts/evaluate-variants.js) replays the games and checks the JavaScript predictions against each model’s PyTorch validation loss before scoring either test set. It uses the same ±0.995 prediction limit as the browser. Only the network ever gets the modified inputs. All legal moves and handwritten scores use the real rules.

The six sets of weights, `training.json` and `evaluation.json` go in `ml/experiments/friendly-fire-kamikaze-models/`. The browser still plays with [the original weights](../assets/models/variant-ml-hybrid-v1.json).
