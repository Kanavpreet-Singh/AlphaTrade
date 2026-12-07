import { test } from "node:test";
import assert from "node:assert/strict";
import { OptionStrategyAnalyzer, bsGreeks, bsPrice, buildPreset, impliedVol, normCdf, type BsInput, type StrategyLeg } from "../src/options/analytics";

const close = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const base: BsInput = { type: "CE", spot: 100, strike: 100, t: 1, vol: 0.2, r: 0.05 };

test("normal CDF matches reference values", () => {
  close(normCdf(0), 0.5, 1e-12);
  close(normCdf(1.96), 0.9750021048517795, 1e-12);
  close(normCdf(-3), 0.0013498980316301, 1e-12);
});

test("Black-Scholes matches the textbook example and put-call parity", () => {
  close(bsPrice(base), 10.450583572185565);
  close(bsPrice({ ...base, type: "PE" }), 5.573526022256971);
  const { spot: S, strike: K, r, t } = { ...base, spot: 103, strike: 97, r: 0.065, t: 0.3 };
  const c = bsPrice({ ...base, spot: S, strike: K, r, t });
  const p = bsPrice({ ...base, type: "PE", spot: S, strike: K, r, t });
  close(c - p, S - K * Math.exp(-r * t), 1e-9);
});

test("Greeks agree with finite differences", () => {
  for (const type of ["CE", "PE"] as const) {
    const o = { ...base, type, spot: 104 };
    const g = bsGreeks(o);
    const h = 0.01;
    close(g.delta, (bsPrice({ ...o, spot: 104 + h }) - bsPrice({ ...o, spot: 104 - h })) / (2 * h));
    close(g.gamma, (bsPrice({ ...o, spot: 104 + h }) - 2 * bsPrice(o) + bsPrice({ ...o, spot: 104 - h })) / (h * h), 1e-3);
    close(g.vega, (bsPrice({ ...o, vol: 0.21 }) - bsPrice({ ...o, vol: 0.19 })) / 2, 1e-3);
    close(g.theta, (bsPrice({ ...o, t: 1 - 1 / 365 }) - bsPrice(o)), 1e-3);
    close(g.rho, (bsPrice({ ...o, r: 0.06 }) - bsPrice({ ...o, r: 0.04 })) / 2, 1e-3);
  }
});

test("implied volatility recovers the input volatility", () => {
  for (const vol of [0.08, 0.2, 0.55, 1.2]) {
    for (const strike of [80, 95, 100, 105, 125]) {
      const o = { ...base, strike, vol, t: 0.1 };
      const price = bsPrice(o);
      // Skip options with (almost) no time value: their volatility isn't identifiable from the price.
      if (price - Math.max(0, o.spot - o.strike * Math.exp(-o.r * o.t)) < 0.01) continue;
      close(impliedVol(price, o)!, vol, 1e-5);
    }
  }
  assert.equal(impliedVol(150, base), null); // above the no-arbitrage bound
});

const call = (o: Partial<StrategyLeg> = {}): StrategyLeg => ({ type: "CE", side: "buy", strike: 100, qty: 1, premium: 5, vol: 0.2, expiryDays: 30, ...o });
const mkt = { spot: 100, r: 0.065 };

test("long call: unlimited upside, loss capped at the premium, breakeven at strike + premium", () => {
  const a = new OptionStrategyAnalyzer([call({ qty: 75 })], mkt);
  const r = a.report();
  assert.equal(r.maxProfit, null);
  close(r.maxLoss!, -375);
  assert.deepEqual(r.breakevens, [105]);
  close(r.netPremium, -375);
  assert.ok(r.greeks.delta > 0 && r.greeks.theta < 0);
});

test("short strangle has unlimited loss; iron condor is bounded on both sides", () => {
  const legs = buildPreset("short-strangle", { spot: 26_000, strikeStep: 50, vol: 0.14, r: 0.065, expiryDays: 14, lotSize: 75 });
  assert.equal(new OptionStrategyAnalyzer(legs, { spot: 26_000, r: 0.065 }).extremes().maxLoss, null);

  const condor = new OptionStrategyAnalyzer(buildPreset("iron-condor", { spot: 26_000, strikeStep: 50, vol: 0.14, r: 0.065, expiryDays: 14, lotSize: 75 }), { spot: 26_000, r: 0.065 });
  const r = condor.report();
  assert.ok(r.maxProfit! > 0 && r.maxLoss! < 0);
  close(r.maxProfit!, r.netPremium, 1e-6); // a condor keeps its credit when price stays between the short strikes
  close(r.maxLoss!, r.netPremium - 150 * 75, 1e-6); // wing width 150 points
  assert.equal(r.breakevens.length, 2);
  assert.ok(r.probabilityOfProfit > 0.2 && r.probabilityOfProfit < 0.6);
  assert.ok(Math.abs(r.greeks.delta) < 10, "roughly delta-neutral");
});

test("a straddle has two breakevens, symmetric around the strike", () => {
  const a = new OptionStrategyAnalyzer([call(), call({ type: "PE" })], mkt);
  assert.deepEqual(a.breakevens(), [90, 110]);
});

test("today's curve converges to the expiry payoff at expiry", () => {
  const a = new OptionStrategyAnalyzer([call()], mkt);
  close(a.valueAt(110, 30), a.payoffAtExpiry(110), 1e-9);
  assert.ok(a.valueAt(100, 0) > a.payoffAtExpiry(100), "time value before expiry");
});

test("a futures leg is linear and has delta equal to its quantity", () => {
  const a = new OptionStrategyAnalyzer([{ type: "FUT", side: "sell", strike: 100, qty: 50, premium: 0, vol: 0.2, expiryDays: 30 }], mkt);
  assert.equal(a.payoffAtExpiry(90), 500);
  assert.equal(a.greeks().delta, -50);
});
