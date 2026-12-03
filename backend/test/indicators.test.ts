import { test } from "node:test";
import assert from "node:assert/strict";
import { ema, last, macd, rsi } from "../src/indicators";
import { unrealised } from "../src/trading/portfolio";

test("EMA of a flat series is the series", () => {
  const e = ema(Array(30).fill(50), 20);
  assert.equal(e[18], null);
  assert.equal(last(e), 50);
});

test("RSI is 100 for a series that only rises and ~0 for one that only falls", () => {
  assert.equal(last(rsi(Array.from({ length: 30 }, (_, i) => i + 1))), 100);
  assert.ok(last(rsi(Array.from({ length: 30 }, (_, i) => 100 - i)))! < 1);
});

test("MACD histogram is positive in an accelerating uptrend", () => {
  const prices = Array.from({ length: 80 }, (_, i) => 100 + i * i * 0.05);
  assert.ok(last(macd(prices).hist)! > 0);
});

test("unrealised P&L respects direction", () => {
  assert.equal(unrealised({ side: "long", qty: 10, entryPrice: 100 }, 110), 100);
  assert.equal(unrealised({ side: "short", qty: 10, entryPrice: 100 }, 110), -100);
});
