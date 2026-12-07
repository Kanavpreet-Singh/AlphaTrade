import { test } from "node:test";
import assert from "node:assert/strict";
import { isSessionOpen } from "../src/market/hours";
import { quoteFromIntraday } from "../src/market/providers/yahoo";
import { frontMonth, parseInstrumentsCsv } from "../src/market/providers/kite";
import { bsPrice, impliedVol } from "../src/options/analytics";

const ist = (s: string) => new Date(`${s}+05:30`);

test("NSE session: 09:15 to 15:30 IST on weekdays", () => {
  const none = new Set<string>();
  assert.equal(isSessionOpen(ist("2026-12-03T09:14:00"), none), false);
  assert.equal(isSessionOpen(ist("2026-12-03T09:15:00"), none), true);
  assert.equal(isSessionOpen(ist("2026-12-03T15:29:00"), none), true);
  assert.equal(isSessionOpen(ist("2026-12-03T15:30:00"), none), false);
  assert.equal(isSessionOpen(ist("2026-12-05T11:00:00"), none), false); // Saturday
});

test("holidays close the session", () => {
  assert.equal(isSessionOpen(ist("2026-12-25T11:00:00"), new Set(["2026-12-25"])), false);
});

test("Yahoo quote uses yesterday's last bar as previous close and today's first bar as open", () => {
  const bar = (t: string, o: number, c: number) => ({ time: ist(t), open: o, high: Math.max(o, c), low: Math.min(o, c), close: c, volume: 10 });
  const candles = [bar("2026-12-02T15:25:00", 100, 101), bar("2026-12-03T09:15:00", 102, 103), bar("2026-12-03T09:20:00", 103, 104)];
  const q = quoteFromIntraday({ regularMarketPrice: 104 }, candles)!;
  assert.equal(q.prevClose, 101);
  assert.equal(q.open, 102);
  assert.equal(q.ltp, 104);
  assert.equal(q.high, 104);
  assert.equal(q.volume, 20);
});

test("Kite instruments CSV parsing and front-month selection", () => {
  const csv = [
    "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange",
    '1,1,NIFTY26DECFUT,"NIFTY",0,2026-12-29,0,0.05,75,FUT,NFO-FUT,NFO',
    '2,2,NIFTY27JANFUT,"NIFTY",0,2027-01-26,0,0.05,75,FUT,NFO-FUT,NFO',
    '3,3,NIFTY26NOVFUT,"NIFTY",0,2026-11-24,0,0.05,75,FUT,NFO-FUT,NFO',
  ].join("\n");
  const rows = parseInstrumentsCsv(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, "NIFTY");
  const fm = frontMonth(rows, ["NIFTY"], "FUT", "2026-12-03");
  assert.equal(fm.get("NIFTY")?.tradingsymbol, "NIFTY26DECFUT");
});

test("implied volatility inverts Black–Scholes", () => {
  for (const call of [true, false]) {
    const o = { type: call ? ("CE" as const) : ("PE" as const), spot: 26_000, strike: 26_100, t: 7 / 365, r: 0.065 };
    const price = bsPrice({ ...o, vol: 0.14 });
    assert.ok(Math.abs(impliedVol(price, o)! - 0.14) < 1e-4);
  }
});
