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

const SYMBOLS = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN"];
const COST = 0.00075; // per side: charges plus slippage

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const sd = (xs: number[]) => Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / Math.max(1, xs.length - 1));

export function sampleRun(fast = 12, slow = 26): BacktestRun {
  const capital = 1_000_000;
  const series = SYMBOLS.map((symbol) => {
    const candles = dailyCandles(symbol);
    const closes = candles.map((c) => c.close);
    return { symbol, candles, f: ema(closes, fast), s: ema(closes, slow) };
  });
  const n = Math.min(...series.map((x) => x.candles.length));
  let cash = capital;
  const held = new Map<string, { qty: number; price: number; at: number }>();
  const trades: BacktestTrade[] = [];
  const curve: EquityPoint[] = [];

  for (let i = 1; i < n; i++) {
    for (const { symbol, candles, f, s } of series) {
      const c = candles[i];
      const [f0, s0, f1, s1] = [f[i - 1], s[i - 1], f[i], s[i]];
      if (f0 == null || s0 == null || f1 == null || s1 == null) continue;
      const pos = held.get(symbol);
      if (!pos && f0 <= s0 && f1 > s1) {
        const qty = Math.floor((capital * 0.15) / c.close);
        if (qty * c.close * (1 + COST) > cash) continue;
        cash -= qty * c.close * (1 + COST);
        held.set(symbol, { qty, price: c.close, at: c.time });
      } else if (pos && f0 >= s0 && f1 < s1) {
        cash += pos.qty * c.close * (1 - COST);
        const charges = pos.qty * (pos.price + c.close) * COST;
        trades.push({ symbol, side: "long", qty: pos.qty, entryAt: pos.at, entryPrice: pos.price, exitAt: c.time, exitPrice: c.close, charges, slippageCost: charges * 0.3, pnl: (c.close - pos.price) * pos.qty - charges, exitReason: "Reverse crossover" });
        held.delete(symbol);
      }
    }
    const marked = [...held].reduce((a, [sym, p]) => a + p.qty * series.find((x) => x.symbol === sym)!.candles[i].close, 0);
    curve.push({ t: series[0].candles[i].time, equity: cash + marked });
  }
  // Close what is still open at the last bar.
  for (const [symbol, pos] of held) {
    const c = series.find((x) => x.symbol === symbol)!.candles[n - 1];
    cash += pos.qty * c.close * (1 - COST);
    const charges = pos.qty * (pos.price + c.close) * COST;
    trades.push({ symbol, side: "long", qty: pos.qty, entryAt: pos.at, entryPrice: pos.price, exitAt: c.time, exitPrice: c.close, charges, slippageCost: charges * 0.3, pnl: (c.close - pos.price) * pos.qty - charges, exitReason: "End of backtest" });
  }
  curve[curve.length - 1] = { t: curve.at(-1)!.t, equity: cash };

  const final = cash;
  const rets = curve.slice(1).map((p, i) => p.equity / curve[i].equity - 1);
  const rf = 1.065 ** (1 / 252) - 1;
  const excess = rets.map((r) => r - rf);
  const downside = Math.sqrt(mean(excess.map((r) => Math.min(0, r) ** 2)));
  let peak = capital;
  let maxDd = 0;
  for (const p of curve) {
    peak = Math.max(peak, p.equity);
    maxDd = Math.max(maxDd, (peak - p.equity) / peak);
  }
  const years = curve.length / 252;
  const cagr = (final / capital) ** (1 / years) - 1;
  const sorted = [...rets].sort((a, b) => a - b);
  const var95 = -sorted[Math.floor(sorted.length * 0.05)];
  const tail = sorted.filter((r) => r <= -var95);
  const wins = trades.filter((t) => t.pnl > 0).map((t) => t.pnl);
  const losses = trades.filter((t) => t.pnl < 0).map((t) => t.pnl);
  const grossLoss = -losses.reduce((a, b) => a + b, 0);
  // The sample market has no index candles; an equal-weight basket of the same stocks stands in for Nifty 50.
  const basket = series[0].candles.slice(1, n).map((c, j) => ({
    t: c.time,
    equity: capital * mean(series.map((x) => x.candles[j + 1].close / x.candles[1].close)),
  }));

  return {
    id: SAMPLE_ID,
    status: "done",
    strategy: "ema-crossover",
    params: { fast, slow, sizePct: 15, stopPct: 2, targetPct: 4 },
    symbols: SYMBOLS,
    interval: "1d",
    from: new Date(series[0].candles[0].time * 1000).toISOString(),
    to: new Date(series[0].candles[n - 1].time * 1000).toISOString(),
    initialCapital: capital,
    createdAt: new Date(series[0].candles[n - 1].time * 1000).toISOString(),
    durationMs: 38,
    error: null,
    summary: {
      description: `Sample data: EMA ${fast}/${slow} crossover on six large caps, 15% of capital per position.`,
      totalReturnPct: (final / capital - 1) * 100,
      cagrPct: cagr * 100,
      volatilityPct: sd(rets) * Math.sqrt(252) * 100,
      sharpe: (mean(excess) / sd(rets)) * Math.sqrt(252),
      sortino: downside > 0 ? (mean(excess) / downside) * Math.sqrt(252) : null,
      calmar: maxDd > 0 ? cagr / maxDd : null,
      var95Pct: var95 * 100,
      cvar95Pct: -mean(tail) * 100,
      beta: null,
      alphaPct: null,
      informationRatio: null,
      maxDrawdownPct: maxDd * 100,
      longestDrawdownDays: 0,
      trades: trades.length,
      winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
      profitFactor: grossLoss > 0 ? wins.reduce((a, b) => a + b, 0) / grossLoss : null,
      expectancy: mean(trades.map((t) => t.pnl)),
      avgWin: mean(wins),
      avgLoss: mean(losses),
      payoffRatio: losses.length ? mean(wins) / -mean(losses) : null,
      avgHoldingHours: mean(trades.map((t) => (t.exitAt - t.entryAt) / 3600)),
      finalEquity: final,
      totalCharges: trades.reduce((a, t) => a + t.charges, 0),
      totalSlippage: trades.reduce((a, t) => a + t.slippageCost, 0),
      signals: trades.length * 2,
      bars: n,
      rejections: { "position-size": 2, "max-open-positions": 1 },
    },
    equityCurve: curve,
    benchmarkCurve: basket,
    trades,
  };
}
