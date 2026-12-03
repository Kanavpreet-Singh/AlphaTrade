import type { AssetClass, Candle, IndexQuote, Instrument, OptionRow } from "../types";
import { gaussian, hashString, mulberry32, roundTick, tradingDays } from "./rand";

type Seed = {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  exchange: Instrument["exchange"];
  base: number;
  sector?: string;
  lotSize?: number;
  expiry?: string;
  vol?: number; // daily volatility, fraction
};

const MONTHLY_EXPIRY = "2026-12-29";

const EQUITY: Seed[] = [
  ["RELIANCE", "Reliance Industries", "Energy", 1548],
  ["TCS", "Tata Consultancy Services", "IT", 3412],
  ["HDFCBANK", "HDFC Bank", "Banking", 1012],
  ["INFY", "Infosys", "IT", 1626],
  ["ICICIBANK", "ICICI Bank", "Banking", 1388],
  ["SBIN", "State Bank of India", "Banking", 968],
  ["BHARTIARTL", "Bharti Airtel", "Telecom", 2104],
  ["ITC", "ITC", "FMCG", 412],
  ["LT", "Larsen & Toubro", "Infrastructure", 4018],
  ["KOTAKBANK", "Kotak Mahindra Bank", "Banking", 2156],
  ["AXISBANK", "Axis Bank", "Banking", 1244],
  ["HINDUNILVR", "Hindustan Unilever", "FMCG", 2398],
  ["BAJFINANCE", "Bajaj Finance", "Financials", 1032],
  ["MARUTI", "Maruti Suzuki", "Auto", 16240],
  ["SUNPHARMA", "Sun Pharmaceutical", "Pharma", 1782],
  ["TATASTEEL", "Tata Steel", "Metals", 172],
  ["TITAN", "Titan Company", "Consumer", 3824],
  ["ASIANPAINT", "Asian Paints", "Consumer", 2846],
  ["WIPRO", "Wipro", "IT", 258],
  ["ADANIENT", "Adani Enterprises", "Conglomerate", 2412],
  ["NTPC", "NTPC", "Power", 336],
  ["ZOMATO", "Eternal", "Consumer Tech", 312],
].map(([symbol, name, sector, base]) => ({
  symbol: symbol as string,
  name: name as string,
  sector: sector as string,
  base: base as number,
  assetClass: "equity" as const,
  exchange: "NSE" as const,
}));

const FNO: Seed[] = [
  { symbol: "NIFTY DEC FUT", name: "Nifty 50 futures", base: 26140, lotSize: 75 },
  { symbol: "BANKNIFTY DEC FUT", name: "Bank Nifty futures", base: 59210, lotSize: 35 },
  { symbol: "FINNIFTY DEC FUT", name: "Fin Nifty futures", base: 27480, lotSize: 65 },
  { symbol: "RELIANCE DEC FUT", name: "Reliance futures", base: 1554, lotSize: 500 },
  { symbol: "TCS DEC FUT", name: "TCS futures", base: 3424, lotSize: 175 },
  { symbol: "HDFCBANK DEC FUT", name: "HDFC Bank futures", base: 1016, lotSize: 550 },
  { symbol: "SBIN DEC FUT", name: "SBI futures", base: 972, lotSize: 750 },
  { symbol: "INFY DEC FUT", name: "Infosys futures", base: 1632, lotSize: 400 },
].map((s) => ({
  ...s,
  assetClass: "fno" as const,
  exchange: "NSE" as const,
  expiry: MONTHLY_EXPIRY,
}));

const COMMODITY: Seed[] = [
  { symbol: "GOLD", name: "Gold (₹/10 g)", base: 128400, lotSize: 1, expiry: "2027-02-05" },
  { symbol: "SILVER", name: "Silver (₹/kg)", base: 162800, lotSize: 1, expiry: "2027-03-05" },
  { symbol: "CRUDEOIL", name: "Crude oil (₹/bbl)", base: 5240, lotSize: 100, expiry: "2026-12-18", vol: 0.022 },
  { symbol: "NATURALGAS", name: "Natural gas (₹/mmBtu)", base: 386, lotSize: 1250, expiry: "2026-12-24", vol: 0.03 },
  { symbol: "COPPER", name: "Copper (₹/kg)", base: 1012, lotSize: 2500, expiry: "2026-12-31" },
  { symbol: "ZINC", name: "Zinc (₹/kg)", base: 284, lotSize: 5000, expiry: "2026-12-31" },
].map((s) => ({ ...s, assetClass: "commodity" as const, exchange: "MCX" as const }));

const ETF: Seed[] = [
  { symbol: "NIFTYBEES", name: "Nifty 50 ETF", base: 291 },
  { symbol: "BANKBEES", name: "Bank Nifty ETF", base: 598 },
  { symbol: "GOLDBEES", name: "Gold ETF", base: 104 },
  { symbol: "ITBEES", name: "Nifty IT ETF", base: 43 },
  { symbol: "JUNIORBEES", name: "Nifty Next 50 ETF", base: 778 },
  { symbol: "LIQUIDBEES", name: "Liquid ETF", base: 1000, vol: 0.0002 },
].map((s) => ({ ...s, assetClass: "etf" as const, exchange: "NSE" as const }));

const CURRENCY: Seed[] = [
  { symbol: "USDINR", name: "US dollar / rupee", base: 88.42, vol: 0.002 },
  { symbol: "EURINR", name: "Euro / rupee", base: 102.18, vol: 0.004 },
  { symbol: "GBPINR", name: "Pound / rupee", base: 116.74, vol: 0.004 },
  { symbol: "JPYINR", name: "Yen (100) / rupee", base: 57.36, vol: 0.005 },
].map((s) => ({
  ...s,
  assetClass: "currency" as const,
  exchange: "NSE-CDS" as const,
  lotSize: 1000,
  expiry: "2026-12-29",
}));

const SEEDS: Seed[] = [...EQUITY, ...FNO, ...COMMODITY, ...ETF, ...CURRENCY];

const CANDLE_DAYS = 160;

function tickFor(base: number) {
  return base < 200 ? 0.01 : 0.05;
}

const candleCache = new Map<string, Candle[]>();

/** Daily candles ending at the mock close. Deterministic per symbol. */
export function dailyCandles(symbol: string): Candle[] {
  const hit = candleCache.get(symbol);
  if (hit) return hit;
  const seed = SEEDS.find((s) => s.symbol === symbol);
  if (!seed) return [];
  const rand = mulberry32(hashString(symbol));
  const vol = seed.vol ?? 0.014;
  const drift = (rand() - 0.45) * 0.002;
  const days = tradingDays(CANDLE_DAYS);
  // Walk backwards from the base price so the last close lands near `base`.
  const closes: number[] = new Array(days.length);
  closes[days.length - 1] = seed.base;
  for (let i = days.length - 2; i >= 0; i--) {
    closes[i] = closes[i + 1] / (1 + drift + gaussian(rand) * vol);
  }
  const tick = tickFor(seed.base);
  const candles = days.map((t, i) => {
    const close = closes[i];
    const open = i === 0 ? close * (1 + gaussian(rand) * vol * 0.4) : closes[i - 1] * (1 + gaussian(rand) * vol * 0.25);
    const hi = Math.max(open, close) * (1 + Math.abs(gaussian(rand)) * vol * 0.5);
    const lo = Math.min(open, close) * (1 - Math.abs(gaussian(rand)) * vol * 0.5);
    const baseVol = seed.assetClass === "equity" ? 4e6 : seed.assetClass === "fno" ? 1.2e5 : 2e5;
    return {
      time: t,
      open: roundTick(open, tick),
      high: roundTick(hi, tick),
      low: roundTick(lo, tick),
      close: roundTick(close, tick),
      volume: Math.round(baseVol * (0.5 + rand() * 1.2) * (1 + Math.abs(close - open) / close / vol)),
    };
  });
  candleCache.set(symbol, candles);
  return candles;
}

function toInstrument(seed: Seed): Instrument {
  const c = dailyCandles(seed.symbol);
  const last = c[c.length - 1];
  const prev = c[c.length - 2];
  const rand = mulberry32(hashString(seed.symbol + ":oi"));
  return {
    symbol: seed.symbol,
    name: seed.name,
    assetClass: seed.assetClass,
    exchange: seed.exchange,
    sector: seed.sector,
    lotSize: seed.lotSize,
    expiry: seed.expiry,
    ltp: last.close,
    prevClose: prev.close,
    open: last.open,
    high: last.high,
    low: last.low,
    volume: last.volume,
    oi:
      seed.assetClass === "equity" || seed.assetClass === "etf"
        ? undefined
        : Math.round((2e5 + rand() * 4e6) / 25) * 25,
  };
}

export function listInstruments(assetClass?: AssetClass): Instrument[] {
  return SEEDS.filter((s) => !assetClass || s.assetClass === assetClass).map(toInstrument);
}

export function getInstrument(symbol: string): Instrument | undefined {
  const seed = SEEDS.find((s) => s.symbol === symbol);
  return seed ? toInstrument(seed) : undefined;
}

export function listIndices(): IndexQuote[] {
  const idx: [string, string, number][] = [
    ["NIFTY 50", "Nifty 50", 26112.4],
    ["SENSEX", "BSE Sensex", 85486.2],
    ["BANKNIFTY", "Nifty Bank", 59144.9],
    ["NIFTY IT", "Nifty IT", 37215.6],
    ["FINNIFTY", "Nifty Financial Services", 27431.3],
    ["INDIA VIX", "India VIX", 11.84],
  ];
  return idx.map(([symbol, name, value]) => {
    const r = mulberry32(hashString(symbol));
    const move = (r() - 0.42) * (symbol === "INDIA VIX" ? 0.06 : 0.012);
    return { symbol, name, value, prevClose: value / (1 + move) };
  });
}

/** Simple Black–Scholes chain around the Nifty spot. */
export function niftyOptionChain(): { spot: number; expiry: string; rows: OptionRow[] } {
  const spot = listIndices()[0].value;
  const expiry = "2026-12-09";
  const T = 6 / 365;
  const r = 0.065;
  const step = 50;
  const atm = Math.round(spot / step) * step;
  const rand = mulberry32(hashString("NIFTY-CHAIN"));
  const rows: OptionRow[] = [];
  for (let k = atm - 10 * step; k <= atm + 10 * step; k += step) {
    const skew = 0.118 + Math.abs(k - spot) / spot * 0.6 + (k < spot ? 0.01 : 0);
    const call = bs(spot, k, T, r, skew, "c");
    const put = bs(spot, k, T, r, skew, "p");
    const dist = Math.abs(k - atm) / step;
    const oiBase = 6e6 / (1 + dist * 0.35);
    const leg = (p: number, oiBias: number) => ({
      ltp: Math.max(0.05, roundTick(p, 0.05)),
      change: roundTick((rand() - 0.5) * p * 0.4, 0.05),
      oi: Math.round((oiBase * oiBias * (0.6 + rand() * 0.8)) / 75) * 75,
      oiChange: Math.round(((rand() - 0.4) * oiBase * 0.3) / 75) * 75,
      iv: Math.round(skew * 1000) / 10,
      volume: Math.round((oiBase * (2 + rand() * 6)) / 75) * 75,
    });
    rows.push({
      strike: k,
      call: leg(call, k >= spot ? 1.3 : 0.7),
      put: leg(put, k <= spot ? 1.3 : 0.7),
    });
  }
  return { spot, expiry, rows };
}

function bs(S: number, K: number, T: number, r: number, v: number, type: "c" | "p") {
  const d1 = (Math.log(S / K) + (r + (v * v) / 2) * T) / (v * Math.sqrt(T));
  const d2 = d1 - v * Math.sqrt(T);
  if (type === "c") return S * cnd(d1) - K * Math.exp(-r * T) * cnd(d2);
  return K * Math.exp(-r * T) * cnd(-d2) - S * cnd(-d1);
}

function cnd(x: number) {
  const a1 = 0.254829592, a2 = -0.284496736, a3 = 1.421413741, a4 = -1.453152027, a5 = 1.061405429, p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * ax);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}
