# Chaos Chess

[Play today’s puzzle](https://www.jasonwillems.com/chaos-chess/) · [Play against the computer](https://www.jasonwillems.com/chaos-chess/?play=1)

One of the first things you learn in chess is that you have to move a pawn to get your bishop out. But what if you could just take the pawn?

[![White to move in a game of Chaos Chess with friendly fire enabled](assets/chaos-chess-screenshot.png)](https://www.jasonwillems.com/chaos-chess/?puzzle=2026-12-13)

I made five changes to the rules of chess. You can turn them on individually or, if you’re feeling particularly ambitious, [all at once](https://www.jasonwillems.com/chaos-chess/?play=31).

- **Friendly fire** lets you take your own pieces, with the exception of your king.
- **Kamikaze** costs you the piece you capture with. Trading a queen for a pawn gets expensive fairly quickly.
- **Wrap around** connects the left and right edges of the board. You can move across the seam, but you can’t give check across it.
- **Two-way pawns** can move and capture backwards.
- **Jump pawns** can advance two squares on any turn, provided both squares are empty.

There’s a [mate in one](https://www.jasonwillems.com/chaos-chess/) every day. If you’re in the middle of a game and think a friend could do a better job getting you out of trouble, **Share** gives them your position to play against the computer. You can also send a replay.

[The finer points of the rules](docs/rules.md) include what happens to en passant when a pawn can move two squares backwards.

## Playing against the computer

Stockfish plays the one version of chess here that already has a perfectly good chess engine. That left me with 31 others.

I wrote a search engine for the variants and used it to generate training data for a small neural network. The two share the work in **ML Hybrid**, the default opponent for variant games. You can switch to **Variant Search** to play without the network. Both run in your browser.

Does the network help? My first set of results looked encouraging until I went back through the games. Of the 80 I’d used to confirm the result, **71 were still in progress** when the benchmark stopped them. I’m still working on it.

[How the AI works](docs/how-the-ai-works.md) · [Experiment log](docs/experiment-log.md) · [Training instructions](docs/training.md)

## Running locally

With Python 3 installed, run `make serve` and open [localhost:8000](http://localhost:8000/). The game, puzzles and trained model are included in the checkout.

- `make test` runs the Node.js tests, including a check that each of the 365 puzzles has exactly one solution.
- `make check` checks the JavaScript and Python files.
- `make benchmark-sweep` plays two short games with the engines switching sides. It takes a few seconds.
- `python3 scripts/browser-smoke.py` tests the running site with Python Playwright and Chrome.

The daily puzzle follows your local date. The sequence repeats after 365 days. A shared puzzle link specifies the date. Game links contain the rules and moves, up to 256 moves per side. Two-player games use one board.

The classic engine is the lite, single-threaded build of [Stockfish.js](https://github.com/nmrugg/stockfish.js) from the [stockfish 18.0.7 package](https://www.npmjs.com/package/stockfish/v/18.0.7). Its [GPLv3 license](vendor/stockfish/Copying.txt) is included.
