// Data access for the UI. Every page reads through these functions.
// With BACKEND_URL set (see .env.example) they call the AlphaTrade API;
// without it they return seeded sample data so the UI still runs on its own.

import type {
  AgentModel,
  AssetClass,
  BacktestRun,
  RestingOrder,
  StrategyInfo,
  Candle,
  EquityPoint,
  IndexQuote,
  Instrument,
  Invocation,
  ModelStats,
  OptionRow,
  Position,
  TradeDecision,
} from "./types";
import * as market from "./mock/market";
import * as agents from "./mock/agents";
import * as sampleBacktests from "./mock/backtests";

const BACKEND = process.env.BACKEND_URL?.replace(/\/$/, "");
export const USING_SAMPLE_DATA = !BACKEND;

export type RiskSettings = {
  maxPositionPct: number;
  maxOpen: number;
  dailyLossPct: number;
  maxLeverage: number;
  requireStop: boolean;
  tradingPaused: boolean;
};
export type LeaderRow = { model: AgentModel; stats: ModelStats };
export type EquityCurves = {
  models: { model: AgentModel; points: EquityPoint[] }[];
  benchmark: { name: string; points: EquityPoint[] };
  startingCapital: number;
};

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BACKEND}${path}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Backend ${res.status} on ${path}`);
  return res.json() as Promise<T>;
}

const qs = (o: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();
  return p ? `?${p}` : "";
};

export async function getIndices(): Promise<IndexQuote[]> {
  return BACKEND ? get("/api/indices") : market.listIndices();
}

export async function getInstruments(assetClass?: AssetClass): Promise<(Instrument & { onWatchlist?: boolean })[]> {
  return BACKEND ? get(`/api/instruments${qs({ assetClass })}`) : market.listInstruments(assetClass);
}

export async function getInstrument(symbol: string): Promise<Instrument | undefined> {
  if (!BACKEND) return market.getInstrument(symbol);
  const res = await fetch(`${BACKEND}/api/instruments/${encodeURIComponent(symbol)}`, { cache: "no-store" });
  return res.ok ? res.json() : undefined;
}

export async function getCandles(symbol: string): Promise<Candle[]> {
  return BACKEND ? get(`/api/instruments/${encodeURIComponent(symbol)}/candles?interval=1d`) : market.dailyCandles(symbol);
}

/** Nifty option chain. Live data needs the backend's Kite Connect feed. */
export async function getOptionChain(): Promise<{ spot: number; expiry: string; rows: OptionRow[] } | null> {
  if (!BACKEND) return market.niftyOptionChain();
  const res = await fetch(`${BACKEND}/api/option-chain`, { cache: "no-store" });
  return res.ok ? res.json() : null; // 404 until a Kite Connect feed is configured
}

export async function getModels(): Promise<AgentModel[]> {
  return BACKEND ? get("/api/models") : agents.MODELS;
}

export async function getModel(id: string) {
  return (await getModels()).find((m) => m.id === id);
}

export async function getLeaderboard(): Promise<LeaderRow[]> {
  if (BACKEND) return get("/api/leaderboard");
  return sampleLeaderboard();
}

export function sampleLeaderboard(): LeaderRow[] {
  return agents.MODELS.map((m) => ({ model: m, stats: agents.statsFor(m.id) })).sort((a, b) => b.stats.returnPct - a.stats.returnPct);
}

export function sampleCandles(symbol: string) {
  return market.dailyCandles(symbol);
}

export async function getEquityCurves(): Promise<EquityCurves> {
  if (BACKEND) return get("/api/equity-curves");
  return sampleEquityCurves();
}

export function sampleEquityCurves(): EquityCurves {
  return {
    models: agents.MODELS.map((m) => ({ model: m, points: agents.equityCurve(m.id) })),
    benchmark: { name: "Nifty 50", points: agents.equityCurve("nifty") },
    startingCapital: agents.STARTING_CAPITAL,
  };
}

export async function getPositions(modelId?: string): Promise<Position[]> {
  if (BACKEND) return get(`/api/positions${qs({ modelId })}`);
  const ids = modelId ? [modelId] : agents.MODELS.map((m) => m.id);
  return ids.flatMap((id) => agents.positionsFor(id));
}

export async function getDecisions(
  filter: { modelId?: string; action?: TradeDecision["action"]; risk?: TradeDecision["risk"]; symbol?: string } = {},
): Promise<TradeDecision[]> {
  if (BACKEND) return get(`/api/decisions${qs(filter)}`);
  return sampleDecisions(filter);
}

export function sampleDecisions(
  filter: { modelId?: string; action?: TradeDecision["action"]; risk?: TradeDecision["risk"]; symbol?: string } = {},
) {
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

export async function getInvocations(modelId?: string): Promise<Invocation[]> {
  if (BACKEND) return get(`/api/invocations${qs({ modelId })}`);
  const ids = modelId ? [modelId] : agents.MODELS.map((m) => m.id);
  return ids.flatMap((id) => agents.invocationsFor(id)).sort((a, b) => b.at - a.at);
}

export async function getInvocation(id: string): Promise<Invocation | undefined> {
  if (BACKEND) {
    const res = await fetch(`${BACKEND}/api/invocations/${encodeURIComponent(id)}`, { cache: "no-store" });
    return res.ok ? res.json() : undefined;
  }
  return sampleInvocation(id);
}

export function sampleInvocation(id: string) {
  const modelId = id.split("-inv-")[0];
  return agents.invocationsFor(modelId).find((i) => i.id === id);
}

export async function getRiskSettings(): Promise<RiskSettings> {
  if (BACKEND) return get("/api/settings");
  return { maxPositionPct: 20, maxOpen: 6, dailyLossPct: 2, maxLeverage: 2, requireStop: true, tradingPaused: false };
}

// ---------------------------------------------------------------- backtests

export async function getStrategies(): Promise<StrategyInfo[]> {
  return BACKEND ? get("/api/strategies") : sampleBacktests.STRATEGIES;
}

export async function getBacktests(): Promise<BacktestRun[]> {
  return BACKEND ? get("/api/backtests") : [sampleBacktests.sampleRun()];
}

export async function getBacktest(id: string): Promise<BacktestRun | undefined> {
  if (!BACKEND) return id === sampleBacktests.SAMPLE_ID ? sampleBacktests.sampleRun() : undefined;
  const res = await fetch(`${BACKEND}/api/backtests/${encodeURIComponent(id)}`, { cache: "no-store" });
  return res.ok ? res.json() : undefined;
}

/** Resting limit and stop orders. The sample season has none. */
export async function getOrders(filter: { modelId?: string; status?: RestingOrder["status"] } = {}): Promise<RestingOrder[]> {
  return BACKEND ? get(`/api/orders${qs(filter)}`) : [];
}
