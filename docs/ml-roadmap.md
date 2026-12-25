# Can the network play a variant it’s never seen?

Suppose I teach it to play Friendly fire and Kamikaze separately. Will it work out what happens when I switch both on?

In Friendly fire I can take my own pawn to get it out of the way. Add Kamikaze and I also lose the piece I took it with. [Here goes a bishop.](https://www.jasonwillems.com/chaos-chess/?play=3.f1e2)

The engine knows the bishop disappears. I [tried 128 pairs of positions](variant-results.md#when-is-it-worth-losing-two-pieces) where losing two pieces wins on one board and gets me mated on the other. The network never got both right.

## First, change the split

The [original exporter](../scripts/export-dataset.js) shuffles positions. Half the validation set for the [browser model](ml-status.md) turned up in training.

The [new generator](variant-dataset.md) picks the test combinations before playing any games. The first configuration leaves out every combination that includes **both** Friendly fire and Kamikaze. That gives me eight unseen variants and 23 others to work with. Both rules still appear individually in training.

I’ve now [generated and checked 95,808 positions](variant-dataset.md#the-first-2840-games). Even after keeping whole games together I had to throw away [10 test positions](variant-dataset.md#how-a-pawn-and-a-knight-gave-me-the-same-position) where the pieces were on the same squares as in training.

## Then, ask two separate questions

1. **Can it score unfamiliar positions?** I [compared six networks and the handwritten evaluation](variant-results.md) against a two-ply search. The handwritten scores came closest on all eight unseen combinations.
2. **Does it play better?** I [played 256 games under the eight unseen combinations](variant-results.md#does-it-win-more-games). Turning on the five flags changed the moves in 104 of 128 starts. It was worth 1½ points across the 49 that finished both ways. One opening accounted for more than the entire lead.

## Why I turned off the clock

I tried [24 games under familiar rules](experiment-log.md#how-many-games-finish-at-normal) with the network supplying 10% of the evaluation and 600 ms per move. Only one pair finished in both colours. After [giving the search the game history](experiment-log.md#can-the-search-see-a-repetition-coming), two pairs finished in both colours. [Extending the games to 120 moves apiece](experiment-log.md#what-happened-to-the-13-unfinished-games) and scoring bare kings as a draw brought that up to five pairs out of 12.

Four unfinished games came from one opening. I fixed a bug that let both engines put off checkmate and [tried each opening with and without Wrap around](experiment-log.md#was-it-the-opening-or-wrap-around). Eleven of 16 games finished. I got another 11 results [with the clock off and both players searching three half-moves ahead](experiment-log.md#what-if-both-players-look-three-half-moves-ahead). Only seven starts finished both times. On those the hybrid won two games at Normal and three at the fixed depth.

I [timed both engines on 96 of the same boards](experiment-log.md#how-much-time-does-the-network-cost). At three half-moves the hybrid took 35.25% longer than Variant Search. [Skipping zero inputs](experiment-log.md#what-happens-if-i-skip-the-zeroes) brought that down to 2.76% without changing a single move.

[Back at 600 ms per move](experiment-log.md#what-did-the-hybrid-do-with-the-extra-time), the faster hybrid searched an extra half-move on 15 of those boards and picked a different move on six. Fourteen of the 16 games ended in mate. The hybrid went 5–9. Only four pairs finished in both colours in both runs.

I [doubled the opening pool and played each start three times](experiment-log.md#what-if-i-play-the-same-game-three-times) with the same code and weights. Eight of the 32 starts produced both a win and a loss for the hybrid. I could reproduce every first change of move by turning off the clock and using the depth the player reached in that round.

For the unseen games I kept those eight openings, set both players to two half-moves and turned off the clock. I switched the rule inputs on and off for the same network. Next I’d try the network trained without those inputs and see how much the answer depends on the training seed.

## What I’d publish

I’d like to be able to click through from a row of results to a game where the network made a difference. Ideally one it won and one it lost.

Alongside the replays I’d include the split, seeds, model weights, search settings, completed depths and results by variant. I’d use fresh openings for the comparison and report the uncertainty on the paired results. The benchmark scores checkmates, stalemates and draws with just the two kings left.

[What runs today](ai-architecture.md) · [Training and benchmarks](training.md)
