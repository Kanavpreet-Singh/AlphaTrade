import { PerformanceAnalyzer, type PerformanceReport } from "../analytics/performance";
import { ExecutionSimulator } from "../trading/execution";
import { RiskEngine } from "../trading/risk/engine";
import type { RiskSettings } from "../trading/risk/types";
import { SimulatedAccount, type BacktestTrade } from "./account";
import type { Bar, InstrumentSpec, Signal, Strategy, StrategyContext } from "./types";

export interface BacktestInput {
  strategy: Strategy;
  instruments: InstrumentSpec[];
  /** Bars per symbol, oldest first. */
  bars: ReadonlyMap<string, readonly Bar[]>;
  initialCapital: number;
  /** 1 for daily bars, 75 for 5-minute NSE bars; used to estimate daily traded value. */
  barsPerDay?: number;
  benchmark?: readonly Bar[];
  risk?: Partial<RiskSettings>;
}

export interface BacktestResult {
  report: PerformanceReport;
  equityCurve: { t: number; equity: number }[];
  benchmarkCurve: { t: number; equity: number }[];
  trades: BacktestTrade[];
  /** Orders the risk engine blocked, by rule id. */
  rejections: Record<string, number>;
  signals: number;
  bars: number;
  finalEquity: number;
  totalCharges: number;
  totalSlippage: number;
}

const DEFAULT_RISK: RiskSettings = { tradingPaused: false, requireStop: true, maxOpen: 6, dailyLossPct: 2, maxPositionPct: 20, maxLeverage: 2 };

/**
 * Event-driven backtester.
 *
 * Bars from every instrument are merged into one timeline. On each timestamp:
 *   1. orders signalled on the previous bar fill at this bar's open (no
 *      look-ahead: a decision made on a close can't trade at that close)
 *   2. stop-losses and targets are checked against the bar's range; a gap
 *      through the level fills at the open, and if both are touched in one bar
 *      the stop is assumed to fill first (the conservative choice)
 *   3. the account is marked to market at the close
 *   4. the strategy sees history up to and including this bar and emits signals
 *
 * Orders go through the same RiskEngine and ExecutionSimulator as live trading,
 * so a backtest obeys the same limits and pays the same charges.
 */
export class BacktestEngine {
  constructor(
    private readonly execution = new ExecutionSimulator(),
    private readonly riskEngine = new RiskEngine(),
    private readonly analyzer = new PerformanceAnalyzer(),
  ) {}

  run(input: BacktestInput): BacktestResult {
    const { strategy, instruments } = input;
    const settings = { ...DEFAULT_RISK, ...input.risk };
    const specs = new Map(instruments.map((i) => [i.symbol, i]));
    const barsPerDay = input.barsPerDay ?? 1;
    const account = new SimulatedAccount(input.initialCapital, this.execution);
    const rejections: Record<string, number> = {};
    const reject = (rule: string) => (rejections[rule] = (rejections[rule] ?? 0) + 1);

    // Timeline: each timestamp maps to the bars that close at it.
    const events = new Map<number, { symbol: string; index: number }[]>();
    for (const [symbol, bars] of input.bars) {
      if (!specs.has(symbol)) continue;
      bars.forEach((b, index) => {
        const t = b.time.getTime();
        const list = events.get(t) ?? [];
        list.push({ symbol, index });
        events.set(t, list);
      });
    }
    const timeline = [...events.keys()].sort((a, b) => a - b);

    const seen = new Map<string, number>(); // bars visible per symbol
    const marks = new Map<string, number>();
    const pending = new Map<string, Signal[]>();
    const curve: { at: Date; equity: number }[] = [];
    const lookback = Math.max(strategy.warmup * 3, 300);
    let signals = 0;
    let dayKey = "";
    let dayStartEquity = input.initialCapital;
    const istDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });

    const dailyValue = (b: Bar) => b.volume * b.close * barsPerDay;

    for (const t of timeline) {
      const now = new Date(t);
      const day = istDay.format(now);
      if (day !== dayKey) {
        dayKey = day;
        dayStartEquity = account.equity(marks);
      }

      for (const { symbol, index } of events.get(t)!) {
        const bar = input.bars.get(symbol)![index];
        const inst = specs.get(symbol)!;

        // 1. Fill orders from the previous bar at this open.
        for (const sig of pending.get(symbol) ?? []) {
          if (sig.type === "close") {
            account.closePosition(symbol, bar.open, now, sig.reason, dailyValue(bar));
            continue;
          }
          const equity = account.equity(marks);
          const verdict = this.riskEngine.evaluate(
            { modelId: "backtest", symbol, side: sig.side, quantity: sig.quantity, stopLoss: sig.stopLoss, takeProfit: sig.takeProfit },
            {
              settings,
              marketOpen: true,
              now,
              instrument: { assetClass: inst.assetClass, onWatchlist: true, lotSize: inst.lotSize, marginRate: inst.marginRate, expiry: null, quote: { ltp: bar.open, stale: false } },
              account: {
                equity,
                cash: account.cash,
                todayPct: dayStartEquity > 0 ? ((equity - dayStartEquity) / dayStartEquity) * 100 : 0,
                derivativeNotional: account.derivativeNotional(marks),
                heldSymbols: account.positions.map((p) => p.symbol),
              },
            },
          );
          if (!verdict.ok) {
            reject(verdict.rule ?? "unknown");
            continue;
          }
          const filled = account.openPosition({ inst, side: sig.side, qty: sig.quantity, refPrice: bar.open, stopLoss: sig.stopLoss, takeProfit: sig.takeProfit, at: now, dailyValue: dailyValue(bar) });
          if (!filled) reject("cash");
        }
        pending.delete(symbol);

        // 2. Stops and targets against this bar's range.
        const pos = account.position(symbol);
        if (pos) {
          const long = pos.side === "long";
          const stopHit = long ? bar.low <= pos.stopLoss : bar.high >= pos.stopLoss;
          const targetHit = long ? bar.high >= pos.takeProfit : bar.low <= pos.takeProfit;
          if (stopHit) {
            const gapped = long ? bar.open <= pos.stopLoss : bar.open >= pos.stopLoss;
            account.closePosition(symbol, gapped ? bar.open : pos.stopLoss, now, "Stop-loss hit", dailyValue(bar));
          } else if (targetHit) {
            const gapped = long ? bar.open >= pos.takeProfit : bar.open <= pos.takeProfit;
            account.closePosition(symbol, gapped ? bar.open : pos.takeProfit, now, "Take-profit hit", dailyValue(bar));
          }
        }

        seen.set(symbol, index + 1);
        marks.set(symbol, bar.close);
      }

      // 3. Mark to market.
      const equity = account.equity(marks);
      curve.push({ at: now, equity });

      // 4. Strategy decides on information up to this close.
      const ctx: StrategyContext = {
        time: now,
        universe: instruments,
        history: (symbol) => {
          const n = seen.get(symbol) ?? 0;
          return (input.bars.get(symbol) ?? []).slice(Math.max(0, n - lookback), n);
        },
        position: (symbol) => account.position(symbol),
        equity,
        cash: account.cash,
      };
      for (const sig of strategy.onBar(ctx)) {
        signals++;
        const list = pending.get(sig.symbol) ?? [];
        list.push(sig);
        pending.set(sig.symbol, list);
      }
    }

    // Close what is still open at the last price, so every trade is realised.
    const end = new Date(timeline.at(-1) ?? Date.now());
    for (const p of account.positions) account.closePosition(p.symbol, marks.get(p.symbol) ?? p.entryPrice, end, "End of backtest");
    const finalEquity = account.cash;
    if (curve.length) curve[curve.length - 1] = { at: end, equity: finalEquity };

    const benchmarkCurve = BacktestEngine.benchmarkCurve(input.benchmark ?? [], input.initialCapital, timeline[0]);
    const report = this.analyzer.report({
      curve,
      trades: account.trades.map((t) => ({ pnl: t.pnl, openedAt: new Date(t.entryAt), closedAt: new Date(t.exitAt) })),
      benchmark: benchmarkCurve.map((p) => ({ at: new Date(p.t), equity: p.equity })),
      startingEquity: input.initialCapital,
    });

    return {
      report,
      equityCurve: curve.map((p) => ({ t: p.at.getTime(), equity: p.equity })),
      benchmarkCurve,
      trades: account.trades,
      rejections,
      signals,
      bars: timeline.length,
      finalEquity,
      totalCharges: account.totalCharges,
      totalSlippage: account.totalSlippage,
    };
  }

  /** Buy-and-hold of the benchmark, scaled to the starting capital. */
  static benchmarkCurve(bars: readonly Bar[], capital: number, from?: number) {
    const inRange = from != null ? bars.filter((b) => b.time.getTime() >= from) : bars;
    const base = inRange[0]?.close;
    return base ? inRange.map((b) => ({ t: b.time.getTime(), equity: (capital * b.close) / base })) : [];
  }
}
