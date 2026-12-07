// Portfolio performance analytics. Pure functions of an equity curve, a list of
// closed trades and an optional benchmark curve, so they are exact, testable
// and shared by the live leaderboard and the backtester.

export interface EquityPoint {
  at: Date;
  equity: number;
}

export interface ClosedTrade {
  pnl: number;
  openedAt?: Date;
  closedAt?: Date;
}

export interface DrawdownStats {
  maxDrawdownPct: number;
  /** Longest stretch below a previous peak, in calendar days. */
  longestDrawdownDays: number;
  currentDrawdownPct: number;
}

export interface TradeStats {
  trades: number;
  winRate: number;
  profitFactor: number | null;
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number | null;
  largestWin: number;
  largestLoss: number;
  avgHoldingHours: number | null;
}

export interface RiskStats {
  totalReturnPct: number;
  cagrPct: number | null;
  volatilityPct: number;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  /** One-day historical value at risk (95%), as a positive percentage loss. */
  var95Pct: number | null;
  /** Expected shortfall: average loss on days worse than VaR. */
  cvar95Pct: number | null;
  beta: number | null;
  /** Annualised Jensen's alpha against the benchmark, in percent. */
  alphaPct: number | null;
  informationRatio: number | null;
  tradingDays: number;
}

export interface PerformanceReport extends RiskStats, DrawdownStats, TradeStats {}

export interface AnalyzerOptions {
  /** Annual risk-free rate (India 91-day T-bill ≈ 6.5%). */
  riskFreeRate?: number;
  periodsPerYear?: number;
  timeZone?: string;
}

const DAY_MS = 86_400_000;

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Sample standard deviation (n - 1). */
export function stdev(xs: number[]) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

export function covariance(xs: number[], ys: number[]) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 0;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let s = 0;
  for (let i = 0; i < n; i++) s += (xs[i] - mx) * (ys[i] - my);
  return s / (n - 1);
}

/** Value at the given quantile, linear interpolation between order statistics. */
export function quantile(xs: number[], q: number) {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

export class PerformanceAnalyzer {
  private readonly rf: number;
  private readonly periods: number;
  private readonly dayKey: Intl.DateTimeFormat;

  constructor(opts: AnalyzerOptions = {}) {
    this.rf = opts.riskFreeRate ?? 0.065;
    this.periods = opts.periodsPerYear ?? 252;
    this.dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: opts.timeZone ?? "Asia/Kolkata" });
  }

  /** The last equity value of each calendar day, in order. */
  dailyCloses(curve: EquityPoint[]): { day: string; equity: number }[] {
    const byDay = new Map<string, number>();
    for (const p of [...curve].sort((a, b) => a.at.getTime() - b.at.getTime())) byDay.set(this.dayKey.format(p.at), p.equity);
    return [...byDay].map(([day, equity]) => ({ day, equity }));
  }

  static returns(values: number[]) {
    const out: number[] = [];
    for (let i = 1; i < values.length; i++) if (values[i - 1] > 0) out.push(values[i] / values[i - 1] - 1);
    return out;
  }

  drawdowns(curve: EquityPoint[], startingEquity?: number): DrawdownStats {
    const pts = [...curve].sort((a, b) => a.at.getTime() - b.at.getTime());
    if (!pts.length) return { maxDrawdownPct: 0, longestDrawdownDays: 0, currentDrawdownPct: 0 };
    let peak = Math.max(startingEquity ?? pts[0].equity, pts[0].equity);
    let peakAt = pts[0].at.getTime();
    let maxDd = 0;
    let longest = 0;
    for (const p of pts) {
      if (p.equity >= peak) {
        peak = p.equity;
        peakAt = p.at.getTime();
      } else {
        maxDd = Math.max(maxDd, (peak - p.equity) / peak);
        longest = Math.max(longest, (p.at.getTime() - peakAt) / DAY_MS);
      }
    }
    const last = pts.at(-1)!.equity;
    return { maxDrawdownPct: maxDd * 100, longestDrawdownDays: Math.round(longest * 10) / 10, currentDrawdownPct: ((peak - last) / peak) * 100 };
  }

  tradeStats(trades: ClosedTrade[]): TradeStats {
    const wins = trades.filter((t) => t.pnl > 0).map((t) => t.pnl);
    const losses = trades.filter((t) => t.pnl < 0).map((t) => t.pnl);
    const grossWin = wins.reduce((a, b) => a + b, 0);
    const grossLoss = -losses.reduce((a, b) => a + b, 0);
    const held = trades.filter((t) => t.openedAt && t.closedAt).map((t) => (t.closedAt!.getTime() - t.openedAt!.getTime()) / 3_600_000);
    const avgWin = mean(wins);
    const avgLoss = mean(losses);
    return {
      trades: trades.length,
      winRate: trades.length ? (wins.length / trades.length) * 100 : 0,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
      expectancy: mean(trades.map((t) => t.pnl)),
      avgWin,
      avgLoss,
      payoffRatio: avgLoss < 0 ? avgWin / -avgLoss : null,
      largestWin: wins.length ? Math.max(...wins) : 0,
      largestLoss: losses.length ? Math.min(...losses) : 0,
      avgHoldingHours: held.length ? mean(held) : null,
    };
  }

  riskStats(curve: EquityPoint[], benchmark: EquityPoint[] = [], startingEquity?: number): RiskStats {
    const daily = this.dailyCloses(curve);
    const values = startingEquity != null ? [startingEquity, ...daily.map((d) => d.equity)] : daily.map((d) => d.equity);
    const rets = PerformanceAnalyzer.returns(values);
    const first = values[0] ?? 0;
    const last = values.at(-1) ?? 0;
    const totalReturn = first > 0 ? last / first - 1 : 0;
    const years = daily.length / this.periods;
    const rfPeriod = (1 + this.rf) ** (1 / this.periods) - 1;
    const excess = rets.map((r) => r - rfPeriod);
    const enough = rets.length >= 2;

    const sd = stdev(rets);
    const downside = Math.sqrt(mean(excess.map((r) => Math.min(0, r) ** 2)));
    const annual = Math.sqrt(this.periods);
    const cagr = years > 0 && first > 0 && last > 0 ? (last / first) ** (1 / Math.max(years, 1 / this.periods)) - 1 : null;
    const dd = this.drawdowns(curve, startingEquity).maxDrawdownPct / 100;

    const var95 = enough ? -quantile(rets, 0.05) : null;
    const tail = rets.filter((r) => var95 != null && r <= -var95);
    const cvar95 = enough && tail.length ? -mean(tail) : null;

    // Benchmark statistics on days present in both curves.
    let beta: number | null = null;
    let alpha: number | null = null;
    let ir: number | null = null;
    if (benchmark.length) {
      const bench = new Map(this.dailyCloses(benchmark).map((d) => [d.day, d.equity]));
      const common = daily.filter((d) => bench.has(d.day));
      const pr = PerformanceAnalyzer.returns(common.map((d) => d.equity));
      const br = PerformanceAnalyzer.returns(common.map((d) => bench.get(d.day)!));
      const vb = stdev(br) ** 2;
      if (pr.length >= 2 && vb > 0) {
        beta = covariance(pr, br) / vb;
        alpha = (mean(pr) - rfPeriod - beta * (mean(br) - rfPeriod)) * this.periods * 100;
        const active = pr.map((r, i) => r - br[i]);
        const te = stdev(active);
        ir = te > 0 ? (mean(active) / te) * annual : null;
      }
    }

    return {
      totalReturnPct: totalReturn * 100,
      cagrPct: cagr != null ? cagr * 100 : null,
      volatilityPct: sd * annual * 100,
      sharpe: enough && sd > 0 ? (mean(excess) / sd) * annual : null,
      sortino: enough && downside > 0 ? (mean(excess) / downside) * annual : null,
      calmar: cagr != null && dd > 0 ? cagr / dd : null,
      var95Pct: var95 != null ? var95 * 100 : null,
      cvar95Pct: cvar95 != null ? cvar95 * 100 : null,
      beta,
      alphaPct: alpha,
      informationRatio: ir,
      tradingDays: daily.length,
    };
  }

  report(input: { curve: EquityPoint[]; trades: ClosedTrade[]; benchmark?: EquityPoint[]; startingEquity?: number }): PerformanceReport {
    return {
      ...this.riskStats(input.curve, input.benchmark, input.startingEquity),
      ...this.drawdowns(input.curve, input.startingEquity),
      ...this.tradeStats(input.trades),
    };
  }
}
