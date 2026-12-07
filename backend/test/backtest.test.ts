import { test } from "node:test";
import assert from "node:assert/strict";
import { BacktestEngine } from "../src/backtest/engine";
import { createStrategy, describeStrategies } from "../src/backtest/strategies";
import type { Bar, InstrumentSpec, Signal, Strategy, StrategyContext } from "../src/backtest/types";
import { ExecutionSimulator, NoSlippage, ZeroCostModel } from "../src/trading/execution";

const frictionless = () => new BacktestEngine(new ExecutionSimulator(new ZeroCostModel(), new NoSlippage()));
const inst: InstrumentSpec = { symbol: "ABC", assetClass: "equity", lotSize: 1, marginRate: 1 };
const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i, 10));
const bar = (i: number, o: number, h: number, l: number, c: number): Bar => ({ time: day(i), open: o, high: h, low: l, close: c, volume: 1e6 });
const flat = (i: number, p: number) => bar(i, p, p, p, p);

/** Emits the given signals on the given bar indices. */
class Scripted implements Strategy {
  readonly id = "scripted";
  readonly description = "test";
  readonly warmup = 1;
  private i = -1;
  constructor(private readonly plan: Record<number, Signal[]>) {}
  onBar(_ctx: StrategyContext) {
    this.i++;
    return this.plan[this.i] ?? [];
  }
}
const buy = (qty: number, stopLoss = 1, takeProfit = 1_000): Signal => ({ type: "open", symbol: "ABC", side: "long", quantity: qty, stopLoss, takeProfit, reason: "" });
const run = (bars: Bar[], plan: Record<number, Signal[]>, engine = frictionless()) =>
  engine.run({ strategy: new Scripted(plan), instruments: [inst], bars: new Map([["ABC", bars]]), initialCapital: 100_000, risk: { maxPositionPct: 100 } });

test("orders fill at the next bar's open, never at the signal bar's close", () => {
  const r = run([flat(0, 100), bar(1, 105, 106, 104, 106), flat(2, 110)], { 0: [buy(100)] });
  assert.equal(r.trades[0].entryPrice, 105);
  // Closed at the end of the test at the last close: (110 - 105) * 100.
  assert.equal(r.trades[0].pnl, 500);
  assert.equal(r.finalEquity, 100_500);
});

test("a gap through the stop fills at the open, not at the stop", () => {
  const r = run([flat(0, 100), flat(1, 100), bar(2, 90, 92, 89, 91)], { 0: [buy(100, 95, 120)] });
  assert.equal(r.trades[0].exitPrice, 90);
  assert.equal(r.trades[0].exitReason, "Stop-loss hit");
});

test("if a bar touches both stop and target, the stop is assumed to fill first", () => {
  const r = run([flat(0, 100), flat(1, 100), bar(2, 100, 125, 90, 110)], { 0: [buy(100, 95, 120)] });
  assert.equal(r.trades[0].exitPrice, 95);
});

test("targets fill at the level when not gapped", () => {
  const r = run([flat(0, 100), flat(1, 100), bar(2, 101, 125, 100, 110)], { 0: [buy(100, 95, 120)] });
  assert.equal(r.trades[0].exitPrice, 120);
  assert.equal(r.trades[0].exitReason, "Take-profit hit");
});

test("orders pass through the live risk engine", () => {
  const engine = frictionless();
  const r = engine.run({ strategy: new Scripted({ 0: [buy(500)] }), instruments: [inst], bars: new Map([["ABC", [flat(0, 100), flat(1, 100)]]]), initialCapital: 100_000 });
  // ₹50,000 is 50% of equity; the default cap is 20%.
  assert.deepEqual(r.rejections, { "position-size": 1 });
  assert.equal(r.trades.length, 0);
});

test("charges and slippage reduce the result", () => {
  const bars = [flat(0, 100), flat(1, 100), flat(2, 100)];
  const r = run(bars, { 0: [buy(100)] }, new BacktestEngine());
  assert.ok(r.totalCharges > 0);
  assert.ok(r.totalSlippage > 0);
  assert.ok(r.finalEquity < 100_000);
  assert.ok(Math.abs(r.finalEquity - (100_000 + r.trades[0].pnl)) < 1e-6);
});

test("EMA crossover trades a V-shaped market and reports statistics", () => {
  const prices = [...Array.from({ length: 60 }, (_, i) => 200 - i), ...Array.from({ length: 60 }, (_, i) => 141 + i * 1.5)];
  const bars = prices.map((p, i) => flat(i, p));
  const { strategy } = createStrategy("ema-crossover", { fast: 5, slow: 20, stopPct: 10, targetPct: 30 });
  const r = frictionless().run({ strategy, instruments: [inst], bars: new Map([["ABC", bars]]), initialCapital: 100_000 });
  assert.ok(r.trades.length >= 1);
  assert.ok(r.trades[0].entryAt > day(60).getTime(), "enters after the turn");
  assert.ok(r.finalEquity > 100_000);
  assert.equal(r.report.trades, r.trades.length);
  assert.equal(r.equityCurve.length, bars.length);
});

test("benchmark curve is buy-and-hold scaled to capital", () => {
  const c = BacktestEngine.benchmarkCurve([flat(0, 100), flat(1, 110)], 1_000);
  assert.deepEqual(c.map((p) => p.equity), [1_000, 1_100]);
});

test("strategy parameters are validated", () => {
  assert.throws(() => createStrategy("ema-crossover", { fast: 50, slow: 20 }), /fast must be shorter/);
  assert.throws(() => createStrategy("nope"), /Unknown strategy/);
  assert.equal(describeStrategies().length, 4);
});
