import { db } from "../db";
import { UNIVERSE } from "./universe";

// Market data from Yahoo Finance's public chart endpoint (about 15 minutes
// delayed for NSE). The chart metadata carries the latest price, previous close
// and day range, so one call per symbol gives both the quote and the candles.
// Swap this file for a broker feed (e.g. Kite Connect) for real-time data.

const bySymbol = new Map(UNIVERSE.map((u) => [u.symbol, u]));

type ChartResponse = {
  chart: {
    result?: {
      meta: {
        regularMarketPrice?: number;
        chartPreviousClose?: number;
        previousClose?: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        regularMarketVolume?: number;
        regularMarketTime?: number;
      };
      timestamp?: number[];
      indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] };
    }[];
    error?: { description: string } | null;
  };
};

async function fetchChart(yahooSymbol: string, interval: "5m" | "1d", range: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; AlphaTrade/1.0)" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Yahoo ${res.status} for ${yahooSymbol}`);
  const body = (await res.json()) as ChartResponse;
  const r = body.chart.result?.[0];
  if (!r) throw new Error(body.chart.error?.description ?? `No data for ${yahooSymbol}`);
  return r;
}

async function store(symbol: string, interval: "5m" | "1d", range: string) {
  const u = bySymbol.get(symbol);
  if (!u) throw new Error(`Unknown symbol ${symbol}`);
  const r = await fetchChart(u.yahooSymbol, interval, range);
  const q = r.indicators.quote[0] ?? { open: [], high: [], low: [], close: [], volume: [] };
  const rows = (r.timestamp ?? [])
    .map((t, i) => ({
      symbol,
      interval,
      time: new Date(t * 1000),
      open: q.open[i],
      high: q.high[i],
      low: q.low[i],
      close: q.close[i],
      volume: q.volume[i] ?? 0,
    }))
    .filter((c): c is typeof c & { open: number; high: number; low: number; close: number } =>
      c.open != null && c.high != null && c.low != null && c.close != null,
    );

  if (rows.length) {
    await db.$transaction([
      db.candle.deleteMany({ where: { symbol, interval, time: { gte: rows[0].time } } }),
      db.candle.createMany({ data: rows, skipDuplicates: true }),
    ]);
  }

  // Quote from chart metadata.
  const m = r.meta;
  const ltp = m.regularMarketPrice ?? rows.at(-1)?.close;
  if (ltp != null) {
    const today = interval === "1d" ? rows.at(-1) : undefined;
    const data = {
      ltp,
      prevClose: m.chartPreviousClose ?? m.previousClose ?? ltp,
      open: today?.open ?? rows.find((c) => c.time >= startOfIstDay())?.open ?? ltp,
      high: m.regularMarketDayHigh ?? ltp,
      low: m.regularMarketDayLow ?? ltp,
      volume: m.regularMarketVolume ?? 0,
      updatedAt: m.regularMarketTime ? new Date(m.regularMarketTime * 1000) : new Date(),
    };
    // chartPreviousClose is the close before the requested range, not yesterday's.
    // Take yesterday's close from the candles instead.
    if (interval === "1d" && rows.length >= 2) data.prevClose = rows.at(-2)!.close;
    if (interval === "5m") {
      const dayStart = startOfIstDay();
      const lastLatest = rows.at(-1)?.time;
      // If today has no bars yet (holiday/pre-open), "today" is the latest session.
      const cutoff = lastLatest && lastLatest < dayStart ? startOfIstDayOf(lastLatest) : dayStart;
      const before = rows.filter((c) => c.time < cutoff).at(-1);
      if (before) data.prevClose = before.close;
      const firstToday = rows.find((c) => c.time >= cutoff);
      if (firstToday) data.open = firstToday.open;
    }
    await db.quote.upsert({ where: { symbol }, update: data, create: { symbol, ...data } });
  }
  return rows.length;
}

function startOfIstDayOf(d: Date) {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
  return new Date(`${ymd}T00:00:00+05:30`);
}
const startOfIstDay = () => startOfIstDayOf(new Date());

async function pool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<unknown>) {
  const queue = [...items];
  const failures: string[] = [];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (queue.length) {
        const item = queue.shift()!;
        try {
          await fn(item);
        } catch (e) {
          failures.push(`${String(item)}: ${(e as Error).message}`);
        }
      }
    }),
  );
  return failures;
}

/** Intraday refresh: 5-minute candles for today plus the live quote. */
export function refreshIntraday(symbols: string[]) {
  return pool(symbols, 4, (s) => store(s, "5m", "5d"));
}

/** Daily candles for the last year (also refreshes the quote's previous close). */
export function refreshDaily(symbols: string[]) {
  return pool(symbols, 4, (s) => store(s, "1d", "1y"));
}

export async function getCandles(symbol: string, interval: "5m" | "1d", limit = 300) {
  const rows = await db.candle.findMany({ where: { symbol, interval }, orderBy: { time: "desc" }, take: limit });
  return rows.reverse();
}

export async function usdInr(fallback: number) {
  const q = await db.quote.findUnique({ where: { symbol: "USDINR" } });
  return q?.ltp ?? fallback;
}
