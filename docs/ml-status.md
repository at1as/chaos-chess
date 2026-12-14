# What has the network learnt?

I gave [ML Hybrid](https://www.jasonwillems.com/chaos-chess/?play=1) exactly two half-moves to think about its opening. If it could take its own pieces, it played b3. Otherwise it played e4. This held for all 31 variants.

## Which variants did it see?

I went back through the 40 games I used to train the network. Between them they covered ordinary chess and 22 of the 31 variants. The training and validation sets both contained those same 22.

Friendly fire came up in several combinations, but never on its own. The same goes for Kamikaze. I even missed the combination of just those two rules, one of the two cases where hiding the rules changed the opening move.

You can check the list without playing the games again. These are the seeds I used for the two batches of 20 games. A zero means ordinary chess. The other numbers are the ones used by [the opening comparison](../scripts/compare-openings.js).

```sh
node <<'JS'
const {createSeededRandom, parseRulesSpec} = require("./scripts/ai-common.js");
const {maskFor} = require("./src/challenges.js");
const seen = new Set();
for (const seed of ["exp5a-search-heuristic", "exp5b-heuristic-search"]) {
  const random = createSeededRandom(seed);
  for (let i = 0; i < 20; i++) seen.add(maskFor(parseRulesSpec("random", random)));
}
const missing = Array.from({length: 31}, (_, i) => i + 1).filter(id => !seen.has(id));
console.log(missing.join(", ")); // 1, 2, 3, 12, 15, 18, 24, 25, 26
JS
```

## Do the rules matter?

| What I changed | How often White picked a different opening move |
| --- | ---: |
| Gave the network 10% of the evaluation | 16 of 31 variants |
| Left it on, but hid the five rule inputs from it | 2 of 31 variants |

Four of the 16 changes broke ties. Both of the changes in the second test involved Friendly fire and Kamikaze. In one of them the pawns could also jump.

```sh
node scripts/compare-openings.js 3 19
node scripts/compare-openings.js
```

Even when I hide the rules from the network, the engine still uses them to generate moves. If White has just taken his own queen, the network can see that she’s missing.

## Does it win more often?

I don’t know. I played the hybrid against the same search engine with the network switched off. They swapped colours and had 100 ms per move. After excluding four games of ordinary chess I was left with the following results.

| ML Hybrid wins | Variant Search wins | Stalemates | Still playing after 30 moves each |
| ---: | ---: | ---: | ---: |
| 5 | 2 | 0 | 69 |

I’d originally counted the unfinished games as draws. The [old results](experiment-log.md#a-correction-to-the-may-results) are still in the log. The [sweep script](../scripts/benchmark-sweep.js) now scores checkmates, stalemates and draws with just the two kings left. It lists repetitions and games that hit the move limit separately.

## What went into the browser model?

I trained [exp5](../assets/models/variant-ml-hybrid-v1.json) on positions from 40 games between my search engine and a much weaker one-ply opponent. They swapped colours halfway through. Only 13 games had a winner, so I ran another search on every position to get an estimate of who was ahead.

The [training target](../scripts/ml-data.js) was `0.9 × tanh(teacherScore / 600) + 0.1 × outcome`. A win is 1, a loss is −1 and a game without a winner gets 0. The teacher had 140 ms per move and a depth limit of five half-moves.

The exporter split 1,407 positions into 1,126 for training and 281 for validation. The validation correlation with the target was 0.9394. **141 of those 281 positions had identical inputs in training.** I’d like to know how well the model plays a combination of rules it’s never seen. This split can’t answer that.

## What else did I try?

| Question | Experiment |
| --- | --- |
| Can I predict the teacher’s favourite move? | [Rank all legal moves together](../scripts/train-policy-model-torch.py) |
| What if two moves are nearly as good? | [Train on the distribution of scores](../scripts/train-policy-distill-torch.py) |
| How much worse is each move than the best one? | [Predict the difference in score](../scripts/export-candidate-score-dataset.js) |
| Which of two moves would the teacher prefer? | [Train on pairs of moves](../scripts/train-policy-pairwise-torch.py) |
| What if I concentrate on positions where the engines disagree? | [Filter by disagreement and the teacher’s margin](../scripts/hard-position-data.js) |

The pairwise model picked the teacher’s first choice from a shortlist about 91.5% of the time in validation. I couldn’t turn that into a consistent advantage in games. Scoring all those moves takes time away from searching them.

[Inside the engine](ai-architecture.md) · [Run the experiments](training.md) · [What I’d try next](ml-roadmap.md)
