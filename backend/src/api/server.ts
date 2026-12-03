import Fastify from "fastify";
import cors from "@fastify/cors";
import { z } from "zod";
import { db, getSettings } from "../db";
import { getCandles } from "../market/data";
import { isMarketOpen } from "../market/hours";
import { providerAvailable, runCycle } from "../agents/runner";
import * as v from "./views";

export async function buildServer() {
  const app = Fastify({ logger: false });
  await app.register(cors, { origin: [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/] });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    console.error(err);
    reply.status(500).send({ error: "Something went wrong on the server. Check the backend logs." });
  });

  app.get("/api/health", async () => ({ ok: true, marketOpen: isMarketOpen() }));

  // ---------- market ----------
  app.get("/api/indices", () => v.indicesView());
  app.get<{ Querystring: { assetClass?: string } }>("/api/instruments", (req) => v.instrumentsView(req.query.assetClass));
  app.get<{ Params: { symbol: string } }>("/api/instruments/:symbol", async (req, reply) => {
    const r = await db.instrument.findUnique({ where: { symbol: req.params.symbol }, include: { quote: true } });
    if (!r?.quote) return reply.status(404).send({ error: `No instrument ${req.params.symbol}` });
    return v.instrumentView(r);
  });
  app.get<{ Params: { symbol: string }; Querystring: { interval?: string } }>("/api/instruments/:symbol/candles", async (req) => {
    const interval = req.query.interval === "5m" ? "5m" : "1d";
    const rows = await getCandles(req.params.symbol, interval, interval === "5m" ? 400 : 260);
    return rows.map((c) => ({ time: Math.floor(c.time.getTime() / 1000), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume }));
  });

  // ---------- competition ----------
  app.get("/api/models", () => v.modelsView());
  app.get("/api/leaderboard", () => v.leaderboardView());
  app.get("/api/equity-curves", () => v.equityCurvesView());
  app.get<{ Querystring: { modelId?: string } }>("/api/positions", (req) => v.positionsView(req.query.modelId));
  app.get<{ Querystring: { modelId?: string; action?: string; risk?: string; symbol?: string; limit?: string } }>("/api/decisions", (req) =>
    v.decisionsView({ ...req.query, limit: req.query.limit ? Number(req.query.limit) : undefined }),
  );
  app.get<{ Querystring: { modelId?: string } }>("/api/invocations", (req) => v.invocationsView(req.query.modelId));
  app.get<{ Params: { id: string } }>("/api/invocations/:id", async (req, reply) => {
    const inv = await v.invocationByIdView(req.params.id);
    return inv ?? reply.status(404).send({ error: "No such call" });
  });

  // ---------- controls ----------
  app.get("/api/settings", () => getSettings());
  app.put("/api/settings", async (req) => {
    const body = z
      .object({
        maxPositionPct: z.number().min(1).max(100),
        maxOpen: z.number().int().min(1).max(20),
        dailyLossPct: z.number().min(0.5).max(20),
        maxLeverage: z.number().min(1).max(5),
        requireStop: z.boolean(),
      })
      .partial()
      .parse(req.body);
    return db.settings.update({ where: { id: 1 }, data: body });
  });
  app.post("/api/kill-switch", async (req) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
    return db.settings.update({ where: { id: 1 }, data: { tradingPaused: paused } });
  });
  app.put<{ Params: { id: string } }>("/api/models/:id", async (req) => {
    const body = z.object({ enabled: z.boolean(), cycleMinutes: z.number().int().min(1).max(60) }).partial().parse(req.body);
    return db.agentModel.update({ where: { id: req.params.id }, data: body });
  });
  app.put("/api/watchlist", async (req) => {
    const { symbols } = z.object({ symbols: z.array(z.string()) }).parse(req.body);
    await db.$transaction([
      db.instrument.updateMany({ data: { onWatchlist: false } }),
      db.instrument.updateMany({ where: { symbol: { in: symbols }, assetClass: { not: "index" } }, data: { onWatchlist: true } }),
    ]);
    return { symbols };
  });

  // Run one cycle now (for testing; respects the kill switch but not the schedule).
  app.post<{ Params: { id: string } }>("/api/models/:id/run", async (req, reply) => {
    const m = await db.agentModel.findUnique({ where: { id: req.params.id } });
    if (!m) return reply.status(404).send({ error: "No such model" });
    if (!providerAvailable(m.provider)) return reply.status(409).send({ error: `No API key configured for ${m.name}.` });
    if ((await getSettings()).tradingPaused) return reply.status(409).send({ error: "Trading is paused." });
    const inv = await runCycle(m.id);
    return inv;
  });

  return app;
}
