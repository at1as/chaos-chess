# The rules of Chaos Chess

[Play a game](https://www.jasonwillems.com/chaos-chess/?play=1) and select **New game** to change the rules. You can combine all five. Leaving your king in check is always illegal.

## Friendly fire

You can take your own pieces, with the exception of your king. For example, White can open by moving the bishop from f1 to e2, taking the pawn that’s in the way. The king can take one of his own pieces as long as he ends up on a safe square.

## Kamikaze

Both pieces disappear in a capture. This has the slightly inconvenient side effect that your king can no longer take anything.

If you take a piece with a pawn on the last rank, there’s no pawn left to promote. And yes, if you also turn on friendly fire, you can lose two of your own pieces in one move.

## Wrap around

The a and h files are neighbours. A knight on a5 can get to g6 in one move. Pawns can capture diagonally across the edge. The top and bottom of the board stay where they are.

I made an exception for check. A rook on a1 can move across the edge to h1, but if the opposing king is on h1 and there’s a piece on d1, the king is safe from the rook.

## Two-way pawns

Pawns can move backwards and capture diagonally backwards. You still have to make it to the other end of the board to get promoted. Retreating to your own back rank accomplishes very little.

## Jump pawns

You can move a pawn two squares at a time, even if it’s already moved. Both squares have to be empty.

En passant still works. With two-way pawns enabled, White could retreat from e5 to e3. A black pawn on d5 could then capture it by moving to e4 on the very next turn. [Here’s what that looks like.](https://www.jasonwillems.com/chaos-chess/?replay=24.e2e4.a7a6.e4e5.d7d5.e5e3.d5e4)

## Ending a game

Checkmate wins. Stalemate, threefold repetition, and bare kings (only the two kings remaining) are draws. The game doesn’t adjudicate the fifty-move rule or other insufficient-material endgames, since variant rules can change what can force mate.
