import { config } from "../config";
import { db } from "../db";
import { child } from "../lib/logger";
import { marketDataFailures } from "../lib/metrics";
import { mapPool } from "../lib/pool";
import { instrumentsDump, frontMonth, kite, kiteReady, storeNiftyOptionContracts } from "./providers/kite";
import type { FetchedCandle, MarketDataProvider, ProviderInstrument } from "./providers/types";
import { yahoo } from "./providers/yahoo";

const log = child("market-data");
const PROVIDERS: Record<string, MarketDataProvider> = { yahoo, kite };

async function activeInstruments(symbols?: string[]) {
  const rows = await db.instrument.findMany({
    where: symbols ? { symbol: { in: symbols } } : {},
    select: { symbol: true, dataSource: true, yahooSymbol: true, kiteSymbol: true, kiteToken: true },
  });
  const kiteOn = await kiteReady();
  const groups = new Map<string, ProviderInstrument[]>();
  for (const r of rows) {
    if (r.dataSource === "kite" && !kiteOn) continue;
    const list = groups.get(r.dataSource) ?? [];
    list.push(r);
    groups.set(r.dataSource, list);
  }
  return groups;
}

async function storeCandles(symbol: string, interval: "5m" | "1d", candles: FetchedCandle[]) {
  if (!candles.length) return;
  // Replace the fetched window so a still-forming bar gets updated.
  await db.$transaction([
    db.candle.deleteMany({ where: { symbol, interval, time: { gte: candles[0].time } } }),
    db.candle.createMany({ data: candles.map((c) => ({ symbol, interval, ...c })), skipDuplicates: true }),
  ]);
}

/** Latest quotes and 5-minute bars for every instrument (or the given ones). */
export async function refreshIntraday(symbols?: string[]) {
  const failures: string[] = [];
  let count = 0;
  for (const [source, insts] of await activeInstruments(symbols)) {
    const provider = PROVIDERS[source];
    const { results, failures: f } = await provider.intraday(insts);
    if (f.length) marketDataFailures.inc({ provider: source }, f.length);
    failures.push(...f);
    for (const [symbol, r] of results) {
      await storeCandles(symbol, "5m", r.candles);
      if (r.quote) {
        const quote = { ...r.quote, prevClose: (await officialPrevClose(symbol, r.quote.updatedAt)) ?? r.quote.prevClose };
        await db.quote.upsert({ where: { symbol }, update: quote, create: { symbol, ...quote } });
        count++;
      }
    }
  }
  if (failures.length) log.warn({ failures: failures.slice(0, 5), total: failures.length }, "intraday refresh had failures");
  return { count, failures };
}

/**
 * The exchange's official previous close comes from the daily bar. It can differ
 * from the last 5-minute bar: NSE closes are averaged over the final 30 minutes.
 */
async function officialPrevClose(symbol: string, asOf: Date) {
  const sessionDay = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(asOf)}T00:00:00+05:30`);
  const bar = await db.candle.findFirst({
    where: { symbol, interval: "1d", time: { lt: sessionDay } },
    orderBy: { time: "desc" },
    select: { close: true },
  });
  return bar?.close ?? null;
}

/** True if daily bars are missing or older than five days (fresh install, long downtime). */
export async function dailyBarsStale() {
  const latest = await db.candle.findFirst({ where: { interval: "1d", symbol: "NIFTY 50" }, orderBy: { time: "desc" }, select: { time: true } });
  return !latest || Date.now() - latest.time.getTime() > 5 * 86_400_000;
}

/** About a year of daily bars for every instrument. */
export async function refreshDaily(symbols?: string[]) {
  const failures: string[] = [];
  for (const [source, insts] of await activeInstruments(symbols)) {
    const provider = PROVIDERS[source];
    failures.push(
      ...(await mapPool(insts, source === "kite" ? 3 : 6, async (i) => storeCandles(i.symbol, "1d", await provider.daily(i)), (i) => i.symbol)),
    );
  }
  if (failures.length) log.warn({ failures: failures.slice(0, 5) }, "daily refresh had failures");
  return failures;
}

// Underlyings that get a front-month future when Kite is configured.
const INDEX_FUTURES = [
  { name: "NIFTY", label: "Nifty 50 futures", margin: 0.12 },
  { name: "BANKNIFTY", label: "Bank Nifty futures", margin: 0.12 },
  { name: "FINNIFTY", label: "Fin Nifty futures", margin: 0.12 },
];
const STOCK_FUTURES = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN"];
const MCX_FUTURES = [
  { name: "GOLD", label: "Gold (₹/10 g)" },
  { name: "SILVER", label: "Silver (₹/kg)" },
  { name: "CRUDEOIL", label: "Crude oil (₹/bbl)" },
  { name: "NATURALGAS", label: "Natural gas (₹/mmBtu)" },
  { name: "COPPER", label: "Copper (₹/kg)" },
];
const MONTH = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/**
 * Daily (08:30 IST) contract sync from Kite's instrument dumps: front-month
 * futures for indices, big stocks and MCX, plus the Nifty option chain contracts.
 * Symbols carry the month ("NIFTY DEC FUT") so a roll creates a new instrument
 * and history never mixes two contracts.
 */
export async function syncKiteContracts() {
  if (!(await kiteReady())) return { synced: 0, skipped: "Kite not configured" };
  const [nfo, mcx] = await Promise.all([instrumentsDump("NFO"), instrumentsDump("MCX")]);
  const upserts: { symbol: string; name: string; assetClass: string; exchange: string; lotSize: number; marginRate: number; kiteSymbol: string; kiteToken: number; expiry: Date; sector?: string }[] = [];

  const add = (row: (typeof nfo)[number], name: string, assetClass: string, exchange: string, marginRate: number) => {
    const exp = new Date(`${row.expiry}T15:30:00+05:30`);
    upserts.push({
      symbol: `${row.name} ${MONTH[Number(row.expiry.slice(5, 7)) - 1]} FUT`,
      name,
      assetClass,
      exchange,
      lotSize: row.lot_size,
      marginRate,
      kiteSymbol: `${row.exchange}:${row.tradingsymbol}`,
      kiteToken: row.instrument_token,
      expiry: exp,
    });
  };

  const idx = frontMonth(nfo, INDEX_FUTURES.map((f) => f.name));
  for (const f of INDEX_FUTURES) if (idx.get(f.name)) add(idx.get(f.name)!, f.label, "fno", "NSE", f.margin);
  const stk = frontMonth(nfo, STOCK_FUTURES);
  for (const n of STOCK_FUTURES) if (stk.get(n)) add(stk.get(n)!, `${n} futures`, "fno", "NSE", 0.2);
  const com = frontMonth(mcx, MCX_FUTURES.map((f) => f.name));
  for (const f of MCX_FUTURES) if (com.get(f.name)) add(com.get(f.name)!, f.label, "commodity", "MCX", 0.1);

  for (const u of upserts) {
    await db.instrument.upsert({
      where: { symbol: u.symbol },
      update: { lotSize: u.lotSize, kiteSymbol: u.kiteSymbol, kiteToken: u.kiteToken, expiry: u.expiry, marginRate: u.marginRate },
      create: { ...u, dataSource: "kite" },
    });
  }
  await storeNiftyOptionContracts(nfo);
  log.info({ contracts: upserts.length }, "kite contracts synced");
  return { synced: upserts.length };
}

export async function getCandles(symbol: string, interval: "5m" | "1d", limit = 300) {
  const rows = await db.candle.findMany({ where: { symbol, interval }, orderBy: { time: "desc" }, take: limit });
  return rows.reverse();
}

export async function usdInr() {
  const q = await db.quote.findUnique({ where: { symbol: "USDINR" } });
  return q?.ltp ?? config.usdInrFallback;
}

/** A quote is stale if it is older than STALE_QUOTE_MINUTES (Yahoo is ~15 min delayed). */
export function isStale(updatedAt: Date, now = new Date()) {
  return now.getTime() - updatedAt.getTime() > config.staleQuoteMinutes * 60_000;
}
