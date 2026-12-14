#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, ensureParentDir } = require("./ai-common.js");
const { buildSideOptions, runBenchmarkSuite } = require("./benchmark.js");
const {completedScore} = require("./match-play.js");

function parseSeedList(rawSeeds) {
  if (!rawSeeds) {
    return ["sweep-1", "sweep-2", "sweep-3"];
  }

  return rawSeeds
    .split(",")
    .map((seed) => seed.trim())
    .filter(Boolean);
}

function aggregateColorBalancedPair(candidateAsWhite, candidateAsBlack) {
  const candidateWhite = {
    games: candidateAsWhite.games,
    wins: candidateAsWhite.whiteWins,
    losses: candidateAsWhite.blackWins,
    draws: candidateAsWhite.draws,
    unfinished: candidateAsWhite.unfinished || 0
  };
  const candidateBlack = {
    games: candidateAsBlack.games,
    wins: candidateAsBlack.blackWins,
    losses: candidateAsBlack.whiteWins,
    draws: candidateAsBlack.draws,
    unfinished: candidateAsBlack.unfinished || 0
  };
  const totalGames = candidateWhite.games + candidateBlack.games;
  const wins = candidateWhite.wins + candidateBlack.wins;
  const losses = candidateWhite.losses + candidateBlack.losses;
  const draws = candidateWhite.draws + candidateBlack.draws;
  const unfinished = candidateWhite.unfinished + candidateBlack.unfinished;
  const averagePlies = (
    candidateAsWhite.totalPlies +
    candidateAsBlack.totalPlies
  ) / totalGames;

  return {
    totalGames,
    wins,
    losses,
    draws,
    bareKings: (candidateAsWhite.bareKings || 0) + (candidateAsBlack.bareKings || 0),
    unfinished,
    repetitions: (candidateAsWhite.repetitions || 0) + (candidateAsBlack.repetitions || 0),
    moveLimits: (candidateAsWhite.moveLimits || 0) + (candidateAsBlack.moveLimits || 0),
    score: completedScore(wins, losses, draws),
    averagePlies,
    candidateWhite: {
      ...candidateWhite,
      score: completedScore(candidateWhite.wins, candidateWhite.losses, candidateWhite.draws)
    },
    candidateBlack: {
      ...candidateBlack,
      score: completedScore(candidateBlack.wins, candidateBlack.losses, candidateBlack.draws)
    }
  };
}

function runColorBalancedSweep(config) {
  const seeds = parseSeedList(config.seeds);
  const summary = {
    candidateBot: config.candidateBot,
    referenceBot: config.referenceBot,
    rulesSpec: config.rulesSpec,
    moveTime: config.moveTime,
    maxDepth: config.maxDepth || null,
    maxPlies: config.maxPlies,
    gamesPerSeed: config.gamesPerSeed,
    seeds,
    candidateModelPath: config.candidateModelPath || null,
    candidateOrderingModelPath: config.candidateOrderingModelPath || null,
    candidatePolicyModelPath: config.candidatePolicyModelPath || null,
    candidateBlendWeight: config.candidateBlendWeight === undefined ? null : config.candidateBlendWeight,
    candidateOrderingWeight: config.candidateOrderingWeight === undefined ? null : config.candidateOrderingWeight,
    candidatePolicyWeight: config.candidatePolicyWeight === undefined ? null : config.candidatePolicyWeight,
    candidatePolicyMaxPly: config.candidatePolicyMaxPly === undefined ? null : config.candidatePolicyMaxPly,
    candidatePolicyTopK: config.candidatePolicyTopK === undefined ? null : config.candidatePolicyTopK,
    candidatePolicyUseSoftmax: config.candidatePolicyUseSoftmax === undefined ? null : config.candidatePolicyUseSoftmax,
    candidatePolicyConfidenceThreshold: config.candidatePolicyConfidenceThreshold === undefined
      ? null
      : config.candidatePolicyConfidenceThreshold,
    candidatePolicyUseShortlistCount: config.candidatePolicyUseShortlistCount === undefined
      ? null
      : config.candidatePolicyUseShortlistCount,
    referenceModelPath: config.referenceModelPath || null,
    referenceOrderingModelPath: config.referenceOrderingModelPath || null,
    referencePolicyModelPath: config.referencePolicyModelPath || null,
    referenceBlendWeight: config.referenceBlendWeight === undefined ? null : config.referenceBlendWeight,
    referenceOrderingWeight: config.referenceOrderingWeight === undefined ? null : config.referenceOrderingWeight,
    referencePolicyWeight: config.referencePolicyWeight === undefined ? null : config.referencePolicyWeight,
    referencePolicyMaxPly: config.referencePolicyMaxPly === undefined ? null : config.referencePolicyMaxPly,
    referencePolicyTopK: config.referencePolicyTopK === undefined ? null : config.referencePolicyTopK,
    referencePolicyUseSoftmax: config.referencePolicyUseSoftmax === undefined ? null : config.referencePolicyUseSoftmax,
    referencePolicyConfidenceThreshold: config.referencePolicyConfidenceThreshold === undefined
      ? null
      : config.referencePolicyConfidenceThreshold,
    referencePolicyUseShortlistCount: config.referencePolicyUseShortlistCount === undefined
      ? null
      : config.referencePolicyUseShortlistCount,
    perSeed: [],
    totals: {
      totalGames: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      bareKings: 0,
      unfinished: 0,
      repetitions: 0,
      moveLimits: 0,
      totalPlies: 0,
      candidateWhiteGames: 0,
      candidateWhiteWins: 0,
      candidateWhiteLosses: 0,
      candidateWhiteUnfinished: 0,
      candidateWhiteDraws: 0,
      candidateBlackGames: 0,
      candidateBlackWins: 0,
      candidateBlackLosses: 0,
      candidateBlackUnfinished: 0,
      candidateBlackDraws: 0
    }
  };
  const candidateOptions = buildSideOptions({
    valueModelPath: config.candidateModelPath,
    orderingValueModelPath: config.candidateOrderingModelPath,
    policyModelPath: config.candidatePolicyModelPath,
    modelBlendWeight: config.candidateBlendWeight,
    orderingWeight: config.candidateOrderingWeight,
    policyWeight: config.candidatePolicyWeight,
    policyMaxPly: config.candidatePolicyMaxPly,
    policyTopK: config.candidatePolicyTopK,
    policyUseSoftmax: config.candidatePolicyUseSoftmax,
    policyConfidenceThreshold: config.candidatePolicyConfidenceThreshold,
    policyUseShortlistCount: config.candidatePolicyUseShortlistCount
  });
  const referenceOptions = buildSideOptions({
    valueModelPath: config.referenceModelPath,
    orderingValueModelPath: config.referenceOrderingModelPath,
    policyModelPath: config.referencePolicyModelPath,
    modelBlendWeight: config.referenceBlendWeight,
    orderingWeight: config.referenceOrderingWeight,
    policyWeight: config.referencePolicyWeight,
    policyMaxPly: config.referencePolicyMaxPly,
    policyTopK: config.referencePolicyTopK,
    policyUseSoftmax: config.referencePolicyUseSoftmax,
    policyConfidenceThreshold: config.referencePolicyConfidenceThreshold,
    policyUseShortlistCount: config.referencePolicyUseShortlistCount
  });

  for (const seed of seeds) {
    const candidateAsWhite = runBenchmarkSuite({
      games: config.gamesPerSeed,
      maxPlies: config.maxPlies,
      moveTime: config.moveTime,
      maxDepth: config.maxDepth,
      whiteBot: config.candidateBot,
      blackBot: config.referenceBot,
      rulesSpec: config.rulesSpec,
      seed,
      whiteOptions: candidateOptions,
      blackOptions: referenceOptions
    });
    const candidateAsBlack = runBenchmarkSuite({
      games: config.gamesPerSeed,
      maxPlies: config.maxPlies,
      moveTime: config.moveTime,
      maxDepth: config.maxDepth,
      whiteBot: config.referenceBot,
      blackBot: config.candidateBot,
      rulesSpec: config.rulesSpec,
      seed,
      whiteOptions: referenceOptions,
      blackOptions: candidateOptions
    });
    const aggregate = aggregateColorBalancedPair(candidateAsWhite, candidateAsBlack);

    summary.perSeed.push({
      seed,
      aggregate,
      candidateAsWhite,
      candidateAsBlack
    });

    summary.totals.totalGames += aggregate.totalGames;
    summary.totals.wins += aggregate.wins;
    summary.totals.losses += aggregate.losses;
    summary.totals.draws += aggregate.draws;
    summary.totals.bareKings += aggregate.bareKings;
    summary.totals.unfinished += aggregate.unfinished;
    summary.totals.repetitions += aggregate.repetitions;
    summary.totals.moveLimits += aggregate.moveLimits;
    summary.totals.totalPlies += candidateAsWhite.totalPlies + candidateAsBlack.totalPlies;
    summary.totals.candidateWhiteGames += aggregate.candidateWhite.games;
    summary.totals.candidateWhiteWins += aggregate.candidateWhite.wins;
    summary.totals.candidateWhiteLosses += aggregate.candidateWhite.losses;
    summary.totals.candidateWhiteUnfinished += candidateAsWhite.unfinished;
    summary.totals.candidateWhiteDraws += aggregate.candidateWhite.draws;
    summary.totals.candidateBlackGames += aggregate.candidateBlack.games;
    summary.totals.candidateBlackWins += aggregate.candidateBlack.wins;
    summary.totals.candidateBlackLosses += aggregate.candidateBlack.losses;
    summary.totals.candidateBlackUnfinished += candidateAsBlack.unfinished;
    summary.totals.candidateBlackDraws += aggregate.candidateBlack.draws;
  }

  const totals = summary.totals;
  totals.score = completedScore(totals.wins, totals.losses, totals.draws);
  totals.averagePlies = totals.totalPlies / totals.totalGames;
  totals.candidateWhiteScore = completedScore(totals.candidateWhiteWins, totals.candidateWhiteLosses, totals.candidateWhiteDraws);
  totals.candidateBlackScore = completedScore(totals.candidateBlackWins, totals.candidateBlackLosses, totals.candidateBlackDraws);

  return summary;
}

function formatSweepSummary(summary) {
  const display = score => score === null ? "n/a" : score.toFixed(3);
  return [
    `Color-balanced sweep: ${summary.candidateBot} vs ${summary.referenceBot}`,
    `Seeds: ${summary.seeds.join(", ")}`,
    `Games per seed per color: ${summary.gamesPerSeed}`,
    `Rules: ${summary.rulesSpec}`,
    `Move time: ${summary.moveTime} ms`,
    `Candidate wins: ${summary.totals.wins}`,
    `Reference wins: ${summary.totals.losses}`,
    `Draws: ${summary.totals.draws} (${summary.totals.draws - summary.totals.bareKings} stalemates, ${summary.totals.bareKings} bare kings)`,
    `Unfinished: ${summary.totals.unfinished} (${summary.totals.repetitions} repetitions, ${summary.totals.moveLimits} move limits)`,
    `Candidate score (finished games only): ${display(summary.totals.score)}`,
    `Candidate as White score: ${display(summary.totals.candidateWhiteScore)}`,
    `Candidate as Black score: ${display(summary.totals.candidateBlackScore)}`,
    `Average plies: ${summary.totals.averagePlies.toFixed(1)}`
  ].join("\n");
}

function main(argv) {
  const args = parseArgs(argv);
  const useBundled = (args.candidate || "hybrid") === "hybrid" &&
    !args["candidate-model"] && !args.model && !args["candidate-policy-model"] && !args["candidate-ordering-model"];
  const summary = runColorBalancedSweep({
    candidateBot: args.candidate || "hybrid",
    referenceBot: args.reference || "search",
    rulesSpec: args.rules || "random",
    moveTime: Number(args["move-time"]) || 250,
    maxDepth: args["max-depth"] ? Number(args["max-depth"]) : undefined,
    maxPlies: Number(args["max-plies"]) || 160,
    gamesPerSeed: Number(args["games-per-seed"]) || 8,
    seeds: args.seeds,
    candidateModelPath: args["candidate-model"] || args.model || (useBundled ? "assets/models/variant-ml-hybrid-v1.json" : null),
    candidateOrderingModelPath: args["candidate-ordering-model"] || null,
    candidatePolicyModelPath: args["candidate-policy-model"] || null,
    candidateBlendWeight: args["candidate-blend"] ? Number(args["candidate-blend"]) : (useBundled ? 0.10 : undefined),
    candidateOrderingWeight: args["candidate-ordering-weight"] ? Number(args["candidate-ordering-weight"]) : undefined,
    candidatePolicyWeight: args["candidate-policy-weight"] ? Number(args["candidate-policy-weight"]) : undefined,
    candidatePolicyMaxPly: args["candidate-policy-max-ply"] ? Number(args["candidate-policy-max-ply"]) : undefined,
    candidatePolicyTopK: args["candidate-policy-top-k"] ? Number(args["candidate-policy-top-k"]) : undefined,
    candidatePolicyUseSoftmax: args["candidate-policy-use-softmax"],
    candidatePolicyConfidenceThreshold: args["candidate-policy-confidence-threshold"]
      ? Number(args["candidate-policy-confidence-threshold"])
      : undefined,
    candidatePolicyUseShortlistCount: args["candidate-policy-use-shortlist-count"],
    referenceModelPath: args["reference-model"] || null,
    referenceOrderingModelPath: args["reference-ordering-model"] || null,
    referencePolicyModelPath: args["reference-policy-model"] || null,
    referenceBlendWeight: args["reference-blend"] ? Number(args["reference-blend"]) : undefined,
    referenceOrderingWeight: args["reference-ordering-weight"] ? Number(args["reference-ordering-weight"]) : undefined,
    referencePolicyWeight: args["reference-policy-weight"] ? Number(args["reference-policy-weight"]) : undefined,
    referencePolicyMaxPly: args["reference-policy-max-ply"] ? Number(args["reference-policy-max-ply"]) : undefined,
    referencePolicyTopK: args["reference-policy-top-k"] ? Number(args["reference-policy-top-k"]) : undefined,
    referencePolicyUseSoftmax: args["reference-policy-use-softmax"],
    referencePolicyConfidenceThreshold: args["reference-policy-confidence-threshold"]
      ? Number(args["reference-policy-confidence-threshold"])
      : undefined,
    referencePolicyUseShortlistCount: args["reference-policy-use-shortlist-count"]
  });
  const outputPath = args.output ? path.resolve(process.cwd(), args.output) : null;

  if (outputPath) {
    ensureParentDir(outputPath);
    fs.writeFileSync(outputPath, JSON.stringify(summary, null, 2));
  }

  process.stdout.write(
    formatSweepSummary(summary) +
    (outputPath ? `\nSaved JSON summary to ${outputPath}` : "") +
    "\n"
  );
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = {
  aggregateColorBalancedPair,
  formatSweepSummary,
  parseSeedList,
  runColorBalancedSweep
};
