// Shapes returned to the frontend. These match frontend/src/lib/types.ts
// (times are unix seconds, money in rupees).

import { config } from "../config";
import { db } from "../db";
import { usdInr } from "../market/data";
import { BENCHMARK } from "../market/universe";
import { providerAvailable } from "../agents/runner";
import { PerformanceAnalyzer } from "../analytics/performance";
import { sessionStart } from "../market/hours";
import type { ScreenerRow } from "../screener";
import { accountState } from "../trading/portfolio";

const sec = (d: Date) => Math.floor(d.getTime() / 1000);

export async function instrumentsView(assetClass?: string) {
  const rows = await db.instrument.findMany({
    where: assetClass ? { assetClass } : { assetClass: { not: "index" } },
    include: { quote: true },
    orderBy: { symbol: "asc" },
  });
  return rows.filter((r) => r.quote).map(instrumentView);
}

export function instrumentView(r: Awaited<ReturnType<typeof db.instrument.findFirstOrThrow<{ include: { quote: true } }>>>) {
  const q = r.quote!;
  return {
    symbol: r.symbol,
    name: r.name,
    assetClass: r.assetClass,
    exchange: r.exchange,
    sector: r.sector ?? undefined,
    lotSize: r.lotSize,
    onWatchlist: r.onWatchlist,
    ltp: q.ltp,
    prevClose: q.prevClose,
    open: q.open,
    high: q.high,
    low: q.low,
    volume: q.volume,
    oi: q.oi ?? undefined,
    expiry: r.expiry ? r.expiry.toISOString().slice(0, 10) : undefined,
    updatedAt: sec(q.updatedAt),
  };
}

export async function indicesView() {
  const rows = await db.instrument.findMany({ where: { assetClass: "index" }, include: { quote: true } });
  const order = ["NIFTY 50", "SENSEX", "BANKNIFTY", "NIFTY IT", "FINNIFTY", "INDIA VIX"];
  return rows
    .filter((r) => r.quote)
    .sort((a, b) => order.indexOf(a.symbol) - order.indexOf(b.symbol))
    .map((r) => ({ symbol: r.symbol, name: r.name, value: r.quote!.ltp, prevClose: r.quote!.prevClose }));
}

export async function modelsView() {
  const rows = await db.agentModel.findMany({ orderBy: { createdAt: "asc" } });
  return rows.map((m) => ({
    id: m.id,
    name: m.name,
    provider: m.providerLabel,
    modelId: m.modelId,
    color: m.color,
    kind: m.kind,
    startingCapital: m.startingCapital,
    cycleMinutes: m.cycleMinutes,
    enabled: m.enabled,
    available: providerAvailable(m.provider),
  }));
}

const analyzer = new PerformanceAnalyzer();

/** Equity curve (snapshots plus the live mark) and closed trades for one competitor. */
async function performanceInputs(modelId: string) {
  const acct = await accountState(modelId);
  const snaps = await db.portfolioSnapshot.findMany({ where: { modelId }, orderBy: { at: "asc" }, select: { at: true, equity: true } });
  const closed = await db.position.findMany({ where: { modelId, status: "closed" }, select: { pnl: true, openedAt: true, closedAt: true } });
  return {
    acct,
    curve: [...snaps, { at: new Date(), equity: acct.equity }],
    trades: closed.map((p) => ({ pnl: p.pnl ?? 0, openedAt: p.openedAt, closedAt: p.closedAt ?? undefined })),
  };
}

export async function statsView(modelId: string) {
  const { acct, curve, trades } = await performanceInputs(modelId);
  const start = acct.model.startingCapital;
  const risk = analyzer.riskStats(curve, [], start);
  const dd = analyzer.drawdowns(curve, start);
  const ts = analyzer.tradeStats(trades);
  const realised = trades.reduce((a, t) => a + t.pnl, 0);
  const friction = await db.position.aggregate({ where: { modelId }, _sum: { entryFees: true, exitFees: true, slippageCost: true } });
  const tradeCount = await db.decision.count({ where: { modelId, action: { in: ["open", "close"] }, risk: "approved" } });
  const cost = await db.invocation.aggregate({ where: { modelId }, _sum: { costUsd: true } });
  const rate = await usdInr();

  return {
    modelId,
    equity: acct.equity,
    cash: acct.cash,
    returnPct: ((acct.equity - acct.model.startingCapital) / acct.model.startingCapital) * 100,
    todayPct: acct.todayPct,
    realisedPnl: realised,
    unrealisedPnl: acct.unrealised,
    sharpe: risk.sharpe ?? 0,
    sortino: risk.sortino ?? 0,
    maxDrawdownPct: dd.maxDrawdownPct,
    winRate: ts.winRate,
    profitFactor: ts.profitFactor,
    trades: tradeCount,
    openPositions: acct.positions.length,
    llmCost: (cost._sum.costUsd ?? 0) * rate,
    /** Statutory and broker charges paid, entry + exit. */
    chargesPaid: (friction._sum.entryFees ?? 0) + (friction._sum.exitFees ?? 0),
    slippageCost: friction._sum.slippageCost ?? 0,
  };
}

/** Full performance report for one competitor, benchmarked against Nifty 50. */
export async function analyticsView(modelId: string) {
  const model = await db.agentModel.findUnique({ where: { id: modelId }, select: { id: true } });
  if (!model) return null;
  const { acct, curve, trades } = await performanceInputs(modelId);
  const from = curve[0]?.at ?? new Date();
  const bars = await db.candle.findMany({
    where: { symbol: BENCHMARK, interval: "1d", time: { gte: new Date(from.getTime() - 5 * 86_400_000) } },
    orderBy: { time: "asc" },
    select: { time: true, close: true },
  });
  const report = analyzer.report({ curve, trades, benchmark: bars.map((b) => ({ at: b.time, equity: b.close })), startingEquity: acct.model.startingCapital });
  const daily = analyzer.dailyCloses(curve);
  const dailyReturns = daily.slice(1).map((d, i) => ({ day: d.day, returnPct: (d.equity / daily[i].equity - 1) * 100 }));
  return { modelId, benchmark: BENCHMARK, riskFreeRatePct: 6.5, ...report, dailyReturns };
}

export async function leaderboardView() {
  const models = await modelsView();
  const rows = await Promise.all(models.map(async (m) => ({ model: m, stats: await statsView(m.id) })));
  return rows.sort((a, b) => b.stats.returnPct - a.stats.returnPct);
}

/** Equity curves on one shared time grid, plus Nifty 50 buy-and-hold from the same start. */
export async function equityCurvesView(maxPoints = 400) {
  const models = await modelsView();
  const snaps = await db.portfolioSnapshot.findMany({ orderBy: { at: "asc" }, select: { modelId: true, at: true, equity: true } });
  let grid = [...new Set(snaps.map((s) => sec(s.at)))].sort((a, b) => a - b);
  if (grid.length > maxPoints) {
    const step = grid.length / maxPoints;
    grid = Array.from({ length: maxPoints }, (_, i) => grid[Math.floor(i * step)]).concat(grid.at(-1)!);
  }

  const byModel = new Map<string, { t: number; equity: number }[]>();
  for (const s of snaps) {
    const arr = byModel.get(s.modelId) ?? [];
    arr.push({ t: sec(s.at), equity: s.equity });
    byModel.set(s.modelId, arr);
  }
  const forwardFill = (pts: { t: number; equity: number }[], start: number) => {
    let j = 0;
    let lastV = start;
    return grid.map((t) => {
      while (j < pts.length && pts[j].t <= t) lastV = pts[j++].equity;
      return { t, equity: lastV };
    });
  };

  // Benchmark from Nifty candles (5m when available, else daily).
  const startCap: number = config.startingCapital;
  let benchmark = grid.map((t) => ({ t, equity: startCap }));
  if (grid.length) {
    const from = new Date((grid[0] - 86_400 * 3) * 1000);
    const c5 = await db.candle.findMany({ where: { symbol: BENCHMARK, interval: "5m", time: { gte: from } }, orderBy: { time: "asc" } });
    const cs = c5.length ? c5 : await db.candle.findMany({ where: { symbol: BENCHMARK, interval: "1d", time: { gte: from } }, orderBy: { time: "asc" } });
    if (cs.length) {
      let j = 0;
      let px = cs[0].close;
      const prices = grid.map((t) => {
        while (j < cs.length && sec(cs[j].time) <= t) px = cs[j++].close;
        return px;
      });
      const base = prices[0];
      benchmark = grid.map((t, i) => ({ t, equity: startCap * (prices[i] / base) }));
    }
  }

  return {
    models: models.map((m) => ({ model: m, points: forwardFill(byModel.get(m.id) ?? [], m.startingCapital) })),
    benchmark: { name: "Nifty 50", points: benchmark },
    startingCapital: startCap,
  };
}

export async function positionsView(modelId?: string) {
  const rows = await db.position.findMany({ where: { status: "open", ...(modelId ? { modelId } : {}) }, orderBy: { openedAt: "desc" } });
  const quotes = await db.quote.findMany({ where: { symbol: { in: [...new Set(rows.map((r) => r.symbol))] } } });
  const ltp = new Map(quotes.map((q) => [q.symbol, q.ltp]));
  return rows.map((p) => ({
    id: p.id,
    modelId: p.modelId,
    symbol: p.symbol,
    assetClass: p.assetClass,
    side: p.side,
    qty: p.qty,
    entryPrice: p.entryPrice,
    ltp: ltp.get(p.symbol) ?? p.entryPrice,
    stopLoss: p.stopLoss,
    takeProfit: p.takeProfit,
    openedAt: sec(p.openedAt),
  }));
}

export async function ordersView(f: { modelId?: string; status?: string; limit: number }) {
  const rows = await db.order.findMany({
    where: { ...(f.modelId ? { modelId: f.modelId } : {}), ...(f.status ? { status: f.status } : {}) },
    orderBy: { createdAt: "desc" },
    take: f.limit,
  });
  return rows.map((o) => ({
    id: o.id,
    modelId: o.modelId,
    symbol: o.symbol,
    side: o.side,
    type: o.type,
    quantity: o.quantity,
    triggerPrice: o.triggerPrice,
    stopLoss: o.stopLoss,
    takeProfit: o.takeProfit,
    status: o.status,
    statusReason: o.statusReason ?? undefined,
    fillPrice: o.fillPrice ?? undefined,
    reasoning: o.reasoning,
    createdAt: sec(o.createdAt),
    expiresAt: sec(o.expiresAt),
  }));
}

/** Newest first. Page with `before` = the `at` of the last row you have (cursor pagination). */
export async function decisionsView(f: { modelId?: string; action?: string; risk?: string; symbol?: string; limit?: number; before?: number }) {
  const rows = await db.decision.findMany({
    where: {
      ...(f.before ? { at: { lt: new Date(f.before * 1000) } } : {}),
      ...(f.modelId ? { modelId: f.modelId } : {}),
      ...(f.action ? { action: f.action } : {}),
      ...(f.risk ? { risk: f.risk } : {}),
      ...(f.symbol ? { symbol: f.symbol } : {}),
    },
    orderBy: { at: "desc" },
    take: Math.min(f.limit ?? 200, 500),
  });
  return rows.map((d) => ({
    id: d.id,
    modelId: d.modelId,
    invocationId: d.invocationId,
    at: sec(d.at),
    action: d.action,
    symbol: d.symbol ?? undefined,
    side: d.side ?? undefined,
    qty: d.qty ?? undefined,
    price: d.price ?? undefined,
    pnl: d.pnl ?? undefined,
    reasoning: d.reasoning,
    risk: d.risk,
    riskReason: d.riskReason ?? undefined,
  }));
}

export async function invocationsView(f: { modelId?: string; limit?: number; before?: number }) {
  const rows = await db.invocation.findMany({
    where: { ...(f.modelId ? { modelId: f.modelId } : {}), ...(f.before ? { at: { lt: new Date(f.before * 1000) } } : {}) },
    orderBy: { at: "desc" },
    take: Math.min(f.limit ?? 150, 500),
    include: { toolCalls: true },
  });
  const rate = await usdInr();
  return rows.map((i) => invocationView(i, rate));
}

export async function invocationByIdView(id: string) {
  const i = await db.invocation.findUnique({ where: { id }, include: { toolCalls: true } });
  return i ? invocationView(i, await usdInr()) : null;
}

function invocationView(
  i: Awaited<ReturnType<typeof db.invocation.findFirstOrThrow<{ include: { toolCalls: true } }>>>,
  rate: number,
) {
  return {
    id: i.id,
    modelId: i.modelId,
    at: sec(i.at),
    latencyMs: i.latencyMs,
    inputTokens: i.inputTokens,
    outputTokens: i.outputTokens,
    costInr: i.costUsd * rate,
    prompt: i.prompt,
    response: i.error ? `Error: ${i.error}` : i.response,
    toolCalls: i.toolCalls.map((t) => ({ name: t.name, args: t.args, result: t.result, risk: t.risk })),
  };
}

/** Every tradable instrument with its quote and about a year of completed daily bars, for the screener. */
export async function screenerUniverse(): Promise<ScreenerRow[]> {
  const insts = await db.instrument.findMany({ where: { assetClass: { not: "index" } }, include: { quote: true } });
  const withQuote = insts.filter((i) => i.quote);
  const today = sessionStart();
  const candles = await db.candle.findMany({
    where: { interval: "1d", symbol: { in: withQuote.map((i) => i.symbol) }, time: { lt: today, gte: new Date(today.getTime() - 400 * 86_400_000) } },
    orderBy: { time: "asc" },
    select: { symbol: true, high: true, low: true, close: true, volume: true },
  });
  const bars = new Map<string, ScreenerRow["bars"]>();
  for (const { symbol, ...b } of candles) {
    const list = bars.get(symbol) ?? [];
    list.push(b);
    bars.set(symbol, list);
  }
  return withQuote.map((i) => ({
    symbol: i.symbol,
    sector: i.sector,
    assetClass: i.assetClass,
    ltp: i.quote!.ltp,
    open: i.quote!.open,
    high: i.quote!.high,
    low: i.quote!.low,
    prevClose: i.quote!.prevClose,
    volume: i.quote!.volume,
    bars: bars.get(i.symbol) ?? [],
  }));
}
