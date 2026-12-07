import { test } from "node:test";
import assert from "node:assert/strict";
import { MarketSessionRule, RiskEngine, type OpenRequest, type RiskContext, type RiskRule } from "../src/trading/risk";

const ctx = (): RiskContext => ({
  settings: { tradingPaused: false, requireStop: true, maxOpen: 6, dailyLossPct: 2, maxPositionPct: 20, maxLeverage: 2 },
  marketOpen: true,
  now: new Date("2026-12-03T06:00:00Z"),
  instrument: { assetClass: "equity", onWatchlist: true, lotSize: 1, marginRate: 1, expiry: null, quote: { ltp: 100, stale: false } },
  account: { equity: 1_000_000, cash: 1_000_000, todayPct: 0, derivativeNotional: 0, heldSymbols: [] },
});
const order: OpenRequest = { modelId: "m", symbol: "ABC", side: "long", quantity: 10, stopLoss: 95, takeProfit: 110 };

test("the default engine runs every rule in a fixed, documented order", () => {
  const ids = new RiskEngine().ruleIds;
  assert.equal(ids[0], "kill-switch");
  assert.equal(ids.at(-1), "leverage");
  assert.equal(new Set(ids).size, ids.length);
});

test("rejections name the rule that fired and notify listeners", () => {
  const seen: string[] = [];
  const engine = new RiskEngine().onRejection((rule) => seen.push(rule));
  const r = engine.evaluate(order, { ...ctx(), marketOpen: false });
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.rule, "market-session");
  assert.deepEqual(seen, ["market-session"]);
});

test("rules can be removed and added without touching the others", () => {
  const engine = new RiskEngine().without(new MarketSessionRule().id);
  assert.equal(engine.evaluate(order, { ...ctx(), marketOpen: false }).ok, true);

  const noBanks: RiskRule = { id: "no-banks", needsMetrics: false, check: (req) => (req.symbol.endsWith("BANK") ? "No banks today." : null) };
  const custom = engine.with(noBanks);
  const r = custom.evaluate({ ...order, symbol: "HDFCBANK" }, ctx());
  assert.deepEqual(r, { ok: false, reason: "No banks today.", rule: "no-banks" });
});

test("duplicate rule ids are refused at construction", () => {
  assert.throws(() => new RiskEngine([new MarketSessionRule(), new MarketSessionRule()]), /Duplicate risk rule/);
});

test("order metrics are derived once from price, quantity and margin rate", () => {
  const c = ctx();
  c.instrument!.marginRate = 0.2;
  const m = RiskEngine.metrics({ ...order, quantity: 50 }, c);
  assert.deepEqual(m, { price: 100, notional: 5_000, margin: 1_000, equityPct: 0.1, isLeveraged: true });
  assert.equal(RiskEngine.metrics(order, { ...c, instrument: null }), null);
});
