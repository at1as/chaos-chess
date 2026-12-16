# Experiment Log

## When should I take my own pawn?

**December 16, 2026.** In 256 games the engines had [17,948 chances](variant-results.md#did-anyone-actually-take-their-own-pieces) to take one of their own pieces. They passed on all of them. Fair enough. With Kamikaze on, I’m giving up two pieces.

What if it’s the only way to mate in two?

In [this position](../experiments/friendly-fire-tactics.json#L68) my bishop on a6 can take my own pawn on b7. Both disappear. My rook on b4 is now giving check. Black can take the rook with the bishop on e1. Those two disappear as well.

Where’s Black’s other rook?

* **On c2**, I play **2. Qb7#**. Moving the king instead of taking my rook doesn’t save Black either.
* **On d1**, the bishop just got out of the way and **I’m in checkmate**. I should have played **1. Qc7+**. After **1…Ka7**, my pawn promotes on b8 with mate.

I asked the network from the matches to score the two choices for White. A higher score is better.

| Black rook | Take my pawn | Play Qc7+ | Take my pawn, flags off | Play Qc7+, flags off |
| --- | ---: | ---: | ---: | ---: |
| c2 | −74.77 | 18.00 | −59.85 | 36.01 |
| d1 | −196.34 | −99.57 | −183.04 | −83.37 |

Moving the rook to d1 knocked about 120 points off the score for taking my pawn. You could almost convince me the network spotted the danger. Then I looked at what it did to Qc7+. That lost about 118 points too.

With two half-moves of search the hybrid played Qh8+ in the first position and Qc7+ in the second. I tried one more half-move on this pair. Now the hybrid could see the mate and got both right, with or without the flags. So did plain search.

[All 128 pairs](variant-results.md#when-is-it-worth-losing-two-pieces) · [Check the solutions](training.md#test-a-friendly-capture)

## What happens when I hide the rules?

**December 16, 2026.** White is trying to decide whether to push the g-pawn or bring out a knight. My engine gives the pawn move a lead of less than a tenth of a point. Under Kamikaze I [value a pawn at 92](../src/computer-engines.js#L135).

This was move 13 of a game with Friendly fire and Kamikaze. I’d kept every combination of those two rules out of training. I went back to that position and asked the same network to help pick a move, first with the rules and then with all five rule inputs set to zero.

| What the hybrid scored | 13. g4 | 13. Ne2 | How the game ended |
| --- | ---: | ---: | --- |
| With the flags | **−134.98** | −135.08 | [White won on move 36](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json#L935) |
| Without the flags | −139.37 | **−138.12** | [Black won on move 34](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json#L936) |

I can make the opposite case just as easily. Add Wrap around and Two-way pawns, start with 1. Nf3 and give the hybrid Black. With the flags it played [4…Qf6 and lost](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json#L945). Without them it played [4…Bg4 and won](../experiments/results/friendly-fire-kamikaze-v1/unseen-depth2.json#L946). The bishop edged out the queen by 0.0017.

Those are the first moves where the games differed. The network still got a vote on every subsequent turn, so I can’t pin either result on a single move.

I played **256 games** against Variant Search, covering every held-out combination, eight openings and both colours. The hybrid used the same weights from seed 55 throughout. Both players finished a two-ply search on all 37,038 turns after the openings.

Only 49 starts finished both ways. The hybrid scored 15½ points with the flags and 14 without. Take out the games that started 1. Nc3 and the lead changes hands.

[Results by variant and opening](variant-results.md#does-it-win-more-games) · [Check the moves](training.md#play-the-eight-unseen-variants)

## What if I play the same game three times?

**December 16, 2026.** ML Hybrid won nine games. I played them all again and it won 13. I hadn’t changed anything.

I kept the [four openings from the last run](#what-did-the-hybrid-do-with-the-extra-time) and added 1. b3, 1. f4, 1. g3 and 1. Nc3. I left Kamikaze and Jump pawns on, switched Wrap around on and off, and gave the hybrid each colour. That gave me 32 starts. I played three rounds at Normal with the same network, weights and 600 ms per move.

| Round | Hybrid wins | Variant Search wins | Repetitions | Move limits | Hybrid on the same 19 starts |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 9 | 16 | 1 | 6 | 9–10 |
| 2 | 13 | 14 | 2 | 3 | 8–11 |
| 3 | 10 | 13 | 4 | 5 | 7–12 |

All up, the hybrid won 32 and lost 43. I left seven repetitions and 14 games still going after 120 moves apiece unscored. Only 19 starts ended in mate in all three rounds. On those, the hybrid actually won *one fewer* game in round two. Five of its 13 wins came from starts that went unfinished at least once.

**Eight of the 32 starts produced both a win and a loss for the hybrid.** Five were from the original openings and three from the new ones.

How often would I get a different winner if I only played twice? I compared rounds 1 and 2, 1 and 3, then 2 and 3. That gives 96 comparisons, with each game turning up twice. Of the 64 where both games ended in mate, 16 had different winners.

### The pawn on a5

In one of the new games White played 1. f4. On Black’s sixth turn a pawn on a5 could take White’s pawn on b4, or jump straight to a3. Wrap around was off.

| Round | How far Black got | Black’s move | Winner |
| --- | ---: | --- | --- |
| 1 | 2 half-moves | 6…axb4 | Black on move 40 |
| 2 | 2 half-moves | 6…axb4 | Black on move 40 |
| 3 | 1 half-move | 6…a3 | White on move 26 |

The first two games were identical from start to finish. In the third, Black ran out of time before it could finish looking at White’s replies. Black was **Variant Search**. It never called the network.

I went back to the first move that differed in each of the 23 starts where the games went separate ways. The hybrid made that move 16 times and Variant Search made it seven times. In 22 cases the search got one half-move ahead in one round and two in another. In the other case it was two versus three. With the clock off, I could reproduce all 69 choices at their recorded depths.

That puts the [two extra wins after speeding up the network](#what-did-the-hybrid-do-with-the-extra-time) in perspective. I’d keep Normal for seeing what happens in the game. To find out whether showing the network the rules helps, I’d give both players a fixed search depth and change just the five rule inputs.

[All 96 games and timings](../experiments/results/friendly-fire-kamikaze-v1/normal-repeat.json) · [Repeat the experiment](training.md#repeat-the-same-games-at-normal)

## What did the hybrid do with the extra time?

**December 16, 2026.** It spotted mate in one, put a bishop in the way, then moved the bishop.

In the d4 game with Kamikaze and Jump pawns, ML Hybrid had Black. The first time around it pushed a pawn and lost to **12…g4 13.Qd8#**. With the [faster network](#what-happens-if-i-skip-the-zeroes) it got far enough to see White’s reply. This time I got **12…Bd6 13.O-O Bxe5 14.Qd8#**.

On move 13 Black only finished searching one half-move ahead. Taking the knight on e5 looked good. The bishop disappeared along with the knight and the d-file was wide open again. I went back and tried all 40 legal moves. **37 of them** would have avoided mate on the next move.

### Same 16 games, same 600 ms

I used the same four openings, swapped colours and played each with and without Wrap around. The network still gets 10% of the vote and uses the same weights from seed 55.

| Result | Full vector | Skipping zeroes |
| --- | ---: | ---: |
| ML Hybrid wins | 3 | 5 |
| Variant Search wins | 8 | 9 |
| Threefold repetitions | 2 | 2 |
| Still playing at move 120 | 3 | 0 |
| Openings and rules that finished in both colours | 4 of 8 | 6 of 8 |

All 11 games that finished the first time finished again. On those, **ML Hybrid went from 3–8 to 5–6**. Three losses became wins and one win became a loss. It lost all three of the extra games that finished. I left the repetitions unscored.

I [checked the loser’s last turn](../tests/normal-depth.test.js) in all 25 checkmates. In 22 of them every legal move allowed mate in one. The exceptions were the two games above and the second Nf3 game with the hybrid as Black and Wrap around off. In all three the hybrid had only searched one half-move ahead.

With Wrap around on and the hybrid playing White, the d4 game went from a loss on move 77 to a win on move 20. The first difference was **8.h4** versus **8.g4**. I turned off the clock and tried both versions of the network. Both preferred h4 at depth one. Both preferred g4 once they could see Black’s reply.

### How often does it get that extra half-move?

I went back to the [96 boards I’d picked before this run](#how-much-time-does-the-network-cost). Each version got three tries per board at Normal, taking turns going first. On every board each version reached the same depth on all three tries.

| Change in completed depth | Boards | Different move |
| --- | ---: | ---: |
| One to two | 4 | 1 |
| Two to three | 10 | 4 |
| Three to four | 1 | 1 |
| Same depth | 81 | 0 |

The faster network got an extra half-move on **15 of 96 boards**. Six times it changed its mind. One was Black’s 30th move in the c4 game from the last two entries. With the clock on, the original hybrid played c3. The faster one got to depth three and played Rb2.

I also checked where the 16 games first diverged. One game was identical. In one, plain Variant Search changed its move even though I hadn’t touched it. In the other 14, the hybrid got to depth two where it had previously stopped at one. I timed those 14 decisions again and reproduced the depth difference on 13 of them, taking the median of three tries. I picked those positions *because* the move changed, so I’d use the 96 boards to judge how often that happens.

I’m keeping the speedup. I’d like to see a few more openings before I say it plays better. Only four pairs finished in both colours both times.

[Original games](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json) · [New games](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap-sparse.json) · [96 boards](../experiments/results/friendly-fire-kamikaze-v1/normal-depth.json) · [First changed moves](../experiments/results/friendly-fire-kamikaze-v1/normal-first-changes.json) · [Run the comparison](training.md#compare-search-depth-at-normal)

## What happens if I skip the zeroes?

**December 15, 2026.** [Yesterday](#how-much-time-does-the-network-cost) I found that calling the network added about 35% to the time it took the engine to pick a move. I also found that, on average, 823 of the 842 inputs I was multiplying by weights were zero.

The other inputs are all ones. I now make a list of where the ones are and add up the weights at those indices. I sort the list first. Adding the same numbers in a different order can give a slightly different answer with floating-point arithmetic.

I ran the same 96 boards again on the same M1 Pro. I used the same weights, three half-moves of search and the median of three attempts per board.

| Measurement | Full vector | Active inputs only |
| --- | ---: | ---: |
| Encode a position | 6.26 µs | 1.20 µs |
| Evaluate it with the network, including encoding | 93.18 µs | 4.35 µs |
| Variant Search, all 96 boards | 102.60 s | 110.17 s |
| Run the network and ignore its answer | 138.35 s | 112.76 s |
| ML Hybrid, all 96 boards | 138.77 s | 113.21 s |
| Extra time for ML Hybrid over Variant Search | 35.25% | 2.76% |
| ML Hybrid searches within 600 ms | 42 | 50 |

The network itself was **21.4 times faster**. Picking a move still involves generating legal moves, checking for repetitions and searching the board. All up, the hybrid took 18.4% less time. Even plain search ran 7.4% slower the second day, so I used each day’s plain search as the baseline for that day.

Back to Black’s 30th move in the c4 game. The hybrid still picked Rb2 and searched the same 3,171 nodes. It took 505 ms instead of 674 ms. That puts it inside the 600 ms I give it at Normal.

I checked all 1,521 turns from both sides of the board with both the browser model and the network from seed 55. Every score matched exactly. On the 96 boards, all three search modes also reproduced every move, score, node count and network call count. The six models’ [results on familiar and unseen rules](variant-results.md) were unchanged.

I’ve since [played the games again with the clock on](#what-did-the-hybrid-do-with-the-extra-time).

[Original timings](../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json) · [New timings](../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3-sparse.json) · [Run the benchmark](training.md#time-the-network-on-the-same-boards)

## How much time does the network cost?

**December 14, 2026.** On Black’s 30th move in one of the c4 games, Variant Search wanted to push a pawn from c5 to c3. It took 441 ms to decide. I made it call the network 2,053 times and ignore every answer. Same move, same score, same 2,966 nodes. Now it took 635 ms.

Normal gives you 600 ms. In this position, just asking the network was enough to put a three-ply search over budget. When I let the network have its usual 10% say, Black wanted to play Rb2 instead. That took 674 ms.

I picked six turns from each of the [16 games at depth three](#what-if-both-players-look-three-half-moves-ahead), three for White and three for Black. I restored the position and its history each time. Each player got three attempts on each board, with the clock off. I rotated who went first and took the median time. All timings are from Node.js on an Apple M1 Pro.

| Three half-moves ahead | Time for 96 boards | Extra time | Within 600 ms | Different move from Variant Search |
| --- | ---: | ---: | ---: | ---: |
| Variant Search | 102.60 s | — | 51 | — |
| Call the network, ignore the answer | 138.35 s | 34.84% | 42 | 0 |
| ML Hybrid | 138.77 s | 35.25% | 42 | 30 |

At zero weight I got the same move, score and node count on every board. Giving the network a vote changed 30 moves and added just over four tenths of a second across the whole set. Calling it in the first place added nearly 36 seconds.

I also divided the hybrid’s time by the search time on each board separately. The median increase was **55.9%**. In the last third of the games, the median increase was 106%. Most of those searches were quick to begin with, so they count for less in the total time.

Of the 51 boards Variant Search managed in 600 ms, the same nine went over budget with the network at either weight. That gives me a sense of how often a three-ply search might run out of time on these boards. It doesn’t tell me which games the network cost me.

### Where did the time go?

I timed the evaluation separately on all 1,521 turns after the openings. With the legal moves already available, the handwritten evaluation took **0.65 µs** per position. The network took **93.2 µs**, including **6.3 µs** to encode the board. As a cross-check, dividing the extra time at zero weight by 371,407 calls gives 96.3 µs per call.

The [first layer](../src/computer-engines.js) multiplies all 842 inputs by a weight for each of 64 hidden units. On these boards, only 19.4 inputs were nonzero on average. The most I found on any turn was 41. I’d try skipping the zeroes and check that I still get the same scores and moves.

[Raw timings and results](../experiments/results/friendly-fire-kamikaze-v1/overhead-depth3.json) · [Run the benchmark](training.md#time-the-network-on-the-same-boards)

## What if both players look three half-moves ahead?

**December 14, 2026.** ML Hybrid won three games and lost eight [at Normal](#was-it-the-opening-or-wrap-around). I took away the clock, gave both players the same search depth and played the same 16 games again. This time it won five and lost six.

Both runs produced 11 checkmates. Only seven games finished in both.

| Result | Normal, 600 ms | Depth three |
| --- | ---: | ---: |
| ML Hybrid wins | 3 | 5 |
| Variant Search wins | 8 | 6 |
| Threefold repetitions | 2 | 4 |
| Still playing at move 120 | 3 | 1 |
| Openings and rules that finished in both colours | 4 of 8 | 4 of 8 |

On those seven starts, matching the opening, rules and the hybrid’s colour, **the hybrid went from 2–5 to 3–4**. Two losses became wins and one win became a loss. If I insist on both colours finishing in both runs, I’m down to two pairs. At depth three Black won all four of those games.

Here’s where the results changed. Each cell gives ML Hybrid’s result at Normal followed by its result at depth three. I left Kamikaze and Jump pawns on throughout. The same network trained with the rules and seed 55 supplied 10% of the hybrid’s evaluation.

| Opening | Wrap on, White | Wrap on, Black | Wrap off, White | Wrap off, Black |
| --- | --- | --- | --- | --- |
| 1. c4 e5 2. Nc3 Nf6 | Loss → Win | Loss → Repeat | Limit → Repeat | Win → Limit |
| 1. Nf3 d5 2. g3 Nc6 | Limit → Win | Limit → Loss | Loss → Loss | Loss → Repeat |
| 1. d4 Nf6 2. Nf3 g6 | Loss → Loss | Loss → Win | Repeat → Win | Loss → Repeat |
| 1. e4 c5 2. Nf3 d6 | Win → Loss | Repeat → Loss | Loss → Loss | Win → Win |

All 1,521 decisions after the opening reached depth three. In every game the first move that differed came by move five. On each of those turns the player at Normal had finished a two-ply search. Both engines got to look further ahead in the opening. Later on, both lost the chance to look four half-moves ahead.

### Where did the network actually change a move?

Take the two d4 games with Wrap around. With the clock off, I swapped colours and got exactly the same moves up to **5…b5**. White has a knight on c4. I went back to that position and asked both engines to score the two moves they’d played.

| White’s sixth move | Variant Search | ML Hybrid |
| --- | ---: | ---: |
| Na5 | **−84** | −84.6 |
| Ne3 | −86 | **−75.4** |

The network changed White’s mind. White lost both games. I’d need more openings before concluding that the network plays better at equal depth, or that the time spent evaluating it explains the losses at Normal.

[Normal games](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json) · [Depth-three games and matched scores](../experiments/results/friendly-fire-kamikaze-v1/depth3-wrap.json) · [Run the comparison](training.md#give-both-players-three-half-moves)

## Was it the opening or Wrap around?

**December 14, 2026.** Four of the seven games that [ran out of moves](#what-happened-to-the-13-unfinished-games) started **1. d4 Nf6 2. Nf3 g6**. I’d given each opening its own set of rules, which made it rather difficult to blame the opening.

I found a bug in the two games from that opening that *did* finish. In both, Black could have played Qf6#. It played Qf5+ instead. Both moves scored 1,000,018. A million for mate, another 18 for giving check. The search broke the tie alphabetically.

Black passed up mate eight times in a row in each game. I now subtract one point for each half-move it takes to get there and leave the bonuses out of the result. Qf6# scores 999,999 and Qf5+ scores 999,997. I [replayed all 16 decisions](../tests/repetition-search.test.js) at a depth of three half-moves. Black took mate every time. In the four unfinished games neither side had missed a mate in one.

I played each opening with and without Wrap around, keeping Kamikaze and Jump pawns on. I rotated the order and swapped colours. This time I used the same network throughout, trained with the rules and seed 55. It supplied 10% of ML Hybrid’s evaluation. Both players had 600 ms per move and 120 moves each.

Wins and losses are from ML Hybrid’s side. The number is the move the game ended on.

| Opening | Wrap on, White | Wrap on, Black | Wrap off, White | Wrap off, Black |
| --- | --- | --- | --- | --- |
| 1. c4 e5 2. Nc3 Nf6 | Loss 106 | Loss 27 | Limit 120 | Win 26 |
| 1. Nf3 d5 2. g3 Nc6 | Limit 120 | Limit 120 | Loss 28 | Loss 27 |
| 1. d4 Nf6 2. Nf3 g6 | Loss 77 | Loss 49 | Repetition 54 | Loss 13 |
| 1. e4 c5 2. Nf3 d6 | Win 49 | Repetition 104 | Loss 83 | Win 33 |

Both d4 games with Wrap around ended in mate. With the hybrid playing White, the first 153 half-moves were identical to the earlier game. Black played **77…Qf6#** and saved itself eight moves.

I’d have liked to take credit for the other game as well. The first difference was Black’s 38th move. The old search finished three half-moves deep and played Ka7, crossing the edge. The new one only finished two and played Nf5. I turned off the clock and tried both depths with both versions of the code. Both played Nf5 at depth two and Ka7 at depth three.

This time the two games that ran the full 120 moves with Wrap around started with Nf3. In one, switching off Wrap around on the recorded boards would have turned nine checks into mates. In the other, it wouldn’t have changed a single check into mate. Neither engine missed a mate in one in any of the 16 games.

Five of eight games finished with Wrap around and six of eight without it. Only two openings finished in both colours under each set of rules, and they were different openings. I’m keeping d4.

The hybrid won three and lost eight. Variant Search finished a four-ply search on 330 of its 1,003 turns. ML Hybrid managed it on 139 of 1,000. They’re looking at different positions, so I can’t say how much time the network cost just from those counts. I’d like to try the same games at a fixed depth too.

[All 16 games and the checks on each replay](../experiments/results/friendly-fire-kamikaze-v1/normal-wrap.json) · [Run the comparison](training.md#try-the-same-openings-with-and-without-wrap-around)

## What happened to the 13 unfinished games?

**December 14, 2026.** At 60 moves apiece, the hybrids were ahead five games to four. I let them play up to 120 moves apiece. Variant Search won all five of the extra games that ended in mate.

One of the 13 [had been over for ten moves](https://www.jasonwillems.com/chaos-chess/?replay=14.g1f3.d7d5.g2g3.b8c6.f1c6.e7e5.c2c4.d5c4.d1a4.b7b5.e1g1.b5a4.b2b4.c8f3.c1d8.e8c8.b1c3.g7g5.a2a4.h7h5.a4h5.g8f6.h2h4.g5h4.a1h1.h8h1.d2d4.e5d4.e2e4.d8d2.g3g2.c7c5.f2f4.c5b4.g1h1.f8c5.c3a2.a7a5.e4e5.f6e4.a2g3.e4f2.h1a1.f7f5.f1c1.c8d8.g3a4.d2a2.a1b1.a2a1.c1a1.f2d3.a4c5.a5a4.g2g4.a4a3.b1a1.f5g4.f4f5.d8c7.f5f6.a3a2.f6f7.d3b4.f7f8q.b4c2.a1h2.a2a1q.f8d8.c7b7.d8d5.b7a7.d5d7.a7h8.d7d8.h8a7.d8d7.a7h8.d7d8.h8g7.d8d7.g7h6.d7c6.h6a5.c6d5.a5h5.d5f3.h5a4.f3a6.a4h5.a6a1.h5a6.h2a2.c2b4.a2h2.a6b7.e5e6.b4c6.e6e7.c6e7). On move 50 Black’s knight took White’s last pawn on e7. With Kamikaze on, the knight disappeared as well. That left the two kings.

The benchmark now gives each player half a point as soon as that happens. Both players also score that position as a draw during search. I left the original logs alone and picked up the other 12 games at move 61, with the same models, 600 ms per move and the full history of repeated positions.

| Result | At 60 moves each | After the extension |
| --- | ---: | ---: |
| ML Hybrid wins | 5 | 5 |
| Variant Search wins | 4 | 9 |
| Draws with just the kings left | 0 | 1 |
| Threefold repetitions | 2 | 2 |
| Still playing at the limit | 13 | 7 |
| Games scored | 9 of 24 | 15 of 24 |
| Pairs scored in both colours | 2 of 12 | 5 of 12 |

Five extra mates were enough to reverse the result. I’d be careful about reading much into either score. There are only four openings here, and four of the seven games still going at move 120 came from the same one. I’ve left the two repetitions and seven unfinished games out of the score.

[Original 60-move games](../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-repetition.json) · [Extended games](../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-extended.json) · [Continue from the saved positions](training.md#continue-the-13-games-that-ran-out-of-moves)

## Can the search see a repetition coming?

**December 14, 2026.** In [the first pilot](#how-many-games-finish-at-normal) I had a fairly good way of spotting a repetition. Unfortunately the only part of the program that knew about it was the bit keeping score.

I gave both engines the history of the game and kept track of the positions in each line they searched. A third visit scores zero in the search, even if the move gives check or crosses the edge of the board. If every alternative looks worse, the engine can still take the repetition. The benchmark still counts that game as unfinished.

I played the same 24 games again with the same four openings, colours, weights and 600 ms per move.

| What happened | Original | With history |
| --- | ---: | ---: |
| Checkmate | 6 | 9 |
| Stalemate | 0 | 0 |
| Threefold repetition | 18 | 2 |
| Still playing after 60 moves each | 0 | 13 |
| Pairs that finished in both colours | 1 of 12 | 2 of 12 |

Of the 18 games that repeated the first time, four ended in mate, one repeated again and 13 hit the move limit. One of the original six mates went the other way and ended in a repetition. The hybrids won five and lost four. I’d want considerably more than two complete pairs before trying to rank the networks.

Timed games can diverge well before either player has a chance to repeat. So I also took the last decision from each of the original 18 repetitions and searched it twice at the depth the engine had reached, with the clock off. Without the history I got the original move all 18 times. With it, the engine changed its mind nine times.

For example, in [this game](https://www.jasonwillems.com/chaos-chess/?replay=22.d2d4.g8f6.g1f3.g7g6.b2b4.d7d5.c1f6.e7e5.c2c4.d5c4.d1a4.b7b5.a4h4.d8h4.b1c3.c8f3.e2e4.b8c6.g2g4.e8c8.f2f4.e5d4.f1d3.h7h5.e1c1.h5g4.h2h4.a7a5.h4a5.h8h1.a2a4.g6g4.a4b5.c8b8.d3c4.d8d1.e4e5.g4g2.c3a2.g2g1q.a2g1.c6d4.f4f6.f8h6.c1b1.h6f4.e5e7.f7e6.f6f8q.b8a7.f8a5.a7h6.a5h4.h6a7.h4a4.a7h7.a4h5.h7a7.h5a4.a7h7.a4h5.h7a7.h5a6) the first 62 half-moves were identical. On move 32 White’s queen went from h5 to a6. In the original game she went back to a4 for the third time. [Here’s the test](../tests/repetition-search.test.js) that compares the two moves at the same depth.

I’m less sure about simply doubling the move limit again. One of the 13 games had a promotion on move 58. Another spent its last ten moves apiece with just the two kings left.

[Original games](../experiments/results/friendly-fire-kamikaze-v1/normal-pilot.json) · [Games with history](../experiments/results/friendly-fire-kamikaze-v1/normal-pilot-repetition.json) · [Run the pilot](training.md#the-24-game-pilot)

## How many games finish at Normal?

**December 14, 2026.** Six out of 24. All six ended in checkmate. I stopped the other 18 when the same position came up for the third time. Nobody ran out of moves.

In [this game](https://www.jasonwillems.com/chaos-chess/?replay=22.d2d4.g8f6.g1f3.g7g6.b2b4.d7d5.c1f6.e7e5.c2c4.d5c4.d1a4.b7b5.a4h4.d8h4.b1c3.c8f3.e2e4.b8c6.g2g4.e8c8.f2f4.e5d4.f1d3.h7h5.e1c1.h5g4.h2h4.a7a5.h4a5.h8h1.a2a4.g6g4.a4b5.c8b8.d3c4.d8d1.e4e5.g4g2.c3a2.g2g1q.a2g1.c6d4.f4f6.f8h6.c1b1.h6f4.e5e7.f7e6.f6f8q.b8a7.f8a5.a7h6.a5h4.h6a7.h4a4.a7h7.a4h5.h7a7.h5a4.a7h7.a4h5.h7a7.h5a4) Black’s king goes from a7 to h7, White’s queen follows it across the edge of the board, and then they both go back. They do it again. In 17 of the 18 repetitions it took just four half-moves to get back to the same position. Even the sparsest of those boards still had six pieces on it.

I went back through the last cycle of each repetition. In all 18 games both players had at least one turn where they could have played something else. Whether they had anything *better* is another question.

I picked four openings under familiar rules. None of the four boards turned up in the 95,808 positions I used for [the network experiment](variant-results.md). For each opening I played Variant Search against three versions of ML Hybrid, once in each colour. I trained one network with the rules and another without. For the third version I took the first network and hid the rules from it during play. The engine always knew which moves were legal.

| Rules | Training seed | Checkmates | Repetitions |
| --- | ---: | ---: | ---: |
| Kamikaze | 53 | 4 | 2 |
| Kamikaze, Wrap around, Two-way pawns | 54 | 0 | 6 |
| Kamikaze, Wrap around, Jump pawns | 55 | 0 | 6 |
| Kamikaze, Two-way pawns, Jump pawns | 53 | 2 | 4 |

I gave each side 600 ms per move and 60 moves apiece. Four of the six mates came after the [old cutoff](#a-correction-to-the-may-results) of 30 moves each. Raising it again wouldn’t have helped with any of the 18 repetitions.

The hybrids won four and lost two. Only **one of the 12 pairs** finished in both colours. Black won both games, [once with the network](https://www.jasonwillems.com/chaos-chess/?replay=2.c2c4.e7e5.b1c3.g8f6.d2d4.f8b4.e2e4.b4c3.d4e5.d8e7.b2b4.e7e5.d1d4.e5d4.c1e3.d7d5.e1c1.b8c6.c4d5.c8d7.f1c4.e8c8.g1f3.d7e6.d1d8.e6c4.h2h4.h8d8.h1d1.d8d1.a2a4.b7b5.g2g4.b5a4.b4b5.c6b4.f3e5.b4d3.e5d3.c7c5.g4g5.f6e8.f2f4.h7h5.f4f5.a7a5.b5b6.c8b7.e4e5.a5a4.c1d1.a4a3.e3d4.c5d4.d1e2.a3a2.e5e6.a2a1q.e6e7.a1e1.e2f3.e1f2.f3e4.e8d6.e4d3.f2d2) and [once without it](https://www.jasonwillems.com/chaos-chess/?replay=2.c2c4.e7e5.b1c3.g8f6.e2e4.f8c5.d2d4.e5d4.a2a4.d7d5.g2g4.g7g5.b2b4.e8g8.b4c5.b7b5.c4b5.d8d6.f2f4.a7a5.f4g5.h7h5.h2h4.d6g3.e1d2.g3e3.d2c2.e3f2.c1d2.b8c6.e4d5.c6d4.c2c1.c8e6.f1c4.d4b3.c4b3.f2d4.c3d5.d4b2). That’s about as far as I’d take the score. I haven’t played any matches on the eight unseen variants.

[All 24 games, including 22 distinct replays](../experiments/results/friendly-fire-kamikaze-v1/normal-pilot.json) · [Run the pilot](training.md#the-24-game-pilot)

## December 14, 2026 · Does it help to tell the network the rules?

I [trained three pairs of networks](variant-results.md). On the eight unseen combinations, the networks given the rules had a combined RMSE of 0.1592 against a two-ply search. Hiding the rules at test time raised it to 0.1689. Training without them brought it down to 0.1550. The handwritten evaluation scored 0.1167.

The browser still uses the original model. I used the six new networks for [a small set of matches](#how-many-games-finish-at-normal).

## December 14, 2026 · Friendly fire and Kamikaze

I generated [2,840 games](variant-dataset.md#the-first-2840-games) and set aside all 80 games where both rules were in effect. That gives me 2,490 positions to test whether the network can put the two rules together. I have 77,558 positions to train on, 7,905 for validation and 7,855 for a second test under familiar rules.

I found [ten test positions](variant-dataset.md#how-a-pawn-and-a-knight-gave-me-the-same-position) that would have slipped past a check for identical inputs. The board was the same, but the rules had changed. I removed them before exporting the files.

## A correction to the May results

I originally counted every game that hit the move limit as a draw. In the two exp5 confirmation runs, 71 out of 80 games were still in progress when I stopped them after 60 half-moves. The hybrid won seven and lost two. Four games used classic rules, including two of the wins. That leaves five wins, two losses and 69 unfinished games on variants.

Another wrinkle showed up in the training data. Of the 281 validation positions for the exp5 value model, 141 had identical inputs in training. I wouldn’t infer much about performance on unfamiliar rules from the validation score below.

I’ve kept the original numbers here so it’s possible to follow the experiments. In the older tables, “D” includes games that ran out of moves. New sweeps report unfinished games separately.

## Do the five rule inputs change the opening move?

I ran [the opening comparison](../scripts/compare-openings.js) with the rounded weights that ship with the game. Every run starts from the initial position and searches two plies without a clock. The first run uses the handwritten evaluation. The next two give 10% of the leaf score to the network. In the third run I set the five rule inputs to zero at inference time. The move generator, terminal checks and handwritten evaluation always see the actual rules.

| Comparison | Different first move | Same first move |
| --- | ---: | ---: |
| Search alone vs. hybrid | 16 | 15 |
| Hybrid vs. hybrid with the five inputs zeroed | 2 | 29 |

The hybrid chose b3 in every variant with friendly fire and e4 in every variant without it. In four of the 16 disagreements, the handwritten evaluation had two moves tied at the top. The engine uses a deterministic tiebreaker in those cases.

Both changes from zeroing the inputs were b3 to e4. They occurred with Friendly fire and Kamikaze on their own, and with Jump pawns added. Run `node scripts/compare-openings.js 3 19` to see just those two. The numbers are the sums of Friendly fire (1), Kamikaze (2), Wrap around (4), Two-way pawns (8) and Jump pawns (16). The three counts in the Ties column give the number of moves in first place for each evaluation.

Zeroing the inputs tells the network it’s playing ordinary chess. It can still see positions that couldn’t arise in ordinary chess, and the engine can still use those rules to pick which positions to evaluate. This measures how often those five inputs change the first move in this particular search. I’d need games against a control to say anything about strength.

## Methodology Notes

Important benchmarking rules for this repo:

- `--rules random` must be seeded, or repeated runs are not comparable
- engine comparisons should be color-balanced, not just candidate-as-White
- very short runs are useful for smoke tests, not for claims
- offline validation metrics matter, but gameplay benchmarks decide whether a model is actually helping
- wall-clock bounded engine matches must be run sequentially; parallel sweeps distort effective think time and are not trusted for claims

The current benchmark utilities:

- `scripts/benchmark.js`
  Single matchup run
- `scripts/benchmark-sweep.js`
  Color-balanced multi-seed sweep from candidate-engine perspective

## 2026-05-01: Torch MLP Ordering-Only Baseline

### Motivation

The first practical question was not "can we train a model?" It was "can a trained model help the custom variant search engine without making it worse?"

The most conservative integration point so far is move ordering:

- keep the handcrafted search and legality engine
- keep the handcrafted leaf evaluator
- let the model bias move ordering only

That is safer than replacing evaluation outright.

### Model Under Test

- model: `ml/models/exp3-torch-mlp.json`
- training stack: `PyTorch`
- encoding: `canonical`
- integration mode: ordering-only

### Initial Signal

Early one-seed results at `60ms` per move were mildly encouraging but still too noisy to trust. The main lesson from that pass was methodological:

- the seed needed to be fixed
- the comparison needed to be color-balanced

That led to the sweep tooling now in the repo.

## 2026-05-01: Color-Balanced Sweep Infrastructure

### What Changed

- added seeded random-rules support to self-play and benchmark scripts
- added `scripts/benchmark-sweep.js`
- added a candidate-perspective aggregate so color-swapped runs can be compared fairly

This was not model work by itself. It was necessary measurement work.

## 2026-05-01: Early Asymmetric `60ms` Signal

### Setup

- candidate engine: `hybrid`
- reference engine: `search`
- candidate ordering model: `ml/models/exp3-torch-mlp.json`
- candidate ordering weight: `0.15`
- rules: `random`
- move time: `60ms`
- seeds: `exp4-fixed-seed,sweep-1,sweep-2,sweep-3,sweep-4`
- games per seed: `50`

### Aggregate Result

- total games: `250`
- candidate wins: `29`
- reference wins: `25`
- draws: `196`
- candidate score: `0.508`

### Interpretation

This was the first point where the ML path looked plausibly useful instead of purely academic.

But the result is still weak evidence:

- the gain is small
- the draw rate is extremely high
- the run was not color-balanced

So the correct read is:

- promising
- not yet decisive

This result was useful because it justified building better benchmark tooling. It was not strong enough to claim that the hybrid engine was actually better.

## 2026-05-01: Color-Balanced Weight Tuning At `100ms`

### Setup

- candidate engine: `hybrid`
- reference engine: `search`
- candidate ordering model: `ml/models/exp3-torch-mlp.json`
- rules: `random`
- move time: `100ms`
- max plies: `60`
- seeds: `tune-a,tune-b,tune-c`
- games per seed per color: `4`

### Results

- ordering weight `0.05`
  `4W / 3L / 17D`, score `0.521`
- ordering weight `0.10`
  `4W / 3L / 17D`, score `0.521`
- ordering weight `0.15`
  `3W / 5L / 16D`, score `0.458`
- ordering weight `0.20`
  `4W / 3L / 17D`, score `0.521`

### Interpretation

The model was not producing a large stable strength effect on this benchmark family.

What we learned:

- `0.15` was clearly not better here
- `0.05`, `0.10`, and `0.20` behaved identically on this seeded sample
- the ordering model is nudging move choice, but not enough to produce a strong, robust separation yet

## 2026-05-01: Confirmatory Color-Balanced Sweep

### Setup

Two runs on the same benchmark family:

- control: `search` vs `search`
- candidate: `hybrid` vs `search`
- candidate ordering model: `ml/models/exp3-torch-mlp.json`
- candidate ordering weight: `0.10`
- rules: `random`
- move time: `100ms`
- max plies: `60`
- seeds: `confirm-a,confirm-b,confirm-c,confirm-d,confirm-e`
- games per seed per color: `4`

### Results

- `search` vs `search`
  `6W / 6L / 28D`, score `0.500`
- `hybrid` vs `search`
  `7W / 7L / 26D`, score `0.500`

### Interpretation

This is the current best read:

- the learned ordering model does not yet show a confirmed strength gain over plain search at this benchmark budget
- the earlier positive signal did not survive a cleaner confirmatory run
- the parity result is still useful, because it means the model is not obviously damaging search either

One interesting detail:

- in both the control and hybrid runs, the candidate side scored better as Black than as White

That suggests the benchmark family itself carries some side-specific bias under these shallow random-rule settings, which is exactly why the color-balanced aggregate matters.

## 2026-05-01: Full-Coverage Search-Teacher Dataset (`exp4`)

### Motivation

The previous best model (`exp3`) had an avoidable weakness:

- it came from `search vs heuristic`
- only the search side produced real `searchScore` labels
- effective search-label coverage was only about `50%`

So the next experiment moved to:

- `search vs search`
- canonical encoding
- search-only targets
- deeper teacher settings than the earlier light runs

### Dataset

- self-play games: `36`
- rules: `random`
- move time: `120ms`
- max depth: `5`
- max plies: `40`
- total training samples after export: `1372`
- search-score coverage: `1.0`

### Immediate Result

This teacher dataset was a real quality jump.

Compared with the earlier `exp3` teacher:

- label coverage improved from about `0.5` to `1.0`
- validation correlation improved materially for both linear and neural models

## 2026-05-01: `exp4` Offline Model Comparison

### Models

- Torch `linear`
- Torch `mlp` with hidden size `64`
- Torch `mlp` with hidden size `128`
- Torch `dense` with hidden sizes `128,64`

### Results

- `exp4` Torch `linear`
  RMSE `0.2349`, Pearson `0.9159`
- `exp4` Torch `mlp64`
  RMSE `0.2257`, Pearson `0.9179`
- `exp4` Torch `mlp128`
  RMSE `0.2263`, Pearson `0.9149`
- `exp4` Torch `dense 128x64`
  RMSE `0.2312`, Pearson `0.9110`

### Interpretation

Two useful conclusions came out of this:

- better teacher data mattered more than simply making the network deeper
- the best model on this dataset was still the simpler one-hidden-layer `mlp64`

That is a good ML result, not a disappointing one. It means the project is actually measuring tradeoffs instead of assuming that more layers automatically help.

## 2026-05-01: `exp4` Gameplay Check

### Setup

- candidate engine: `hybrid`
- reference engine: `search`
- candidate ordering model: `ml/models/exp4-torch-mlp64.json`
- candidate ordering weight: `0.10`
- rules: `random`
- move time: `100ms`
- max plies: `60`
- seeds: `confirm-a,confirm-b,confirm-c,confirm-d,confirm-e`
- games per seed per color: `4`

### Result

- `hybrid` vs `search`
  `7W / 7L / 26D`, score `0.500`

### Interpretation

This is the current bottleneck:

- the stronger offline model did **not** yet turn into a stronger playing engine
- that points more toward integration and target-design limits than raw model-fit limits

The strongest current interpretation is:

- data quality improved
- offline value prediction improved
- gameplay strength did not move clearly yet

## 2026-05-01: Deeper-Model Support

The repo now supports a deeper Torch model format:

- `--model dense`
- `--hidden-sizes 128,64`

That model format is now supported in:

- Torch training
- Python evaluation
- JS runtime inference for hybrid search

The first dense run did not beat `mlp64`, but the support is now in place for future experiments.

## 2026-05-01: Teacher-Labeled Asymmetric Trajectories (`exp5`)

### Motivation

The `exp4` dataset solved score coverage, but it still had weak outcome diversity:

- it used `search vs search`
- only `5/36` games ended decisively

So the next step was to separate:

- trajectory generation
- teacher labeling

That allowed the project to generate more decisive games with asymmetric play, while still labeling every position with a stronger search teacher.

### What Changed

The self-play pipeline now supports:

- a trajectory bot pair
- an independent teacher search process
- exported `teacherScore`, `teacherDepth`, `teacherNodes`, and `teacherMove`
- dataset export against `teacherScore` instead of only `searchScore`

### Dataset

`exp5` combined two mirrored runs:

- `search` vs `heuristic`
- `heuristic` vs `search`

Teacher settings:

- teacher bot: `search`
- teacher move time: `140ms`
- teacher max depth: `5`

Combined outcome summary:

- games: `40`
- decisive games: `13`
- active/nonterminal at ply cap: `27`

This was a better supervision mix than `exp4`:

- full teacher-score coverage remained at `1.0`
- decisive outcomes increased materially
- the trajectories were less homogeneous than `search vs search`

## 2026-05-01: `exp5` Offline Model Comparison

### Datasets

- `exp5-searchonly`
  teacher-score target only
- `exp5-blend9010`
  `0.9 * teacherScore + 0.1 * outcome`

### Results

- `exp5-searchonly-mlp64`
  RMSE `0.1955`, Pearson `0.9371`
- `exp5-blend9010-mlp64`
  RMSE `0.1917`, Pearson `0.9394`

### Interpretation

This was the best offline result so far.

Compared with the strongest earlier `exp4` model:

- the target fit improved substantially
- the outcome-blended variant was slightly better than pure teacher-score regression

That gave the first strong reason to test blended evaluation in gameplay again.

## 2026-05-01: `exp5` Gameplay Results

### Candidates

- `exp5-searchonly-mlp64` as ordering-only guidance
- `exp5-blend9010-mlp64` as a light leaf-eval blend

### Tuning Sweep

At `100ms`, random rules, seeds `tune-a,tune-b,tune-c`:

- `exp5-searchonly` ordering-only, weight `0.10`
  `4W / 4L / 16D`, score `0.500`
- `exp5-blend9010` leaf blend, weight `0.10`
  `4W / 3L / 17D`, score `0.521`

### Confirmatory Sweeps

At `100ms`, random rules, `4` games per seed per color:

- seeds `confirm-a..confirm-e`
  `3W / 0L / 37D`, score `0.537`
- seeds `verify-a..verify-e`
  `4W / 2L / 34D`, score `0.525`

### Current Best Read

This is the first model configuration that looks strong enough to expose in the product:

- it beats plain `Variant Search` on multiple independent color-balanced seed families
- the edge is modest, not dramatic
- the best configuration is **not** the pure ordering model
- the best configuration so far is:
  `exp5-blend9010-mlp64` with a `0.10` model blend

Across the two larger confirmatory seed families, that engine scored above parity against plain `Variant Search`.

## 2026-05-01: Product Promotion

The repo now includes a curated browser model artifact:

- `assets/models/variant-ml-hybrid-v1.json`

That model is:

- derived from `exp5-blend9010-mlp64`
- minified and rounded for browser use
- wired into the app as `Variant ML Hybrid`

This is an important threshold for the project:

- the ML work is no longer only offline infrastructure
- there is now a playable, model-backed engine in the product itself

## Current Best Read

As of now:

- the learned models clearly learn something offline
- the canonical encoding was a real improvement
- full-coverage search-vs-search teacher data was another real improvement
- teacher-labeled asymmetric trajectories were another real improvement
- ordering-only guidance is the safest integration mode so far
- a light outcome-blended leaf evaluator is now modestly stronger than plain variant search on repeated seed families

## Next Benchmarking Step

The next useful experiment is no longer "can we get above parity at all?" The next step is to make that edge larger and more stable.

Questions to answer:

- does a slightly different outcome/search blend outperform `0.90 / 0.10`?
- can a stronger teacher pass or a larger dataset push the live edge above the current modest margin?
- is policy-style supervision the next lever now that value-only regression finally produced a positive gameplay signal?

## 2026-05-01: `exp6` Policy-Style Move Ordering

### Motivation

By the end of `exp5`, value modeling had clearly crossed the line from "toy" to "useful," but the live edge was still small and unstable.

That suggested a different bottleneck:

- the engine needed help valuing positions
- but it also needed help deciding which legal moves to search first

So `exp6` introduced a policy-style path instead of another round of value-only regression.

### Data And Representation

New infrastructure added for `exp6`:

- self-play samples now preserve full `stateSnapshot` data
- `src/move-encoder.js` encodes legal candidates directly
- `scripts/export-policy-dataset.js` expands trajectories into teacher-labeled candidate sets
- `scripts/train-policy-model-torch.py` trains grouped listwise policy models

Policy representation:

- board-state features: `842`
- move-specific features: `220`
- total candidate vector length: `1062`

The move-specific block includes:

- from-square, to-square, and capture-square planes
- moving-piece, captured-piece, and promotion one-hots
- move flags for capture, friendly capture, castle, en passant, wrap, and promotion
- normalized move deltas plus legal-move-count context

### Teacher Setup

For `exp6`, the policy teacher was the current shipped value-hybrid engine:

- teacher bot: `hybrid`
- teacher model: `assets/models/variant-ml-hybrid-v1.json`
- teacher blend: `0.10`

Trajectory generation mixed several player pairings to widen the state distribution:

- `search vs heuristic`
- `heuristic vs search`
- `search vs search`

Combined dataset:

- `54` self-play games
- `2394` labeled positions
- `74354` legal candidates
- average legal move count: `42.14`

### Model Comparison

Grouped listwise policy training on the same split:

- `exp6-policy-mlp256`
  top-1 `0.7307`, mean teacher probability `0.6471`
- `exp6-policy-dense256x128`
  top-1 `0.7265`, mean teacher probability `0.6395`
- `exp6-policy-dense512x256x128`
  top-1 `0.7161`, mean teacher probability `0.6537`

Important read:

- the best policy model was the simpler `mlp256`
- more depth did not help
- grouped listwise supervision worked much better than the earlier flat pilot path

### Online Integration Attempts

First attempt:

- use the policy model for move ordering at every searched node

Result:

- too aggressive
- moderate weights often made the engine worse against plain `Variant Search`

That suggested distribution shift:

- the policy model was trained on actual game positions
- but full-tree integration forced it to rank deeper search states it had never really seen

### Root-Limited Policy Guidance

To test that theory, search integration gained `policyMaxPly`, which caps how deep the policy model is allowed to influence move ordering.

Best promising configuration:

- policy model: `exp6-policy-mlp256`
- policy weight: `10`
- policy max ply: `0` (root only)

Matched-seed comparison at `60ms`, random rules, `3` games per seed per color, seeds `exp6rt1..exp6rt3`:

- baseline hybrid vs search
  `1W / 2L / 15D`, score `0.472`
- root-only policy hybrid vs search
  `3W / 1L / 14D`, score `0.556`

This was the first sign that root-only policy guidance could help without destabilizing deeper search.

### Independent Verification

Independent seeds `exp6rv1..exp6rv4`, `4` games per seed per color, same `60ms` budget:

- baseline hybrid vs search
  `2W / 1L / 29D`, score `0.516`
- root-only policy hybrid vs search
  `2W / 1L / 29D`, score `0.516`

### Current Read

`exp6` is a real technical improvement to the repo even though it is not yet a product promotion:

- the repo now supports full teacher-labeled policy training
- the move-ordering model is strong offline
- root-only guidance is the most defensible live integration tried so far
- but the online edge is not stable enough yet to replace the shipped `Variant ML Hybrid`

So the honest conclusion is:

- `exp6` upgraded the ML architecture substantially
- it did **not** yet produce a consistently stronger public engine

### Next Step After `exp6`

The next useful experiments are:

- more teacher data, especially from stronger or more varied teachers
- depth-aware policy schedules instead of a hard root cutoff
- joint value-plus-policy training
- policy fine-tuning specifically on positions where search is currently indecisive

## 2026-05-01: `exp6b` Disagreement-Focused Policy Fine-Tuning

### Motivation

The first `exp6` policy models were trained on all teacher-labeled positions.

That is broad, but it also spends a lot of capacity on positions where:

- plain `Variant Search` already agrees with the stronger hybrid teacher
- a learned root prior cannot change anything meaningful

So the next refinement was to train on the positions that actually matter:

- `engine == search`
- `move != teacherMove`

That turns the policy task into "learn where plain search is wrong," which is a much more targeted signal for root-only guidance.

### Datasets

Two filtered exports were created from the same `exp6` corpus:

- `exp6-search-disagree`
  all search-vs-teacher disagreement positions
- `exp6-search-disagree-early`
  the same, but capped to `ply <= 24`

Sizes:

- `exp6-search-disagree`
  `966` positions, `31692` candidates
- `exp6-search-disagree-early`
  `589` positions, `21982` candidates

### Offline Results

Using the same listwise `mlp256` policy trainer:

- `exp6-search-disagree-mlp256`
  top-1 `0.6839`, mean teacher probability `0.5880`
- `exp6-search-disagree-early-mlp256`
  top-1 `0.7542`, mean teacher probability `0.6622`

Important read:

- the early disagreement slice was the strongest offline policy model so far
- that result was better than the broader `exp6-policy-mlp256` model
- so the filtering idea was not noise; it created a cleaner supervised problem

### Online Results

Root-only integration, `60ms`, random rules, seeds `exp6hd1..exp6hd3`:

- baseline hybrid vs search
  `1W / 1L / 16D`, score `0.500`
- disagreement-early model, root-only, weight `10`
  `0W / 1L / 17D`, score `0.472`
- disagreement-early model, root-only, weight `15`
  `0W / 1L / 17D`, score `0.472`

### Interpretation

This is a useful failure, not wasted work.

What it means:

- disagreement-focused policy supervision clearly improves the offline task
- but the offline target is still not perfectly aligned with stronger live play
- simply becoming better at imitating the teacher on filtered root positions is not enough on its own

That points to the next real gap:

- we likely need better *search-state matching*, not just better label curation
- root-time positions from played games are still not the same as the states the engine most struggles with under time pressure

### Updated Read After `exp6b`

The strongest current policy story is:

- broad listwise policy training works
- root-only integration is much safer than full-tree policy ordering
- targeted disagreement filtering improves offline top-1 substantially
- but none of the policy variants are yet stable enough online to replace the shipped value-hybrid engine

## 2026-05-01: `exp6c` Top-K Root Reranking

One more integration defense was added after `exp6b`:

- let policy touch only the root
- and only rerank the top heuristic candidates instead of the full legal move list

This was implemented as `policyTopK`.

Idea:

- preserve the search engine's tactical priors
- let the model act more like a precision reranker than a global reorderer

Result on a small matched seed family at `60ms`, seeds `exp6tk1..exp6tk3`:

- baseline hybrid vs search
  `2W / 0L / 16D`, score `0.556`
- root-only policy, full candidate list
  `0W / 0L / 18D`, score `0.500`
- root-only policy, top-`6` rerank
  `1W / 0L / 17D`, score `0.528`

Interpretation:

- the top-`6` rerank was safer than unrestricted root-only policy on that seed family
- but it still did not beat the baseline there
- so `policyTopK` is a useful control surface, not yet a breakthrough

## 2026-05-01: `exp6d` Soft-Policy Distillation

### Motivation

The one-hot policy path may still be too lossy:

- it only tells the student which move won
- it throws away how much better that move was than the alternatives

So the next step was to expose full teacher root scores from search and train against a softened move distribution instead of a one-hot label.

### New Infrastructure

Added:

- `searchPosition(..., { includeRootScores: true })`
- `scripts/export-policy-distill-dataset.js`
- `scripts/train-policy-distill-torch.py`

This allows:

- rerunning a stronger teacher on saved root states
- collecting scored legal candidates
- converting those scores into a soft target distribution
- training a student against the whole preference distribution

### First Distillation Attempt

Dataset:

- early disagreement slice from `exp6`
- teacher: `Variant ML Hybrid`
- temperature: `220`

Observation:

- the target was far too flat
- mean best-move target probability was only about `0.051`

That made the soft target too close to uniform for a practical reranker.

### Sharpened Distillation

Refined settings:

- temperature: `80`
- truncate target mass to teacher top `6` moves

This improved the target shape materially:

- mean best-move target probability: about `0.219`
- mean entropy dropped substantially

### Offline Result

Model:

- `exp6-distill-early-top6-mlp256`

Validation:

- top-1 `0.6695`
- mean teacher probability `0.1897`

Compared with the best one-hot early-disagreement policy model:

- the distillation model was worse on top-1
- but it tracked a richer target and was still worth testing online

### Online Result

Root-only, top-`6` reranking, `60ms`, seeds `exp6sd1..exp6sd3`:

- baseline hybrid vs search
  `0W / 1L / 17D`, score `0.472`
- distilled root-only top-`6` rerank
  `1W / 1L / 16D`, score `0.500`

### Interpretation

This was another useful partial result:

- richer teacher targets did not break through decisively
- but they did recover some of the gap relative to baseline
- the main limitation still appears to be live search-state mismatch, not lack of policy-training machinery

## 2026-05-01: Calibrated Shortlist Policy Reranking

### Motivation

The shortlist policy models looked better offline than they did online, so the next hypothesis was not "bigger network."

It was "runtime mismatch."

Two concrete mismatches were addressed:

- grouped policy logits were being consumed as raw scalar scores
- shortlist-trained models were seeing full legal-move counts at runtime instead of shortlist counts

### Runtime Changes

Search ordering gained:

- optional shortlist softmax conversion
- optional confidence-gap gating before policy pressure is applied
- optional shortlist-count feature mode so the policy model can see the same legal-move-count semantics it saw during training

### Benchmark Hygiene Lesson

An early attempt to compare these variants in parallel produced obviously conflicting results.

That was not a model signal. It was a methodology bug:

- these searches are wall-clock bounded
- parallel runs steal CPU from each other
- that changes effective search depth

From this point on, the repo treats sequential color-balanced sweeps as the only valid evidence for engine-strength comparisons.

### Sequential Results

Matched seeds `exp6sl1..exp6sl3`, `60ms`, `3` games per seed per color:

- baseline `Variant ML Hybrid` vs `search`
  `2W / 1L / 15D`, score `0.528`
- shortlist one-hot policy, raw logits, old full-count mismatch
  `0W / 1L / 17D`, score `0.472`
- shortlist one-hot policy, raw logits, shortlist-count fix
  `1W / 1L / 16D`, score `0.500`
- shortlist one-hot policy, softmax reranking, shortlist-count fix
  `2W / 1L / 15D`, score `0.528`

Independent seeds `exp6sv1..exp6sv4`, `60ms`, `4` games per seed per color:

- baseline `Variant ML Hybrid` vs `search`
  `2W / 3L / 27D`, score `0.484`
- shortlist one-hot policy, raw logits, shortlist-count fix
  `2W / 3L / 27D`, score `0.484`
- shortlist one-hot policy, softmax reranking, shortlist-count fix
  `2W / 4L / 26D`, score `0.469`

### Interpretation

This was still a useful result even though it was not a win:

- the feature-count mismatch was real
- fixing it removed a clear avoidable failure mode
- calibrated reranking was safer than the old raw-logit path on the first seed family
- but it still did not create a stable edge on independent seeds

So the online problem was not just inference calibration.

## 2026-05-01: Broad Candidate-Score Regression (`exp7`)

### Motivation

The next idea was to stop asking a grouped classifier to act like a scalar move scorer.

Instead:

- rerun the teacher search
- keep teacher root-score deltas per candidate
- train a pointwise regressor directly on move desirability

This better matches how the runtime search loop actually consumes move scores.

### Dataset

Source:

- `exp6-distill-early-top6-*`

Converted with:

- `scripts/export-candidate-score-dataset.js`
- target field: `targetScoreDelta`
- search scale: `300`

Totals:

- `21982` candidate samples
- `589` positions
- average legal candidates per position: about `37.3`

### Offline Result

Models:

- `exp7-candidate-score-linear`
  RMSE `0.1142`, Pearson `0.9392`
- `exp7-candidate-score-mlp256`
  RMSE `0.0723`, Pearson `0.9762`

This was one of the strongest offline fits in the repo so far.

### Online Result

Matched seeds `exp6sl1..exp6sl3`, `60ms`, `3` games per seed per color:

- root-only top-`6` reranking, weight `200`
  `1W / 1L / 16D`, score `0.500`
- root-only full-list reranking, weight `200`
  `1W / 2L / 15D`, score `0.472`
- root-only top-`6` reranking, weight `80`
  `1W / 1L / 16D`, score `0.500`

### Interpretation

This was another strong negative result:

- the model clearly learned the teacher root-score structure offline
- but even a well-fit pointwise scorer did not convert into a clear live strength gain

That made the remaining gap look even more like search integration dynamics rather than simple target quality.

## 2026-05-01: Shortlist-Aligned Candidate-Score Regression (`exp8`)

### Motivation

The broad candidate-score regressor still trained on full candidate lists, while the runtime reranker usually only touches a top shortlist.

So the next step was to align everything:

- teacher root scores restricted to the runtime top-`6` shortlist
- candidate features encoded with shortlist count
- runtime reranking using the same shortlist-count semantics

### Dataset

Distilled shortlist export:

- `589` positions
- `3517` candidate samples
- average candidates per position: about `5.98`

Teacher settings:

- teacher: `Variant ML Hybrid`
- move time: `140ms`
- max depth: `5`
- soft-target temperature: `80`
- teacher target top-`K`: `6`
- runtime shortlist top-`K`: `6`

### Offline Result

Models:

- `exp8-candidate-score-linear`
  RMSE `0.1846`, Pearson `0.8553`
- `exp8-candidate-score-mlp256`
  RMSE `0.1661`, Pearson `0.8853`

This was weaker offline than the broader `exp7` regressor, which is expected because it traded dataset size for alignment.

### Online Result

Matched seeds `exp6sl1..exp6sl3`, `60ms`, `3` games per seed per color:

- shortlist-aligned candidate-score regressor, root-only top-`6`, shortlist-count mode, weight `200`
  `0W / 1L / 17D`, score `0.472`

### Interpretation

This experiment tightened the entire loop:

- same shortlist at train time and runtime
- same legal-move-count semantics
- direct teacher root-score supervision

And it still did not produce a live gain.

That is a valuable conclusion:

- we are no longer losing obvious performance to careless train/runtime mismatch
- the next step probably needs richer search-aware ranking targets or different integration objectives, not just more of the same data

## 2026-05-01: Pairwise Move Ranking (`exp9`)

### Motivation

The next question was whether the failure mode was still partly objective mismatch.

Value regression learns position quality.
Listwise policy learns "which move wins this candidate set."
Candidate-score regression learns an absolute move score.

But move ordering is often even simpler:

- prefer move `A` over move `B`

So the next path trained a scalar candidate scorer with a weighted pairwise ranking loss instead of one-hot imitation or pointwise score regression.

### Dataset Variants

Both datasets came from the shortlist-aligned distillation set `exp8`.

Two pairwise constructions were exported:

- `best_vs_rest`
  only compare the teacher-best move against each alternative
- `all_pairs`
  compare every ordered candidate pair

Both used score-gap weighting by default.

Counts:

- `best_vs_rest`
  `2928` total pairs
- `all_pairs`
  `8766` total pairs

### Offline Result

Models:

- `exp9-bestrest-pairwise-mlp256`
  - validation pair accuracy `0.9542`
  - held-out top-1 reconstruction `0.8729`
- `exp9-allpairs-pairwise-mlp256`
  - validation pair accuracy `0.9559`
  - held-out top-1 reconstruction `0.9153`

This was the strongest held-out move-ordering fidelity in the repo so far.

### Online Result

Short tuning family `exp9pa1..exp9pa3`, `60ms`, `2` games per seed per color:

- baseline `Variant ML Hybrid` vs `search`
  `1W / 1L / 10D`, score `0.500`
- `all_pairs`, root-only top-`6`, shortlist-count mode, weight `20`
  `1W / 1L / 10D`, score `0.500`
- `all_pairs`, root-only top-`6`, shortlist-count mode, weight `40`
  `0W / 1L / 11D`, score `0.458`
- `all_pairs`, root-only top-`6`, shortlist-count mode, weight `80`
  `1W / 1L / 10D`, score `0.500`
- `best_vs_rest`, root-only top-`6`, shortlist-count mode, weight `20`
  `3W / 1L / 8D`, score `0.583`

Independent family `exp6sv1..exp6sv4`, `60ms`, `4` games per seed per color:

- baseline `Variant ML Hybrid` vs `search`
  `2W / 3L / 27D`, score `0.484`
- `best_vs_rest`, root-only top-`6`, shortlist-count mode, weight `20`
  `2W / 3L / 27D`, score `0.484`

### Interpretation

This was another important result:

- the pairwise loss clearly improved offline ordering quality
- `all_pairs` generalized best offline
- a `best_vs_rest` model produced the best short-run live spike of this round
- but that spike disappeared on the independent confirmatory seed family

So pairwise ranking improved the modeling story and the offline metrics, but still did not produce a stable online edge.

## 2026-05-01: Probability-Gap Pairwise Weighting (`exp10`)

### Motivation

The previous pairwise run weighted comparisons by teacher score gaps.

That may overemphasize numerically large search-score differences that do not always translate cleanly into better ordering decisions.

So the next variation used:

- `best_vs_rest`
- probability-gap weighting instead of score-gap weighting

### Offline Result

Model:

- `exp10-bestrest-probgap-mlp256`

Validation:

- pair accuracy `0.9542`
- held-out top-1 reconstruction `0.8729`

This landed almost exactly on top of the score-gap `best_vs_rest` run offline.

### Online Result

Short tuning family `exp9pa1..exp9pa3`, `60ms`, `2` games per seed per color:

- `best_vs_rest`, probability-gap weighting, root-only top-`6`, shortlist-count mode, weight `20`
  `0W / 1L / 11D`, score `0.458`

### Interpretation

This was useful because it narrowed the search:

- weighting by score gap versus probability gap did not meaningfully change the offline picture
- and it did not rescue the online result

So the main issue still looks like search integration dynamics, not this specific pair-weight definition

## 2026-05-01: Hard-Position Mining (`exp11`)

### Motivation

At this point the repo had several families of models that looked good offline but flattened out online.

So the next question became:

- are we training on too many easy positions?

The first hard-mining pass focused on states where the current engine and the stronger teacher disagreed by a meaningful amount.

### Mining Rule

The first hard slice used:

- self-play corpus: `exp6-selfplay`
- engine filter: `search`
- only disagreement positions
- `maxPly <= 24`
- `teacherGap = teacherScore - searchScore >= 40`
- shortlist-aligned teacher rerun with `candidateTopK = 6`

That yielded:

- `130` shortlist-aligned distilled positions
- `772` candidate rows
- average legal candidates per position: about `5.96`

The teacher root-margin distribution on this hard slice still varied a lot:

- median root margin: about `15.35`
- 75th percentile: about `47.51`

So the hard slice was genuinely tougher, but not uniformly decisive.

### Pairwise Training

Two hard-slice pairwise models were trained:

- `exp11-hard40-bestrest-pairwise-mlp256`
  - validation pair accuracy `0.9297`
  - held-out top-1 reconstruction `0.7692`
- `exp11-hard40-allpairs-pairwise-mlp256`
  - validation pair accuracy `0.9475`
  - held-out top-1 reconstruction `0.8462`

Compared with the broader `exp9` pairwise runs, these were weaker offline. That is expected because the dataset was much smaller and more selective.

### Online Result

Short tuning family `exp9pa1..exp9pa3`, `60ms`, `2` games per seed per color:

- baseline `Variant ML Hybrid` vs `search`
  `1W / 1L / 10D`, score `0.500`
- hard-slice `all_pairs`, root-only top-`6`, shortlist-count mode, weight `20`
  `2W / 1L / 9D`, score `0.542`

Independent family `exp6sv1..exp6sv4`, `60ms`, `4` games per seed per color:

- hard-slice `all_pairs`, root-only top-`6`, shortlist-count mode, weight `20`
  `2W / 4L / 26D`, score `0.469`

### Interpretation

This was still useful:

- the hard-mined model outperformed the broader pairwise models on the short tuning family
- so mining harder states does look directionally correct
- but the gain still did not survive the independent confirmatory family

That suggests the next step is not "stop mining hard positions."

It is:

- iterate the hard-mining thresholds
- refresh the mined slice from newer engines
- or combine hard mining with a richer integration rule such as confidence-aware gating
