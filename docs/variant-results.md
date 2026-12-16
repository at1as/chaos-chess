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

The handwritten evaluation came closest in all eight unseen variants. It also happens to be the function I use at the leaves of the search that supplied the answers. I went on to [play 256 games under the unseen rules](#does-it-win-more-games).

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

## Does it win more games?

I played the hybrid against Variant Search using all eight combinations I’d left out of training. Then I took away the network’s five rule inputs and played the same games again. Same weights, same opponent, same colour. The rest of the engine always knew the rules.

I used the network from seed 55 for 10% of the hybrid’s evaluation. Both players looked two half-moves ahead on every turn. I’d already seen [what the clock could do to the result](experiment-log.md#what-if-i-play-the-same-game-three-times).

| What the network saw | Wins | Losses | Bare kings | Repetitions | Move limits |
| --- | ---: | ---: | ---: | ---: | ---: |
| Board and rules | 21 | 47 | 1 | 16 | 43 |
| Same board, rule flags set to zero | 18 | 48 | 0 | 17 | 45 |

The two versions played different moves in **104 of 128 starts**. Only 49 starts finished both ways. On those, the flags helped seven times, hurt six times and made no difference to the score 36 times. Five wins became losses and one became a draw when I *added* the flags. Seven losses became wins.

| Extra rules on top of Friendly fire and Kamikaze | Finished both ways | Points with rules | Points with flags off |
| --- | ---: | ---: | ---: |
| None | 7 | 1 | 1 |
| Wrap around | 6 | 1 | 0 |
| Two-way pawns | 6 | 4 | 4 |
| Wrap around, two-way pawns | 4 | 0 | 2 |
| Jump pawns | 7 | 3 | 1 |
| Wrap around, jump pawns | 6 | 1½ | 3 |
| Two-way pawns, jump pawns | 8 | 3 | 1 |
| All three | 5 | 2 | 2 |
| **Total** | **49** | **15½** | **14** |

I gave the hybrid one point for a win and half for a draw. I left out repetitions and games still going at move 120. In 20 starts only the version with the flags finished, in 17 only the version without them finished, and in 42 neither finished. Requiring both colours to finish under both settings left just 14 opening and variant combinations. On those the hybrid scored 10½ points with the flags and six without.

### How much did the opening matter?

The entire lead disappears if I leave out **1. Nc3 d5 2. e4 d4**. Across the seven matched starts from that opening, telling the network the rules was worth three points. Across the other 42 it cost a point and a half.

The overall difference was **+3.1 percentage points**. I resampled the eight openings 10,000 times, keeping both colours and all the variants together. The middle 95% ran from **−7.9 to +18.9 percentage points**. That’s a lot of room on either side of zero. I can tell the network uses the flags. I can’t tell yet whether they help it win.

This only tests what happens when I hide the rules from a network trained with them. I haven’t played the [networks trained without them](#how-big-was-the-difference) against this opponent under the unseen rules.

### Did anyone actually take their own pieces?

I went back through all 37,038 turns after the openings. The hybrid could take one of its own pieces on 4,406 turns with the flags and 4,379 without. Variant Search had the option on another 9,163 turns.

**Nobody did it once.** That’s generally sensible when you lose both pieces. So I [gave the network a reason to do it](experiment-log.md#when-should-i-take-my-own-pawn).

[Two moves that changed](experiment-log.md#what-happens-when-i-hide-the-rules) · [Games and paired scores](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json) · [Run the matches](training.md#play-the-eight-unseen-variants)

## When is it worth losing two pieces?

I made 128 pairs of positions. On the first board, taking my own pawn is the only way to mate in two. On the second, I’ve moved one enemy piece. Now the same capture gets me mated on the spot, and a different move mates in two.

I gave the network the same two choices on both boards. It scored the position after each move, before the opponent replied. I left out the search and the handwritten evaluation. Getting a pair right means preferring the sacrifice when it wins **and** going the other way when it loses.

| Network from seed 55 | Preferred the winning sacrifice | Avoided the losing sacrifice | Got both right |
| --- | ---: | ---: | ---: |
| With the rules | 10/128 | 117/128 | 0/128 |
| Same weights, five flags set to zero | 11/128 | 117/128 | 0/128 |
| Trained without the flags | 10/128 | 118/128 | 0/128 |

The network from the matches got **127 of 256 choices right** with the rules. I can get 128 by always declining the sacrifice. Turning the flags off changed [one choice](../experiments/friendly-fire-tactics.json#L40). With the black king on a8 the network now preferred taking its own pawn with the knight. With the king on e7 it already liked that move, which lets Black mate on d1.

I tried the other two training seeds as well. **None of the six networks got a single pair right.**

### Could it tell the difference if I took the pawn for it?

I compared the two scores after the capture. Same pieces left, same player to move. Did the network at least give the winning position a higher score?

| What changed between boards | With the rules | Flags set to zero | Handwritten evaluation |
| --- | ---: | ---: | ---: |
| Enemy king | 23/64 | 24/64 | 64/64 |
| Enemy rook | 38/64 | 39/64 | 37/64 |
| **Total** | **61/128** | **63/128** | **101/128** |

In the first 64 pairs I’d accidentally given the network a shortcut. Of the two moves, only the right one gave check. My handwritten evaluation explicitly [rewards check](../src/computer-engines.js#L266). It got all 64 comparisons right and still preferred to keep both pieces every time.

So in the other 64 I made sure **both moves gave check on both boards**. The handwritten evaluation tied 17 times in that set. I gave ties no credit. [Here’s how a bishop can get me mated by taking my rook](experiment-log.md#when-should-i-take-my-own-pawn).

### Did the search find the sacrifice?

I gave the engines from the matches the whole board and two half-moves to work with. They could see an immediate reply that mated them. The mate they could deliver themselves was one half-move further away.

| Engine | Found the winning sacrifice | Played the losing sacrifice | Found the other mate in two |
| --- | ---: | ---: | ---: |
| Variant Search | 1/128 | 0/128 | 53/128 |
| Hybrid with rules | 1/128 | 0/128 | 51/128 |
| Hybrid with flags set to zero | 1/128 | 0/128 | 50/128 |

All three found [the same sacrifice](../experiments/friendly-fire-tactics.json#L43). Black takes his own pawn on d3 with the pawn on e4. That opens the d-file, giving check. White’s only legal reply is to take the rook on d6 with the queen. So even at two half-moves the engine gets to see White’s queen disappear. Black mates with Qe2 on the next move.

The network on its own preferred Ra3 to the sacrifice, with or without the flags. On the second board, where Ra3 actually mates in two, all three engines promoted the d-pawn instead.

These are two variations on a rook behind a pawn. I don’t know how often either comes up in a game. The positions the network scored had six to twelve pieces left. Only 2,472 of the 77,558 positions it trained on were in that range. I’d want to test more tactics before blaming the result on the unfamiliar rules.

[Positions](../experiments/friendly-fire-tactics.json) · [Moves, scores and mating lines](../experiments/results/friendly-fire-kamikaze-v1/tactics.json) · [Run the test](training.md#test-a-friendly-capture)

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
