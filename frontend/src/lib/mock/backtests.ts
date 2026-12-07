// Sample backtest for the UI without a backend: an EMA 20/50 crossover on the
// sample RELIANCE candles, with a flat 0.15% round-trip cost. The real engine
// lives in the backend (backend/src/backtest).

import type { BacktestRun, BacktestTrade, EquityPoint, StrategyInfo } from "../types";
import { ema } from "../indicators";
import { dailyCandles } from "./market";

export const SAMPLE_ID = "sample-ema-reliance";

export const STRATEGIES: StrategyInfo[] = [
  { id: "ema-crossover", name: "EMA crossover", description: "Go long when the fast EMA crosses above the slow EMA, close on the reverse cross.", defaults: { fast: 20, slow: 50, sizePct: 10, stopPct: 2, targetPct: 4 } },
  { id: "rsi-reversion", name: "RSI mean reversion", description: "Buy when RSI is oversold, sell once it recovers.", defaults: { period: 14, oversold: 30, exitAbove: 55, sizePct: 10, stopPct: 5, targetPct: 8 } },
  { id: "donchian-breakout", name: "Donchian breakout", description: "Enter on a close beyond the N-bar high; exit on a close beyond the opposite M-bar extreme.", defaults: { entryLookback: 20, exitLookback: 10, allowShort: false, sizePct: 10, stopPct: 4, targetPct: 12 } },
  { id: "buy-and-hold", name: "Buy and hold", description: "Buy every instrument once in equal weight and hold.", defaults: { sizePct: 95 } },
];

export function sampleRun(): BacktestRun {
  const candles = dailyCandles("RELIANCE");
  const closes = candles.map((c) => c.close);
  const fast = ema(closes, 20);
  const slow = ema(closes, 50);
  const capital = 1_000_000;
  let cash = capital;
  let held: { qty: number; price: number; at: number } | null = null;
  const trades: BacktestTrade[] = [];
  const curve: EquityPoint[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const [f0, s0, f1, s1] = [fast[i - 1], slow[i - 1], fast[i], slow[i]];
    if (f0 != null && s0 != null && f1 != null && s1 != null) {
      if (!held && f0 <= s0 && f1 > s1) {
        const qty = Math.floor((cash * 0.5) / c.close);
        cash -= qty * c.close * 1.00075;
        held = { qty, price: c.close, at: c.time };
      } else if (held && f0 >= s0 && f1 < s1) {
        cash += held.qty * c.close * 0.99925;
        const charges = held.qty * (held.price + c.close) * 0.00075;
        trades.push({ symbol: "RELIANCE", side: "long", qty: held.qty, entryAt: held.at, entryPrice: held.price, exitAt: c.time, exitPrice: c.close, charges, slippageCost: 0, pnl: (c.close - held.price) * held.qty - charges, exitReason: "Closed by strategy" });
        held = null;
      }
    }
    curve.push({ t: c.time, equity: cash + (held ? held.qty * c.close : 0) });
  }
  const final = curve.at(-1)?.equity ?? capital;
  const base = candles[1]?.close ?? 1;
  const wins = trades.filter((t) => t.pnl > 0);
  let peak = capital;
  let maxDd = 0;
  for (const p of curve) {
    peak = Math.max(peak, p.equity);
    maxDd = Math.max(maxDd, (peak - p.equity) / peak);
  }
  return {
    id: SAMPLE_ID,
    status: "done",
    strategy: "ema-crossover",
    params: STRATEGIES[0].defaults,
    symbols: ["RELIANCE"],
    interval: "1d",
    from: new Date((candles[0]?.time ?? 0) * 1000).toISOString(),
    to: new Date((candles.at(-1)?.time ?? 0) * 1000).toISOString(),
    initialCapital: capital,
    createdAt: new Date((candles.at(-1)?.time ?? 0) * 1000).toISOString(),
    durationMs: 42,
    error: null,
    summary: {
      description: "Sample data: EMA 20/50 crossover on RELIANCE daily bars.",
      totalReturnPct: (final / capital - 1) * 100,
      cagrPct: null,
      volatilityPct: 0,
      sharpe: null,
      sortino: null,
      calmar: null,
      var95Pct: null,
      cvar95Pct: null,
      beta: null,
      alphaPct: null,
      informationRatio: null,
      maxDrawdownPct: maxDd * 100,
      longestDrawdownDays: 0,
      trades: trades.length,
      winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
      profitFactor: null,
      expectancy: trades.length ? trades.reduce((a, t) => a + t.pnl, 0) / trades.length : 0,
      avgWin: 0,
      avgLoss: 0,
      payoffRatio: null,
      avgHoldingHours: null,
      finalEquity: final,
      totalCharges: trades.reduce((a, t) => a + t.charges, 0),
      totalSlippage: 0,
      signals: trades.length * 2,
      bars: candles.length,
      rejections: {},
    },
    equityCurve: curve,
    benchmarkCurve: candles.slice(1).map((c) => ({ t: c.time, equity: (capital * c.close) / base })),
    trades,
  };
}
