import { config } from "../../config";
import { redis } from "../../lib/redis";
import { mapPool } from "../../lib/pool";
import type { FetchedCandle, FetchedQuote, IntradayResult, MarketDataProvider, ProviderInstrument } from "./types";

// Zerodha Kite Connect v3 (https://kite.trade/docs/connect/v3/).
// Used for NSE F&O and MCX, which free feeds don't carry. Enabled when
// KITE_API_KEY and an access token are present. Kite access tokens expire
// every morning, so the current token can be replaced at runtime through
// PUT /api/admin/kite-token (stored in Redis, overrides the env value).

const BASE = "https://api.kite.trade";
const TOKEN_KEY = "alphatrade:kite:access_token";
const HISTORICAL_CONCURRENCY = 3; // Kite allows 3 historical requests per second

export async function kiteAccessToken() {
  return (await redis().get(TOKEN_KEY)) || config.kite.accessToken;
}

export async function setKiteAccessToken(token: string) {
  // Kite tokens are valid until about 06:00 IST the next day.
  await redis().set(TOKEN_KEY, token, "EX", 24 * 3600);
}

export async function kiteReady() {
  return Boolean(config.kite.apiKey && (await kiteAccessToken()));
}

async function kiteFetch<T>(path: string): Promise<T> {
  const token = await kiteAccessToken();
  if (!config.kite.apiKey || !token) throw new Error("Kite Connect is not configured.");
  const res = await fetch(`${BASE}${path}`, {
    headers: { "X-Kite-Version": "3", Authorization: `token ${config.kite.apiKey}:${token}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 403) throw new Error("Kite access token expired or invalid. Log in again and update it.");
  if (!res.ok) throw new Error(`Kite ${res.status} on ${path}`);
  if (path.startsWith("/instruments/") && !path.includes("historical")) return (await res.text()) as T;
  const body = (await res.json()) as { status: string; data: T; message?: string };
  if (body.status !== "success") throw new Error(`Kite: ${body.message ?? "request failed"}`);
  return body.data;
}

type KiteQuote = {
  instrument_token: number;
  last_price: number;
  volume?: number;
  oi?: number;
  timestamp?: string;
  ohlc: { open: number; high: number; low: number; close: number };
};

/** Kite timestamps are IST wall-clock strings like "2026-12-03 15:29:59". */
const parseIst = (s?: string) => (s ? new Date(`${s.replace(" ", "T")}+05:30`) : new Date());

export async function kiteQuotes(kiteSymbols: string[]) {
  const out = new Map<string, KiteQuote>();
  for (let i = 0; i < kiteSymbols.length; i += 500) {
    const chunk = kiteSymbols.slice(i, i + 500);
    const data = await kiteFetch<Record<string, KiteQuote>>(`/quote?${chunk.map((s) => `i=${encodeURIComponent(s)}`).join("&")}`);
    for (const [k, v] of Object.entries(data)) out.set(k, v);
  }
  return out;
}

const toQuote = (q: KiteQuote): FetchedQuote => ({
  ltp: q.last_price,
  prevClose: q.ohlc.close, // Kite's ohlc.close is the previous session's close
  open: q.ohlc.open,
  high: q.ohlc.high,
  low: q.ohlc.low,
  volume: q.volume ?? 0,
  oi: q.oi,
  updatedAt: parseIst(q.timestamp),
});

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

async function historical(token: number, interval: "5minute" | "day", days: number): Promise<FetchedCandle[]> {
  const to = new Date();
  const from = new Date(Date.now() - days * 86_400_000);
  const q = `from=${ymd(from)}+09:00:00&to=${ymd(to)}+23:59:59`;
  const data = await kiteFetch<{ candles: [string, number, number, number, number, number][] }>(
    `/instruments/historical/${token}/${interval}?${q}`,
  );
  return data.candles.map(([t, o, h, l, c, v]) => ({ time: new Date(t), open: o, high: h, low: l, close: c, volume: v }));
}

export const kite: MarketDataProvider = {
  name: "kite",
  async intraday(instruments: ProviderInstrument[]) {
    const results = new Map<string, IntradayResult>();
    const withSym = instruments.filter((i) => i.kiteSymbol);
    const failures: string[] = [];
    let quotes = new Map<string, KiteQuote>();
    try {
      quotes = await kiteQuotes(withSym.map((i) => i.kiteSymbol!));
    } catch (e) {
      return { results, failures: [`kite quotes: ${(e as Error).message}`] };
    }
    failures.push(
      ...(await mapPool(
        withSym,
        HISTORICAL_CONCURRENCY,
        async (inst) => {
          const q = quotes.get(inst.kiteSymbol!);
          const candles = inst.kiteToken ? await historical(inst.kiteToken, "5minute", 5) : [];
          results.set(inst.symbol, { quote: q ? toQuote(q) : null, candles });
        },
        (i) => i.symbol,
      )),
    );
    return { results, failures };
  },
  async daily(inst) {
    return inst.kiteToken ? historical(inst.kiteToken, "day", 365) : [];
  },
};

// ---------------------------------------------------------------- contracts

export type KiteInstrumentRow = {
  instrument_token: number;
  tradingsymbol: string;
  name: string;
  expiry: string; // YYYY-MM-DD
  strike: number;
  lot_size: number;
  instrument_type: string; // FUT | CE | PE
  segment: string;
  exchange: string;
};

/** Parse Kite's instruments CSV dump. */
export function parseInstrumentsCsv(csv: string): KiteInstrumentRow[] {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const cols = header.split(",");
  const idx = (n: string) => cols.indexOf(n);
  const I = {
    token: idx("instrument_token"), sym: idx("tradingsymbol"), name: idx("name"), expiry: idx("expiry"),
    strike: idx("strike"), lot: idx("lot_size"), type: idx("instrument_type"), seg: idx("segment"), ex: idx("exchange"),
  };
  return lines.map((l) => {
    const c = l.split(",");
    return {
      instrument_token: Number(c[I.token]),
      tradingsymbol: c[I.sym],
      name: c[I.name]?.replace(/"/g, ""),
      expiry: c[I.expiry],
      strike: Number(c[I.strike]),
      lot_size: Number(c[I.lot]),
      instrument_type: c[I.type],
      segment: c[I.seg],
      exchange: c[I.ex],
    };
  });
}

export async function instrumentsDump(exchange: "NFO" | "MCX") {
  return parseInstrumentsCsv(await kiteFetch<string>(`/instruments/${exchange}`));
}

/** Front-month (nearest unexpired) contract per underlying name. */
export function frontMonth(rows: KiteInstrumentRow[], names: string[], type = "FUT", today = ymd(new Date())) {
  const out = new Map<string, KiteInstrumentRow>();
  for (const r of rows) {
    if (r.instrument_type !== type || !names.includes(r.name) || r.expiry < today) continue;
    const cur = out.get(r.name);
    if (!cur || r.expiry < cur.expiry) out.set(r.name, r);
  }
  return out;
}

// ---------------------------------------------------------------- option chain

const CHAIN_KEY = "alphatrade:kite:nifty_chain_contracts";
const PREV_OI_KEY = "alphatrade:kite:nifty_prev_oi";

/** Store the nearest-expiry NIFTY option contracts (called by the daily contract sync). */
export async function storeNiftyOptionContracts(nfo: KiteInstrumentRow[], today = ymd(new Date())) {
  const opts = nfo.filter((r) => r.name === "NIFTY" && (r.instrument_type === "CE" || r.instrument_type === "PE") && r.expiry >= today);
  const nearest = opts.reduce((m, r) => (r.expiry < m ? r.expiry : m), "9999-12-31");
  const chain = opts.filter((r) => r.expiry === nearest).map((r) => ({ s: r.tradingsymbol, k: r.strike, t: r.instrument_type }));
  await redis().set(CHAIN_KEY, JSON.stringify({ expiry: nearest, contracts: chain }), "EX", 7 * 86_400);
}

/** Save today's closing OI so tomorrow's chain can show the change. */
export async function storeClosingOi() {
  const raw = await redis().get(CHAIN_KEY);
  if (!raw) return;
  const { contracts } = JSON.parse(raw) as { contracts: { s: string }[] };
  const q = await kiteQuotes(contracts.map((c) => `NFO:${c.s}`));
  const oi: Record<string, number> = {};
  for (const [k, v] of q) oi[k] = v.oi ?? 0;
  await redis().set(PREV_OI_KEY, JSON.stringify(oi), "EX", 4 * 86_400);
}

// Black–Scholes helpers for implied volatility.
function cnd(x: number) {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * ax);
  return 0.5 * (1 + sign * (1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax)));
}
export function bsPrice(S: number, K: number, T: number, r: number, v: number, call: boolean) {
  const d1 = (Math.log(S / K) + (r + (v * v) / 2) * T) / (v * Math.sqrt(T));
  const d2 = d1 - v * Math.sqrt(T);
  return call ? S * cnd(d1) - K * Math.exp(-r * T) * cnd(d2) : K * Math.exp(-r * T) * cnd(-d2) - S * cnd(-d1);
}
/** Implied volatility by bisection; returns a fraction (0.12 = 12%). */
export function impliedVol(price: number, S: number, K: number, T: number, r: number, call: boolean) {
  let lo = 0.001, hi = 3;
  if (price <= 0 || T <= 0) return 0;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice(S, K, T, r, mid, call) > price) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export async function niftyOptionChain(spot: number, strikesEachSide = 10) {
  const raw = await redis().get(CHAIN_KEY);
  if (!raw) return null;
  const { expiry, contracts } = JSON.parse(raw) as { expiry: string; contracts: { s: string; k: number; t: string }[] };
  const strikes = [...new Set(contracts.map((c) => c.k))].sort((a, b) => a - b);
  const atmIdx = strikes.reduce((best, k, i) => (Math.abs(k - spot) < Math.abs(strikes[best] - spot) ? i : best), 0);
  const window = new Set(strikes.slice(Math.max(0, atmIdx - strikesEachSide), atmIdx + strikesEachSide + 1));
  const picked = contracts.filter((c) => window.has(c.k));
  const quotes = await kiteQuotes(picked.map((c) => `NFO:${c.s}`));
  const prevOi = JSON.parse((await redis().get(PREV_OI_KEY)) ?? "{}") as Record<string, number>;
  const T = Math.max(1 / 365, (new Date(`${expiry}T15:30:00+05:30`).getTime() - Date.now()) / (365 * 86_400_000));
  const r = 0.065;

  const leg = (c: { s: string; k: number; t: string } | undefined) => {
    const q = c ? quotes.get(`NFO:${c.s}`) : undefined;
    if (!c || !q) return { ltp: 0, change: 0, oi: 0, oiChange: 0, iv: 0, volume: 0 };
    const key = `NFO:${c.s}`;
    return {
      ltp: q.last_price,
      change: q.last_price - q.ohlc.close,
      oi: q.oi ?? 0,
      oiChange: (q.oi ?? 0) - (prevOi[key] ?? q.oi ?? 0),
      iv: +(impliedVol(q.last_price, spot, c.k, T, r, c.t === "CE") * 100).toFixed(1),
      volume: q.volume ?? 0,
    };
  };

  const rows = [...window].sort((a, b) => a - b).map((k) => ({
    strike: k,
    call: leg(picked.find((c) => c.k === k && c.t === "CE")),
    put: leg(picked.find((c) => c.k === k && c.t === "PE")),
  }));
  return { spot, expiry, rows };
}
