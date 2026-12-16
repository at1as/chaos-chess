# How the engine picks a move

I gave White [a particularly bad opening](https://www.jasonwillems.com/chaos-chess/?play=1.e1d1). With Friendly fire on, the king can take his own queen. I wanted to know how bad the network thought this was.

| After 1. Kxd1 | Score for White |
| --- | ---: |
| Handwritten evaluation | −1,005 |
| Neural network | −139 |
| ML Hybrid | −918 |

Both evaluators would prefer to be Black. The network is considerably less bothered about it.

These are rounded scores for the position on the board, before looking at Black’s replies. A pawn starts at 100 in the [handwritten evaluation](../src/computer-engines.js). The score also accounts for where the pieces are, mobility, check and castling rights. White has managed to lose both castling rights in the same move.

You can try another move by changing `e1d1` below. Run this from the root of the repo.

```sh
node <<'JS'
const {ChessGame} = require("./src/engine.js");
const {playMove} = require("./src/challenges.js");
const {evaluateState, createValueModelEvaluator} = require("./src/computer-engines.js");
const predict = createValueModelEvaluator(require("./assets/models/variant-ml-hybrid-v1.json"));

const game = new ChessGame({friendlyFire: true});
playMove(game, "e1d1");
const handwritten = evaluateState(game.state, "w");
const network = predict(game.state, "w");
console.log(handwritten, Math.round(network), Math.round(0.9 * handwritten + 0.1 * network));
JS
```

## Where the network gets a vote

```mermaid
flowchart TD
    UI["Board and selected rules"] --> Opponent{"Computer opponent"}
    Opponent -->|Stockfish| Classic["Stockfish worker · ordinary chess only"]
    Opponent -->|Heuristic| One["Variant worker · one move ahead"]
    Opponent -->|Variant Search or ML Hybrid| Search["Variant worker · iterative deepening and alpha-beta"]
    Search --> Leaf{"Position at the end of a line"}
    Leaf -->|Game over| Result["Score the result"]
    Leaf -->|Still playing| Hand["Handwritten evaluation"]
    Leaf -->|Still playing, ML Hybrid only| Model["842 inputs → 64 tanh units → 1 score"]
    Hand -->|Variant Search| Score["Position score"]
    Hand -->|90%| Mix["ML Hybrid"]
    Model -->|10%| Mix
    Mix --> Score
```

[The rules engine](../src/engine.js) generates legal moves. The [search](../src/computer-engines.js) considers each promotion separately, searches one half-move deep, then two, and so on. It caches scores in a transposition table. If the game is still going at the end of a line, the first move gets small bonuses for things like castling and giving check.

I used to give the engine a million points for checkmate. It was quite happy to collect them eight moves later. Now I deduct one point per half-move to mate. If it’s going to lose, it gets the same incentive to put it off. Neither the network nor the move bonuses get a say once the game is over.

If time runs out partway through a depth, the engine uses the last depth it finished. If it couldn’t finish even one, it has already picked a move using the one-ply heuristic. You can play that heuristic on its own by selecting **Heuristic**.

[The browser](../src/opponent.js) runs the search in a [Web Worker](../src/variant-worker.js). ML Hybrid loads the [weights](../assets/models/variant-ml-hybrid-v1.json) once per worker. If the file fails to load, the game switches to Variant Search and tells you. Undoing a move cancels any pending reply.

## What the network sees

The [position encoder](../src/position-encoder.js) rotates the board 180° when Black is to move. The first six piece planes always belong to the player about to move.

| Input | Count |
| --- | ---: |
| Six piece types × two sides × 64 squares | 768 |
| Perspective flag, always 1 in this encoding | 1 |
| Castling rights | 4 |
| En passant target square | 64 |
| Five rule switches | 5 |
| **Total** | **842** |

All 842 inputs are either zero or one. In the starting position with Friendly fire on, only 38 are ones. I can get the same result by adding up the weights for the 32 pieces, four castling rights, the perspective flag and Friendly fire. I add them in their original order so I get the same floating-point result. The trainer still gets the full vector.

The model predicts a value for the player to move. The engine clips it to ±0.995, applies `600 × atanh(value)` to put it back on the search scale, and flips the sign if the player who started the search is on the other side. That last step matters in the example above. It’s Black’s turn, but I asked for White’s score.

## Where the weights come from

[Self-play](../scripts/selfplay.js) records each position and the move played. A second search can spend longer on the same position and supply a teacher score. The [exporter](../scripts/export-dataset.js) combines that score with the eventual result. The [PyTorch trainer](../scripts/train-value-model-torch.py) writes a checkpoint and a JSON copy of the weights. The game uses a rounded copy of the JSON.

I also tried predicting which moves to search first. The [move encoder](../src/move-encoder.js) adds 220 features to the position, giving those models 1,062 inputs. Those experiments run from the command line. The browser only uses the value network.

[Training instructions](training.md) · [Results and limitations](ml-status.md) · [Experiment log](experiment-log.md)
