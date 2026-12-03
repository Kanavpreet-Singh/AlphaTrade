// Data access for the UI. Every page reads through these functions.
// Today they return seeded sample data; once the backend exists, replace each
// body with a fetch to the API and keep the signatures.

import type { AssetClass, TradeDecision } from "./types";
import * as market from "./mock/market";
import * as agents from "./mock/agents";

export const USING_SAMPLE_DATA = true;

export async function getIndices() {
  return market.listIndices();
}

export async function getInstruments(assetClass?: AssetClass) {
  return market.listInstruments(assetClass);
}

export async function getInstrument(symbol: string) {
  return market.getInstrument(symbol);
}

export async function getCandles(symbol: string) {
  return market.dailyCandles(symbol);
}

export async function getOptionChain() {
  return market.niftyOptionChain();
}

export async function getModels() {
  return agents.MODELS;
}

export async function getModel(id: string) {
  return agents.MODELS.find((m) => m.id === id);
}

export async function getLeaderboard() {
  return agents.MODELS.map((m) => ({ model: m, stats: agents.statsFor(m.id) })).sort(
    (a, b) => b.stats.returnPct - a.stats.returnPct,
  );
}

export async function getEquityCurves() {
  return {
    models: agents.MODELS.map((m) => ({ model: m, points: agents.equityCurve(m.id) })),
    benchmark: { name: "Nifty 50", points: agents.equityCurve("nifty") },
    startingCapital: agents.STARTING_CAPITAL,
  };
}

export async function getPositions(modelId?: string) {
  const ids = modelId ? [modelId] : agents.MODELS.map((m) => m.id);
  return ids.flatMap((id) => agents.positionsFor(id));
}

export async function getDecisions(filter: {
  modelId?: string;
  action?: TradeDecision["action"];
  risk?: TradeDecision["risk"];
  symbol?: string;
} = {}) {
  const ids = filter.modelId ? [filter.modelId] : agents.MODELS.map((m) => m.id);
  return ids
    .flatMap((id) => agents.decisionsFor(id))
    .filter(
      (d) =>
        (!filter.action || d.action === filter.action) &&
        (!filter.risk || d.risk === filter.risk) &&
        (!filter.symbol || d.symbol === filter.symbol),
    )
    .sort((a, b) => b.at - a.at);
}

export async function getInvocations(modelId?: string) {
  const ids = modelId ? [modelId] : agents.MODELS.map((m) => m.id);
  return ids.flatMap((id) => agents.invocationsFor(id)).sort((a, b) => b.at - a.at);
}

export async function getInvocation(id: string) {
  const modelId = id.split("-inv-")[0];
  return agents.invocationsFor(modelId).find((i) => i.id === id);
}
