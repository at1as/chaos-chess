# Teaching a computer to play Chaos Chess

In a game of chess, White has 20 possible opening moves. If you allow players to take their own pieces this goes up to 39. One of the 19 new options is for the king to [take his own queen](https://www.jasonwillems.com/chaos-chess/?play=1.e1d1).

I have yet to find a particularly good reason to do this. Unfortunately the computer still has to consider it.

## How much is a queen worth?

A reasonable first approximation is nine pawns. Now turn on Kamikaze. If I use my queen to take an undefended pawn, I lose my queen. If I use my pawn to take a well defended queen, I lose a pawn. The fact that someone was defending the queen is of remarkably little consolation to them.

I started with a [handwritten evaluation function](../src/computer-engines.js) that looks at material, where the pieces are, how many moves are available, check and castling rights. I wanted to see how much of that I could get a neural network to figure out for itself.

## Where do you get a few thousand games of Chaos Chess?

You play yourself. One issue I ran into was that, in a batch of 36 games where I had my search engine play itself, only five games had a winner by the time I stopped them.

For the [model you can play against](../assets/models/variant-ml-hybrid-v1.json), I had the search engine play a much weaker opponent that only looked one move ahead. I switched colours halfway through. This time I had 13 wins in 40 games. I also ran a separate search on each position, so I had an estimate of who was ahead even for the games that never finished.

The training target was 90% of that search estimate and 10% of the game result. This is a fairly roundabout way to teach a computer to approximate a function I had already written. The interesting bit is that the search used to label the position got to look several moves ahead. The network only gets to see the board.

## What runs in your browser?

[Variant Search](../src/computer-engines.js) looks one move ahead, then two, and so on until it runs out of time or hits the depth limit. It uses alpha-beta pruning and caches positions it has already evaluated. At the end of each line it needs an estimate of how good the resulting position is.

**ML Hybrid** uses the same search. For positions where the game is still in progress it gives my original evaluation 90% of the weight and the network the remaining 10%. The two sets of 90/10 figures are coincidental.

The network has 842 [inputs](../src/position-encoder.js), 64 hidden units with a tanh activation and one output. I rotate the board when Black is to move. Five of the inputs tell the network which rules are in effect, so I can use the same model for all 31 variants. The [worker](../src/variant-worker.js) loads the weights and runs the search locally.

## Does it help?

I got seven wins and two losses against the original engine in an 80 game test. This sounds a lot better until you account for the other 71 games. They were still going when I stopped them at move 30. Two of the wins were also at ordinary chess, which I already have Stockfish for.

I’ve also tried predicting which moves to look at first, estimating the score for each one, and asking the network which of two moves it prefers. The catch with all of these is that every millisecond I spend asking the network for advice is a millisecond I could have spent looking another move ahead.

I still don’t know if it’s a good trade. I’ve kept the [experiment log](experiment-log.md), including a correction to the way I was counting draws, and [instructions for training your own model](training.md).
