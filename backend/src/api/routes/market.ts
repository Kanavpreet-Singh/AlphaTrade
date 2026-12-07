import type { FastifyInstance } from "fastify";
import { db } from "../../db";
import { cached } from "../../lib/cache";
import { getCandles } from "../../market/data";
import { kiteReady, niftyOptionChain } from "../../market/providers/kite";
import { ApiRouter } from "../router";
import { CandlesQuery, InstrumentsQuery } from "../schemas";
import * as v from "../views";

/** Quotes, candles and the option chain (public, read-only, cached). */
export async function marketRoutes(app: FastifyInstance) {
  const r = new ApiRouter(app);
  const tag = "Market data";

  r.get({ url: "/api/indices", tag, summary: "Nifty 50, Sensex, Bank Nifty, Nifty IT, Fin Nifty, India VIX", publicCache: true }, () => cached("indices", 10, v.indicesView));
  r.get({ url: "/api/instruments", tag, summary: "Instruments with live quotes", query: InstrumentsQuery, publicCache: true }, ({ query }) =>
    cached(`instruments:${query.assetClass ?? "all"}`, 10, () => v.instrumentsView(query.assetClass)),
  );
  r.get({ url: "/api/instruments/:symbol", tag, summary: "One instrument", publicCache: true, responses: { 404: "Unknown symbol" } }, async ({ params, reply }) => {
    const row = await db.instrument.findUnique({ where: { symbol: params.symbol }, include: { quote: true } });
    if (!row?.quote) return reply.status(404).send({ error: `No instrument ${params.symbol}` });
    return v.instrumentView(row);
  });
  r.get({ url: "/api/instruments/:symbol/candles", tag, summary: "Daily or 5-minute candles", query: CandlesQuery, publicCache: true }, ({ params, query }) =>
    cached(`candles:${params.symbol}:${query.interval}`, query.interval === "5m" ? 30 : 300, async () =>
      (await getCandles(params.symbol, query.interval, query.interval === "5m" ? 400 : 260)).map((c) => ({
        time: Math.floor(c.time.getTime() / 1000),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      })),
    ),
  );
  r.get({ url: "/api/option-chain", tag, summary: "Nifty option chain with OI, OI change, IV and volume", publicCache: true, responses: { 404: "No Kite Connect feed, or contracts not synced" } }, async ({ reply }) => {
    if (!(await kiteReady())) return reply.status(404).send({ error: "The option chain needs a Kite Connect data feed." });
    const nifty = await db.quote.findUnique({ where: { symbol: "NIFTY 50" } });
    if (!nifty) return reply.status(404).send({ error: "No Nifty price yet." });
    const chain = await cached("option-chain", 15, () => niftyOptionChain(nifty.ltp));
    return chain ?? reply.status(404).send({ error: "Option contracts not synced yet. They load at 08:30 IST." });
  });
}
