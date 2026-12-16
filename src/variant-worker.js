"use strict";

importScripts("engine.js", "position-encoder.js", "move-encoder.js", "computer-engines.js");

let evaluate;

self.onmessage = async ({data: {state, engine, moveTime}}) => {
  try {
    const options = {moveTime};
    let fallback = false;
    if (engine === "variant-ml-hybrid") {
      try {
        if (!evaluate) {
          const response = await fetch("../assets/models/variant-ml-hybrid-v1.json");
          if (!response.ok) throw new Error("Model unavailable");
          evaluate = ChessPlusComputer.createValueModelEvaluator(await response.json());
          if (!evaluate) throw new Error("Model unavailable");
        }
        options.leafEvaluator = evaluate;
        options.modelBlendWeight = 0.10;
      } catch {
        fallback = true;
      }
    }
    const move = engine === "prototype-heuristic"
      ? ChessPlusComputer.chooseHeuristicMove(state, options)
      : ChessPlusComputer.chooseSearchMove(state, options);
    self.postMessage({move, fallback});
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
