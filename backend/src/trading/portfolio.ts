import { db } from "../db";
import { sessionStart } from "../market/hours";

// Accounting model (paper):
//   opening a position blocks `margin = notional * marginRate` from cash
//   its value is margin + unrealised P&L
//   closing returns margin + realised P&L to cash
// Equity = cash + Σ position values.

export type OpenPosition = Awaited<ReturnType<typeof openPositions>>[number];

export async function openPositions(modelId: string) {
  return db.position.findMany({ where: { modelId, status: "open" }, orderBy: { openedAt: "asc" } });
}

export async function latestPrices(symbols: string[]) {
  const quotes = await db.quote.findMany({ where: { symbol: { in: symbols } } });
  return new Map(quotes.map((q) => [q.symbol, q.ltp]));
}

export function unrealised(p: { side: string; qty: number; entryPrice: number }, ltp: number) {
  return (ltp - p.entryPrice) * p.qty * (p.side === "long" ? 1 : -1);
}

export async function accountState(modelId: string) {
  const model = await db.agentModel.findUniqueOrThrow({ where: { id: modelId } });
  const positions = await openPositions(modelId);
  const prices = await latestPrices(positions.map((p) => p.symbol));
  let value = 0;
  let upnl = 0;
  let derivativeNotional = 0;
  const marked = positions.map((p) => {
    const ltp = prices.get(p.symbol) ?? p.entryPrice;
    const u = unrealised(p, ltp);
    value += p.margin + u;
    upnl += u;
    if (p.margin < p.entryPrice * p.qty - 1e-6) derivativeNotional += ltp * p.qty;
    return { ...p, ltp, unrealised: u };
  });
  const equity = model.cash + value;
  const dayOpen = await equityAtSessionStart(modelId, model.startingCapital);
  return {
    model,
    positions: marked,
    cash: model.cash,
    equity,
    unrealised: upnl,
    derivativeNotional,
    todayPnl: equity - dayOpen,
    todayPct: dayOpen > 0 ? ((equity - dayOpen) / dayOpen) * 100 : 0,
  };
}

/** Equity at today's open: the last snapshot before 09:15 IST, else starting capital. */
async function equityAtSessionStart(modelId: string, fallback: number) {
  const snap = await db.portfolioSnapshot.findFirst({
    where: { modelId, at: { lte: sessionStart() } },
    orderBy: { at: "desc" },
  });
  return snap?.equity ?? fallback;
}
