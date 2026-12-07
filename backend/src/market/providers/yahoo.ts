import { CircuitBreaker } from "../../lib/circuit-breaker";
import { reportCircuitState } from "../../lib/metrics";
import { mapPool } from "../../lib/pool";
import type { FetchedCandle, FetchedQuote, IntradayResult, MarketDataProvider } from "./types";

// Yahoo Finance public chart endpoint (no key, about 15 minutes delayed for NSE).
// One request per symbol returns both the 5-minute bars and the quote metadata.
// Yahoo's quote endpoint needs a cookie handshake that is unreliable, so it is not used.

export type YahooMeta = {
  regularMarketPrice?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  regularMarketTime?: number;
};

type Chart = {
  chart: {
    result?: {
      meta: YahooMeta;
      timestamp?: number[];
      indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] };
    }[];
    error?: { description: string } | null;
  };
};

const CONCURRENCY = 6; // Yahoo throttles bursts; 6 parallel requests is comfortably under that.
const istDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

class YahooHttpError extends Error {
  constructor(readonly status: number, symbol: string) {
    super(`Yahoo ${status} for ${symbol}`);
  }
}

// A Yahoo outage would otherwise cost a 15 s timeout per symbol per refresh.
// Only outage-like errors open the circuit; a symbol with no data does not.
const breaker = new CircuitBreaker("market:yahoo", {
  failureThreshold: 10,
  resetTimeoutMs: 60_000,
  isFailure: (e) => !(e instanceof YahooHttpError) || e.status === 429 || e.status >= 500,
  onStateChange: reportCircuitState,
});

function chart(symbol: string, interval: "5m" | "1d", range: string) {
  return breaker.exec(() => fetchChart(symbol, interval, range));
}

async function fetchChart(symbol: string, interval: "5m" | "1d", range: string) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; AlphaTrade/1.0)" }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new YahooHttpError(res.status, symbol);
  const body = (await res.json()) as Chart;
  const r = body.chart.result?.[0];
  if (!r) throw new Error(body.chart.error?.description ?? `No data for ${symbol}`);
  const q = r.indicators.quote[0] ?? { open: [], high: [], low: [], close: [], volume: [] };
  const candles: FetchedCandle[] = (r.timestamp ?? [])
    .map((t, i) => ({ time: new Date(t * 1000), open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] ?? 0 }))
    .filter((c): c is FetchedCandle => c.open != null && c.high != null && c.low != null && c.close != null);
  return { meta: r.meta, candles };
}

/**
 * Build a quote from 5-minute bars. Yahoo's chartPreviousClose is the close
 * before the requested range, not yesterday's, so both the previous close and
 * today's open are taken from the bars themselves.
 */
export function quoteFromIntraday(meta: YahooMeta, candles: FetchedCandle[]): FetchedQuote | null {
  const last = candles.at(-1);
  const ltp = meta.regularMarketPrice ?? last?.close;
  if (ltp == null || !last) return null;
  const today = istDay(last.time);
  const todays = candles.filter((c) => istDay(c.time) === today);
  const before = candles.filter((c) => istDay(c.time) < today).at(-1);
  return {
    ltp,
    prevClose: before?.close ?? todays[0]?.open ?? ltp,
    open: todays[0]?.open ?? ltp,
    high: meta.regularMarketDayHigh ?? Math.max(...todays.map((c) => c.high)),
    low: meta.regularMarketDayLow ?? Math.min(...todays.map((c) => c.low)),
    volume: meta.regularMarketVolume ?? todays.reduce((a, c) => a + c.volume, 0),
    updatedAt: meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000) : last.time,
  };
}

export const yahoo: MarketDataProvider = {
  name: "yahoo",
  async intraday(instruments) {
    const results = new Map<string, IntradayResult>();
    const failures = await mapPool(
      instruments.filter((i) => i.yahooSymbol),
      CONCURRENCY,
      async (inst) => {
        const { meta, candles } = await chart(inst.yahooSymbol!, "5m", "5d");
        results.set(inst.symbol, { quote: quoteFromIntraday(meta, candles), candles });
      },
      (inst) => inst.symbol,
    );
    return { results, failures };
  },
  async daily(inst) {
    if (!inst.yahooSymbol) return [];
    return (await chart(inst.yahooSymbol, "1d", "1y")).candles;
  },
};
