# Can the network play a variant it’s never seen?

Suppose I teach it to play Friendly fire and Kamikaze separately. Will it work out what happens when I switch both on?

In Friendly fire I can take my own pawn to get it out of the way. Add Kamikaze and I also lose the piece I took it with. [Here goes a bishop.](https://www.jasonwillems.com/chaos-chess/?play=3.f1e2)

The current engine already knows the bishop disappears. The question is whether the network can tell how bad an idea that was.

## First, change the split

The [original exporter](../scripts/export-dataset.js) shuffles positions. Half the validation set for the [browser model](ml-status.md) turned up in training.

The [new generator](variant-dataset.md) picks the test combinations before playing any games. The first configuration leaves out every combination that includes **both** Friendly fire and Kamikaze. That gives me eight unseen variants and 23 others to work with. Both rules still appear individually in training.

I’ve now [generated and checked 95,808 positions](variant-dataset.md#the-first-2840-games). Even after keeping whole games together I had to throw away [10 test positions](variant-dataset.md#how-a-pawn-and-a-knight-gave-me-the-same-position) where the pieces were on the same squares as in training. The next step is to fit the network on the 77,558 training positions.

## Then, ask two separate questions

1. **Can it score unfamiliar positions?** Compare the network and the handwritten evaluation against a deeper search on the same positions. Report errors by variant, with separate results for new games under familiar rules and games under the eight unseen combinations.
2. **Does it play better?** Give ML Hybrid and Variant Search the same time per move. Start from the same positions, swap colours and run one game at a time. Repeat with the network’s five rule inputs set to zero. The rest of the engine always gets the actual rules.

I’d decide on the model, blend weight and time limit using the familiar variants. Otherwise I’ll end up tuning the engine on the eight cases I set aside to test it.

## What I’d publish

I’d like to be able to click through from a row of results to a game where the network made a difference. Ideally one it won and one it lost.

Alongside the replays I’d include the split, seeds, model weights, search settings, completed depths and results by variant. I’d count unfinished games separately and report the uncertainty on the paired results. [Last time](experiment-log.md#a-correction-to-the-may-results) I managed to finish seven variant games out of 76.

[What runs today](ai-architecture.md) · [Training and benchmarks](training.md)
