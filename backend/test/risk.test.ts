import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateOpen, type OpenRequest, type RiskContext } from "../src/trading/risk";

const base = (): RiskContext => ({
  settings: { tradingPaused: false, requireStop: true, maxOpen: 6, dailyLossPct: 2, maxPositionPct: 20, maxLeverage: 2 },
  marketOpen: true,
  now: new Date("2026-12-03T06:00:00Z"),
  instrument: { assetClass: "equity", onWatchlist: true, lotSize: 1, marginRate: 1, expiry: null, quote: { ltp: 100, stale: false } },
  account: { equity: 1_000_000, cash: 1_000_000, todayPct: 0, derivativeNotional: 0, heldSymbols: [] },
});
const req = (o: Partial<OpenRequest> = {}): OpenRequest => ({ modelId: "m", symbol: "ABC", side: "long", quantity: 100, stopLoss: 95, takeProfit: 110, ...o });
const reason = (r: ReturnType<typeof evaluateOpen>) => (r.ok ? "" : r.reason);

test("approves a valid long and returns price and margin", () => {
  const r = evaluateOpen(req(), base());
  assert.deepEqual(r, { ok: true, price: 100, margin: 10_000 });
});

test("kill switch blocks everything", () => {
  const ctx = base();
  ctx.settings.tradingPaused = true;
  assert.match(reason(evaluateOpen(req(), ctx)), /paused/);
});

test("closed market blocks orders", () => {
  assert.match(reason(evaluateOpen(req(), { ...base(), marketOpen: false })), /closed/);
});

test("stale quotes block orders", () => {
  const ctx = base();
  ctx.instrument!.quote!.stale = true;
  assert.match(reason(evaluateOpen(req(), ctx)), /stale/);
});

test("indices and unknown instruments are not tradable", () => {
  assert.match(reason(evaluateOpen(req(), { ...base(), instrument: null })), /not a tradable/);
  const ctx = base();
  ctx.instrument!.assetClass = "index";
  assert.match(reason(evaluateOpen(req(), ctx)), /not a tradable/);
});

test("off-watchlist instruments are rejected", () => {
  const ctx = base();
  ctx.instrument!.onWatchlist = false;
  assert.match(reason(evaluateOpen(req(), ctx)), /watchlist/);
});

test("lot size and positive quantity are enforced", () => {
  const ctx = base();
  ctx.instrument!.lotSize = 75;
  assert.match(reason(evaluateOpen(req({ quantity: 100 }), ctx)), /lots of 75/);
  assert.match(reason(evaluateOpen(req({ quantity: 0 }), base())), /greater than zero/);
  assert.match(reason(evaluateOpen(req({ quantity: Number.NaN }), base())), /greater than zero/);
});

test("stop and target must bracket the price on the right side", () => {
  assert.match(reason(evaluateOpen(req({ stopLoss: 101 }), base())), /stopLoss must be below/);
  assert.match(reason(evaluateOpen(req({ side: "short", stopLoss: 95, takeProfit: 90 }), base())), /stopLoss must be above/);
  assert.equal(evaluateOpen(req({ side: "short", stopLoss: 105, takeProfit: 90 }), base()).ok, true);
});

test("stops are optional when the setting is off", () => {
  const ctx = base();
  ctx.settings.requireStop = false;
  assert.equal(evaluateOpen(req({ stopLoss: 0, takeProfit: 0 }), ctx).ok, true);
});

test("one position per symbol and a cap on open positions", () => {
  const ctx = base();
  ctx.account.heldSymbols = ["ABC"];
  assert.match(reason(evaluateOpen(req(), ctx)), /already hold/);
  ctx.account.heldSymbols = ["A", "B", "C", "D", "E", "F"];
  assert.match(reason(evaluateOpen(req(), ctx)), /limit of 6/);
});

test("daily loss limit stops new positions", () => {
  const ctx = base();
  ctx.account.todayPct = -2.1;
  assert.match(reason(evaluateOpen(req(), ctx)), /Daily loss limit/);
});

test("position size is capped as a share of equity", () => {
  assert.match(reason(evaluateOpen(req({ quantity: 2_001, takeProfit: 110 }), base())), /20\.0% of equity/);
  assert.equal(evaluateOpen(req({ quantity: 2_000 }), base()).ok, true);
});

test("cash must cover the margin", () => {
  const ctx = base();
  ctx.account.cash = 5_000;
  assert.match(reason(evaluateOpen(req(), ctx)), /Not enough cash/);
});

test("derivatives use margin and respect the leverage cap", () => {
  const ctx = base();
  // A stock future: lot 250 at ₹2,000, 20% margin.
  ctx.instrument = { assetClass: "fno", onWatchlist: true, lotSize: 250, marginRate: 0.2, expiry: new Date("2026-12-29T10:00:00Z"), quote: { ltp: 2_000, stale: false } };
  const order = req({ quantity: 250, stopLoss: 1_950, takeProfit: 2_100 });
  const ok = evaluateOpen(order, ctx);
  assert.deepEqual(ok, { ok: true, price: 2_000, margin: 2_000 * 250 * 0.2 });
  ctx.account.derivativeNotional = 1_600_000; // 1.6M + 0.5M new = 2.1x equity
  assert.match(reason(evaluateOpen(order, ctx)), /Leveraged exposure would be 2\.10x/);
});

test("one Nifty futures lot needs the position cap raised above the 20% default", () => {
  const ctx = base();
  ctx.instrument = { assetClass: "fno", onWatchlist: true, lotSize: 75, marginRate: 0.12, expiry: new Date("2026-12-29T10:00:00Z"), quote: { ltp: 26_000, stale: false } };
  const order = req({ quantity: 75, stopLoss: 25_800, takeProfit: 26_400 });
  assert.match(reason(evaluateOpen(order, ctx)), /23\.4% of equity/);
  ctx.settings.maxPositionPct = 25;
  assert.equal(evaluateOpen(order, ctx).ok, true);
});

test("contracts expiring within a day can't be opened", () => {
  const ctx = base();
  ctx.instrument!.expiry = new Date(ctx.now.getTime() + 3 * 3600_000);
  assert.match(reason(evaluateOpen(req(), ctx)), /expires within a day/);
});
