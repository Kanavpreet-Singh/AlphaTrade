import { test } from "node:test";
import assert from "node:assert/strict";
import { ExecutionSimulator, IndianCostModel, NoSlippage, SquareRootImpactSlippage, ZeroCostModel, sideFor } from "../src/trading/execution";

const costs = new IndianCostModel();

test("equity delivery buy of ₹1 lakh: STT, stamp duty, capped brokerage and GST", () => {
  const f = costs.fees("equity", "buy", 100_000);
  assert.equal(f.brokerage, 20); // min(₹20, 0.03% = ₹30)
  assert.equal(f.stt, 100); // 0.1%
  assert.equal(f.stampDuty, 15); // 0.015%, buyer only
  assert.equal(f.exchange, 2.97);
  assert.equal(f.sebi, 0.1);
  assert.equal(f.gst, 4.15); // 18% of (20 + 2.97 + 0.1)
  assert.equal(f.total, 142.22);
});

test("sellers pay no stamp duty; futures pay STT only on the sell side", () => {
  assert.equal(costs.fees("equity", "sell", 100_000).stampDuty, 0);
  assert.equal(costs.fees("fno", "buy", 1_000_000).stt, 0);
  assert.equal(costs.fees("fno", "sell", 1_000_000).stt, 200); // 0.02%
});

test("small orders pay percentage brokerage below the flat cap", () => {
  assert.equal(costs.fees("equity", "buy", 10_000).brokerage, 3);
});

test("slippage is half-spread plus square-root impact, capped", () => {
  const s = new SquareRootImpactSlippage(0.1, 50);
  assert.equal(s.bps({ assetClass: "equity", side: "buy", price: 100, quantity: 10 }), 2); // no volume: spread only
  // 1% of daily value: 2 + 0.1 * sqrt(0.01) * 10_000 = 102 -> capped at 50
  assert.equal(s.bps({ assetClass: "equity", side: "buy", price: 100, quantity: 1_000, dailyValue: 10_000_000 }), 50);
  // 0.01% of daily value: 2 + 0.1 * 0.01 * 10_000 = 12
  assert.ok(Math.abs(s.bps({ assetClass: "equity", side: "buy", price: 100, quantity: 10, dailyValue: 10_000_000 }) - 12) < 1e-9);
});

test("fills move against the trader on both sides", () => {
  const sim = new ExecutionSimulator(new ZeroCostModel(), new SquareRootImpactSlippage());
  const buy = sim.fill({ assetClass: "equity", side: "buy", price: 1_000, quantity: 10 });
  const sell = sim.fill({ assetClass: "equity", side: "sell", price: 1_000, quantity: 10 });
  assert.equal(buy.price, 1_000.2);
  assert.equal(sell.price, 999.8);
  assert.ok(Math.abs(buy.slippageCost - 2) < 1e-9);
});

test("a frictionless simulator fills at the reference price", () => {
  const f = new ExecutionSimulator(new ZeroCostModel(), new NoSlippage()).fill({ assetClass: "fno", side: "sell", price: 26_000, quantity: 75 });
  assert.equal(f.price, 26_000);
  assert.equal(f.fees.total, 0);
});

test("order side follows position side and action", () => {
  assert.equal(sideFor("long", "open"), "buy");
  assert.equal(sideFor("long", "close"), "sell");
  assert.equal(sideFor("short", "open"), "sell");
  assert.equal(sideFor("short", "close"), "buy");
});
