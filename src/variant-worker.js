"use strict";

importScripts("engine.js", "position-encoder.js", "move-encoder.js", "computer-engines.js", "fast-engine.js", "fast-search.js");

const searcher = new ChessPlusFastSearch.FastSearcher();
let fastEvaluate = null;
let loadedModelType = null;

async function ensureModel() {
  if (fastEvaluate) return fastEvaluate;
  for (const url of ["../assets/models/variant-film-v1.json", "../assets/models/variant-ml-hybrid-v1.json"]) {
    try {
      const response = await fetch(url);
      if (!response.ok) continue;
      const spec = await response.json();
      const evaluator = ChessPlusFastSearch.createFastValueEvaluator(spec);
      if (evaluator) {
        fastEvaluate = evaluator;
        loadedModelType = (spec.model && spec.model.modelType) || "mlp";
        return fastEvaluate;
      }
    } catch { /* try next model */ }
  }
  return null;
}

self.onmessage = async ({data}) => {
  try {
    if (data.type === "counterfactual") {
      const {state, altRules, engine, moveTime = 220} = data;
      const evaluator = engine === "variant-ml-hybrid" ? await ensureModel() : null;
      const blend = evaluator ? (loadedModelType === "film-residual-1l-v1" ? 0.35 : 0.15) : 0;
      const tmp = new ChessPlusFastSearch.FastSearcher();
      const cur = tmp.search(state, {
        moveTime,
        bareKingsDraw: true,
        quiescence: true,
        fastLeafEvaluator: evaluator,
        modelBlendWeight: blend,
        forceSearch: true
      });
      const altState = {...state, rules: ChessPlus.normalizeRules(altRules)};
      const altSearcher = new ChessPlusFastSearch.FastSearcher();
      const alt = altSearcher.search(altState, {
        moveTime,
        bareKingsDraw: true,
        quiescence: true,
        fastLeafEvaluator: evaluator,
        modelBlendWeight: blend,
        forceSearch: true
      });

      let nnCurrent = null;
      let nnAlt = null;
      if (evaluator) {
        const fb = new ChessPlusFastEngine.FastBoard();
        fb.loadState(state);
        nnCurrent = Math.round(evaluator(fb));
        fb.loadState(altState);
        nnAlt = Math.round(evaluator(fb));
      }

      self.postMessage({
        type: "counterfactual",
        id: data.id,
        current: cur ? {uci: cur.uci, score: cur.score, depth: cur.depth, pv: cur.pv} : null,
        alt: alt ? {uci: alt.uci, score: alt.score, depth: alt.depth, pv: alt.pv} : null,
        nnCurrent,
        nnAlt,
        modelType: loadedModelType
      });
      return;
    }

    const {state, engine, moveTime, historyStates} = data;
    const options = {
      moveTime,
      historyStates,
      bareKingsDraw: true,
      quiescence: true
    };
    let fallback = false;
    if (engine === "variant-ml-hybrid") {
      const evaluator = await ensureModel();
      if (evaluator) {
        options.fastLeafEvaluator = evaluator;
        options.modelBlendWeight = loadedModelType === "film-residual-1l-v1"
          ? 0.35
          : (loadedModelType === "film-res-v1" ? 0.15 : 0.10);
      } else {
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
      pv: result ? result.pv : [],
      modelType: loadedModelType
    });
  } catch (error) {
    self.postMessage({error: error.message, type: data.type, id: data.id});
  }
};
