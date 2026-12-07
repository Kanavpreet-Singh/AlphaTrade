// Run a backtest inline and print the report.
//
//   npm run backtest -- --strategy ema-crossover --symbols RELIANCE,TCS --from 2026-01-01
//   npm run backtest -- --strategy rsi-reversion --symbols INFY --from 2026-06-01 --params '{"oversold":25}'

import { parseArgs } from "node:util";
import { db } from "../db";
import { backtests } from "../backtest/service";

const { values } = parseArgs({
  options: {
    strategy: { type: "string", default: "ema-crossover" },
    symbols: { type: "string", default: "RELIANCE,TCS,HDFCBANK,INFY,ICICIBANK" },
    from: { type: "string", default: new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10) },
    to: { type: "string" },
    interval: { type: "string", default: "1d" },
    params: { type: "string", default: "{}" },
  },
});

const run = await backtests.create({
  strategy: values.strategy,
  symbols: values.symbols!.split(","),
  from: values.from,
  to: values.to,
  interval: values.interval,
  params: JSON.parse(values.params!),
});
const result = await backtests.execute(run.id);
const stored = await backtests.get(run.id);
if (!result) {
  console.error(`Backtest ${run.id} failed: ${stored?.error}`);
  process.exitCode = 1;
} else {
  const r = result.report;
  const pct = (n: number | null) => (n == null ? "n/a" : `${n.toFixed(2)}%`);
  const num = (n: number | null) => (n == null ? "n/a" : n.toFixed(2));
  console.table({
    "Total return": pct(r.totalReturnPct),
    CAGR: pct(r.cagrPct),
    Sharpe: num(r.sharpe),
    Sortino: num(r.sortino),
    "Max drawdown": pct(r.maxDrawdownPct),
    "Beta vs Nifty": num(r.beta),
    "Alpha vs Nifty": pct(r.alphaPct),
    Trades: r.trades,
    "Win rate": pct(r.winRate),
    "Profit factor": num(r.profitFactor),
    "Charges paid": `₹${result.totalCharges.toFixed(0)}`,
    "Final equity": `₹${result.finalEquity.toFixed(0)}`,
  });
  console.log(`Stored as backtest ${run.id}.`);
}
await db.$disconnect();
