(function () {
  "use strict";

  const classic = new ChessPlusAI.ClassicEngine({workerUrl: "./vendor/stockfish/stockfish-18-lite-single.js"});
  const stockfish = new ChessPlusComputer.StockfishAdapter({classicEngine: classic});
  let worker;
  let analysisWorker;
  let cancel;
  let generation = 0;
  let cfSeq = 0;

  function stop() {
    generation++;
    if (cancel) cancel();
    cancel = null;
    if (worker) worker.terminate();
    worker = null;
    if (analysisWorker) analysisWorker.terminate();
    analysisWorker = null;
    classic.reset();
  }

  function variant(state, engine, moveTime, historyStates) {
    return new Promise((resolve, reject) => {
      if (!worker) worker = new Worker("./src/variant-worker.js");
      cancel = () => resolve(null);
      worker.onerror = () => reject(new Error("The chess engine couldn’t start."));
      worker.onmessage = ({data}) => {
        cancel = null;
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      worker.postMessage({state, engine, moveTime, historyStates});
    });
  }

  async function request(game, engine, moveTime) {
    const token = generation;
    try {
      const historyStates = game.history.map(entry => entry.state);
      const result = engine === "classic-stockfish"
        ? {move: await stockfish.requestMove(game, {moveTime})}
        : await variant(game.state, engine, moveTime, historyStates);
      if (token !== generation) return null;
      if (!result?.move) throw new Error("No move returned.");
      return result;
    } catch (error) {
      if (token !== generation) return null;
      stop();
      throw error;
    }
  }

  function counterfactual(state, altRules, engine, moveTime = 220) {
    const id = ++cfSeq;
    return new Promise((resolve, reject) => {
      if (!analysisWorker) analysisWorker = new Worker("./src/variant-worker.js");
      analysisWorker.onerror = () => reject(new Error("Analysis worker unavailable."));
      analysisWorker.onmessage = ({data}) => {
        if (data.id !== id) return;
        if (data.error) reject(new Error(data.error));
        else resolve(data);
      };
      analysisWorker.postMessage({type: "counterfactual", id, state, altRules, engine, moveTime});
    });
  }

  window.Opponent = {stop, request, counterfactual};
}());
