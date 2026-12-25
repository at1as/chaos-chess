"use strict";

importScripts("engine.js", "position-encoder.js", "move-encoder.js", "computer-engines.js", "fast-engine.js", "fast-search.js");

const searcher = new ChessPlusFastSearch.FastSearcher();
let fastEvaluate;

self.onmessage = async ({data: {state, engine, moveTime, historyStates}}) => {
  try {
    const options = {
      moveTime,
      historyStates,
      bareKingsDraw: true,
      quiescence: true
    };
    let fallback = false;
    if (engine === "variant-ml-hybrid") {
      try {
        if (!fastEvaluate) {
          const response = await fetch("../assets/models/variant-ml-hybrid-v1.json");
          if (!response.ok) throw new Error("Model unavailable");
          fastEvaluate = ChessPlusFastSearch.createFastValueEvaluator(await response.json());
          if (!fastEvaluate) throw new Error("Model unavailable");
        }
        options.fastLeafEvaluator = fastEvaluate;
        options.modelBlendWeight = 0.10;
      } catch {
        fallback = true;
      }
    }

    if (engine === "prototype-heuristic") {
      const move = ChessPlusComputer.chooseHeuristicMove(state, {bareKingsDraw: true});
      self.postMessage({move, fallback});
      return;
    }

    const result = searcher.search(state, options);
    self.postMessage({
      move: result ? result.move : null,
      fallback,
      depth: result ? result.depth : 0,
      nodes: result ? result.nodes : 0,
      nps: result ? result.nps : 0,
      score: result ? result.score : null,
      pv: result ? result.pv : []
    });
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
