import { test } from "node:test";
import assert from "node:assert/strict";
import { PerformanceAnalyzer, covariance, quantile, stdev } from "../src/analytics/performance";

const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
// One point per IST day at 15:30.
const curve = (values: number[], start = "2026-11-02") =>
  values.map((equity, i) => ({ at: new Date(new Date(`${start}T15:30:00+05:30`).getTime() + i * 86_400_000), equity }));

const zeroRf = new PerformanceAnalyzer({ riskFreeRate: 0 });

test("basic statistics", () => {
  close(stdev([2, 4, 4, 4, 5, 5, 7, 9]), 2.13808994);
  close(covariance([1, 2, 3], [2, 4, 6]), 2);
  assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
  close(quantile([0, 10], 0.05), 0.5);
});

test("drawdown depth, duration and recovery", () => {
  const dd = zeroRf.drawdowns(curve([100, 120, 90, 100, 130, 117]));
  close(dd.maxDrawdownPct, 25);
  assert.equal(dd.longestDrawdownDays, 2);
  close(dd.currentDrawdownPct, 10);
});

test("starting capital counts as the first peak", () => {
  close(zeroRf.drawdowns(curve([90, 95]), 100).maxDrawdownPct, 10);
});

test("intraday points collapse to the day's last value", () => {
  const a = new PerformanceAnalyzer();
  const pts = [
    { at: new Date("2026-11-02T04:00:00Z"), equity: 1 },
    { at: new Date("2026-11-02T09:00:00Z"), equity: 2 },
    { at: new Date("2026-11-03T09:00:00Z"), equity: 3 },
  ];
  assert.deepEqual(a.dailyCloses(pts), [
    { day: "2026-11-02", equity: 2 },
    { day: "2026-11-03", equity: 3 },
  ]);
});

test("Sharpe and Sortino from daily returns", () => {
  const values = [100, 101, 100.5, 102, 101, 103];
  const r = zeroRf.riskStats(curve(values));
  const rets = PerformanceAnalyzer.returns(values);
  const m = rets.reduce((a, b) => a + b) / rets.length;
  close(r.sharpe!, (m / stdev(rets)) * Math.sqrt(252));
  const downside = Math.sqrt(rets.reduce((a, x) => a + Math.min(0, x) ** 2, 0) / rets.length);
  close(r.sortino!, (m / downside) * Math.sqrt(252));
  close(r.totalReturnPct, 3);
  assert.ok(r.sortino! > r.sharpe!);
});

test("a portfolio that is the benchmark has beta 1 and zero alpha", () => {
  const values = [100, 102, 99, 103, 104, 101, 106];
  const r = zeroRf.riskStats(curve(values), curve(values));
  close(r.beta!, 1);
  close(r.alphaPct!, 0);
  assert.equal(r.informationRatio, null); // no tracking error
});

test("a 2x leveraged copy of the benchmark has beta 2", () => {
  const bench = [100, 102, 99, 103, 104, 101, 106];
  const lev = [100];
  for (let i = 1; i < bench.length; i++) lev.push(lev[i - 1] * (1 + 2 * (bench[i] / bench[i - 1] - 1)));
  close(zeroRf.riskStats(curve(lev), curve(bench)).beta!, 2);
});

test("historical VaR and expected shortfall are positive losses", () => {
  const values = [100];
  const rets = [0.01, -0.02, 0.005, -0.04, 0.012, 0.003, -0.01, 0.02, -0.005, 0.007];
  for (const r of rets) values.push(values.at(-1)! * (1 + r));
  const s = zeroRf.riskStats(curve(values));
  assert.ok(s.var95Pct! > 2 && s.var95Pct! < 4);
  assert.ok(s.cvar95Pct! >= s.var95Pct!);
});

test("trade statistics: win rate, profit factor, expectancy, payoff", () => {
  const t = zeroRf.tradeStats([{ pnl: 300 }, { pnl: -100 }, { pnl: 200 }, { pnl: -200 }]);
  assert.equal(t.winRate, 50);
  close(t.profitFactor!, 500 / 300);
  assert.equal(t.expectancy, 50);
  close(t.payoffRatio!, 250 / 150);
  assert.equal(t.largestLoss, -200);
});

test("no data gives neutral, non-NaN results", () => {
  const r = zeroRf.report({ curve: [], trades: [] });
  assert.equal(r.sharpe, null);
  assert.equal(r.maxDrawdownPct, 0);
  assert.equal(r.winRate, 0);
  assert.equal(r.profitFactor, null);
});
