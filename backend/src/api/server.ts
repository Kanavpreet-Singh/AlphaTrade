import { timingSafeEqual } from "node:crypto";
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import compress from "@fastify/compress";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { config } from "../config";
import { db, getSettings } from "../db";
import { cached, invalidate } from "../lib/cache";
import { onEvent, publish } from "../lib/events";
import { logger } from "../lib/logger";
import { httpDuration, registry } from "../lib/metrics";
import { redis } from "../lib/redis";
import { getCandles, refreshIntraday, syncKiteContracts } from "../market/data";
import { isMarketOpen, loadHolidays } from "../market/hours";
import { kiteReady, niftyOptionChain, setKiteAccessToken } from "../market/providers/kite";
import { providerAvailable } from "../agents/runner";
import { QUEUE, queue } from "../jobs/queues";
import { backtests, BacktestValidationError } from "../backtest/service";
import { describeStrategies, UnknownStrategyError } from "../backtest/strategies";
import { enqueueBacktest } from "../jobs/handlers";
import { OptionStrategyAnalyzer, STRATEGY_PRESETS, bsGreeks, buildPreset, impliedVol } from "../options/analytics";
import { CompiledQuery, EXAMPLE_SCREENS, FIELDS, FUNCTIONS, QueryError } from "../screener";
import * as v from "./views";

// Stateless HTTP API. Run as many replicas as needed behind a load balancer:
// no in-process state is shared between requests except caches that live in Redis.

const PUBLIC_CACHE = "public, max-age=5, stale-while-revalidate=30";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Admin routes need `Authorization: Bearer <ADMIN_TOKEN>`. */
async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!config.adminToken) {
    if (config.env === "production") return reply.status(503).send({ error: "Admin API is disabled: set ADMIN_TOKEN." });
    return; // development without a token: open, with a warning at boot
  }
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!safeEqual(token, config.adminToken)) return reply.status(401).send({ error: "Missing or invalid admin token." });
}

export async function buildServer() {
  // Per-request access logs are off (metrics cover traffic); errors are still logged.
  const app = Fastify({
    loggerInstance: logger.child({ component: "http" }),
    trustProxy: true,
    logController: new LogController({ disableRequestLogging: true }),
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(compress, { threshold: 1024 });
  await app.register(cors, { origin: config.corsOrigins, methods: ["GET", "POST", "PUT", "DELETE"] });
  await app.register(rateLimit, {
    max: config.rateLimitPerMinute,
    timeWindow: "1 minute",
    redis: redis(), // shared counters across API replicas
    nameSpace: "alphatrade:ratelimit:",
    allowList: (req) => req.url === "/api/health" || req.url === "/metrics",
  });

  app.addHook("onResponse", async (req, reply) => {
    httpDuration.observe({ method: req.method, route: req.routeOptions.url ?? "unknown", status: String(reply.statusCode) }, reply.elapsedTime / 1000);
  });

  app.setErrorHandler((error, req, reply) => {
    const err = error as Error & { statusCode?: number };
    if (err instanceof QueryError) return reply.status(400).send({ error: err.message, position: err.pos });
    if (err instanceof BacktestValidationError || err instanceof UnknownStrategyError || /^Unknown preset/.test(err.message)) return reply.status(400).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    const status = err.statusCode;
    if (status && status < 500) return reply.status(status).send({ error: err.message });
    req.log.error({ err }, "request failed");
    return reply.status(500).send({ error: "Something went wrong on the server. Check the backend logs." });
  });

  // ---------------------------------------------------------------- probes
  app.get("/api/health", async () => ({ ok: true })); // liveness: the process is up
  app.get("/api/ready", async (_req, reply) => {
    // readiness: dependencies reachable
    try {
      await Promise.all([db.$queryRaw`SELECT 1`, redis().ping()]);
      return { ok: true, marketOpen: isMarketOpen(), kite: await kiteReady() };
    } catch (e) {
      return reply.status(503).send({ ok: false, error: (e as Error).message });
    }
  });
  app.get("/metrics", async (_req, reply) => reply.type(registry.contentType).send(await registry.metrics()));

  // ---------------------------------------------------------------- market (public, read-only)
  const pub = { onSend: async (_r: FastifyRequest, reply: FastifyReply, payload: unknown) => (reply.header("Cache-Control", PUBLIC_CACHE), payload) };

  app.get("/api/indices", pub, () => cached("indices", 10, v.indicesView));
  app.get<{ Querystring: { assetClass?: string } }>("/api/instruments", pub, (req) =>
    cached(`instruments:${req.query.assetClass ?? "all"}`, 10, () => v.instrumentsView(req.query.assetClass)),
  );
  app.get<{ Params: { symbol: string } }>("/api/instruments/:symbol", pub, async (req, reply) => {
    const r = await db.instrument.findUnique({ where: { symbol: req.params.symbol }, include: { quote: true } });
    if (!r?.quote) return reply.status(404).send({ error: `No instrument ${req.params.symbol}` });
    return v.instrumentView(r);
  });
  app.get<{ Params: { symbol: string }; Querystring: { interval?: string } }>("/api/instruments/:symbol/candles", pub, async (req) => {
    const interval = req.query.interval === "5m" ? "5m" : "1d";
    return cached(`candles:${req.params.symbol}:${interval}`, interval === "5m" ? 30 : 300, async () =>
      (await getCandles(req.params.symbol, interval, interval === "5m" ? 400 : 260)).map((c) => ({
        time: Math.floor(c.time.getTime() / 1000), open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume,
      })),
    );
  });
  app.get("/api/option-chain", pub, async (_req, reply) => {
    if (!(await kiteReady())) return reply.status(404).send({ error: "The option chain needs a Kite Connect data feed." });
    const nifty = await db.quote.findUnique({ where: { symbol: "NIFTY 50" } });
    if (!nifty) return reply.status(404).send({ error: "No Nifty price yet." });
    const chain = await cached("option-chain", 15, () => niftyOptionChain(nifty.ltp));
    return chain ?? reply.status(404).send({ error: "Option contracts not synced yet. They load at 08:30 IST." });
  });

  // ---------------------------------------------------------------- competition (public, read-only)
  app.get("/api/models", pub, () => v.modelsView());
  app.get("/api/leaderboard", pub, () => cached("leaderboard", 15, v.leaderboardView));
  app.get("/api/equity-curves", pub, () => cached("equity-curves", 30, () => v.equityCurvesView()));
  app.get<{ Params: { id: string } }>("/api/models/:id/analytics", pub, async (req, reply) => {
    const r = await cached(`analytics:${req.params.id}`, 60, () => v.analyticsView(req.params.id));
    return r ?? reply.status(404).send({ error: `No model ${req.params.id}` });
  });
  app.get<{ Querystring: { modelId?: string } }>("/api/positions", pub, (req) => v.positionsView(req.query.modelId));

  const page = z.object({ limit: z.coerce.number().int().min(1).max(500).optional(), before: z.coerce.number().int().optional() });
  app.get<{ Querystring: Record<string, string> }>("/api/decisions", pub, (req) => {
    const q = page.extend({ modelId: z.string().optional(), action: z.string().optional(), risk: z.string().optional(), symbol: z.string().optional() }).parse(req.query);
    return v.decisionsView(q);
  });
  app.get<{ Querystring: Record<string, string> }>("/api/invocations", pub, (req) => {
    const q = page.extend({ modelId: z.string().optional() }).parse(req.query);
    return v.invocationsView(q);
  });
  app.get<{ Params: { id: string } }>("/api/invocations/:id", pub, async (req, reply) => (await v.invocationByIdView(req.params.id)) ?? reply.status(404).send({ error: "No such call" }));
  app.get("/api/settings", () => getSettings());

  // ---------------------------------------------------------------- options analytics (public, compute only)
  const OptionLegBody = z.object({
    type: z.enum(["CE", "PE", "FUT"]),
    side: z.enum(["buy", "sell"]),
    strike: z.number().positive(),
    qty: z.number().positive().max(1e6),
    premium: z.number().min(0),
    vol: z.number().min(0.001).max(5),
    expiryDays: z.number().min(0).max(3650),
  });
  app.post("/api/options/analyze", async (req) => {
    const body = z
      .object({ legs: z.array(OptionLegBody).min(1).max(12), spot: z.number().positive(), r: z.number().min(-0.1).max(0.5).default(0.065), daysForward: z.number().min(0).default(0) })
      .parse(req.body);
    return new OptionStrategyAnalyzer(body.legs, { spot: body.spot, r: body.r }).report(body.daysForward);
  });
  app.get<{ Querystring: Record<string, string> }>("/api/options/presets/:id", async (req) => {
    const q = z
      .object({
        spot: z.coerce.number().positive(),
        strikeStep: z.coerce.number().positive().default(50),
        vol: z.coerce.number().min(0.01).max(5).default(0.14),
        r: z.coerce.number().default(0.065),
        expiryDays: z.coerce.number().min(1).max(365).default(14),
        lotSize: z.coerce.number().int().positive().default(75),
        lots: z.coerce.number().int().min(1).max(100).default(1),
      })
      .parse(req.query);
    return buildPreset((req.params as { id: string }).id, q);
  });
  app.get("/api/options/presets", pub, () => Object.entries(STRATEGY_PRESETS).map(([id, p]) => ({ id, name: p.name, view: p.view })));
  app.post("/api/options/implied-vol", async (req) => {
    const b = z.object({ type: z.enum(["CE", "PE"]), price: z.number().positive(), spot: z.number().positive(), strike: z.number().positive(), expiryDays: z.number().positive(), r: z.number().default(0.065) }).parse(req.body);
    const o = { type: b.type, spot: b.spot, strike: b.strike, t: b.expiryDays / 365, r: b.r };
    const vol = impliedVol(b.price, o);
    return { impliedVol: vol, greeks: vol == null ? null : bsGreeks({ ...o, vol }) };
  });

  // ---------------------------------------------------------------- screener (public)
  app.get("/api/screener/fields", pub, () => ({ fields: FIELDS, functions: FUNCTIONS, examples: EXAMPLE_SCREENS }));
  app.post("/api/screener", async (req) => {
    const { query, limit } = z.object({ query: z.string().max(1_000), limit: z.number().int().min(1).max(500).default(100) }).parse(req.body);
    const compiled = CompiledQuery.compile(query); // QueryError -> 400 with the column
    const universe = await cached("screener:universe", 60, v.screenerUniverse);
    const t0 = performance.now();
    const matches = compiled.run(universe);
    return {
      query,
      columns: compiled.columns.map((c) => c.label),
      scanned: universe.length,
      matched: matches.length,
      tookMs: +(performance.now() - t0).toFixed(2),
      results: matches.slice(0, limit).map((m) => {
        const r = universe.find((u) => u.symbol === m.symbol)!;
        return { ...m, ltp: r.ltp, changePct: r.prevClose ? (r.ltp / r.prevClose - 1) * 100 : 0, sector: r.sector ?? undefined };
      }),
    };
  });

  // ---------------------------------------------------------------- backtests (public reads)
  app.get("/api/strategies", pub, () => describeStrategies());
  app.get<{ Querystring: { limit?: string } }>("/api/backtests", (req) => backtests.list(Number(req.query.limit) || 50));
  app.get<{ Params: { id: string } }>("/api/backtests/:id", async (req, reply) => (await backtests.get(req.params.id)) ?? reply.status(404).send({ error: "No such backtest" }));

  // ---------------------------------------------------------------- live events (SSE)
  app.get("/api/events", (req, reply) => {
    reply.hijack();
    const origin = req.headers.origin;
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no", // disable proxy buffering (nginx)
      ...(origin && config.corsOrigins.includes(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    });
    reply.raw.write(`retry: 5000\n\n`);
    const send = (e: unknown) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);
    let unsubscribe: (() => void) | null = null;
    void onEvent(send).then((u) => (unsubscribe = () => void u()));
    const heartbeat = setInterval(() => reply.raw.write(`: ping\n\n`), 25_000);
    req.raw.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe?.();
    });
  });

  // ---------------------------------------------------------------- admin (token required)
  await app.register(async (admin) => {
    admin.addHook("onRequest", requireAdmin);

    admin.put("/api/admin/settings", async (req) => {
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

    admin.post("/api/admin/kill-switch", async (req) => {
      const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
      const s = await db.settings.update({ where: { id: 1 }, data: { tradingPaused: paused } });
      void publish({ type: "settings", tradingPaused: paused });
      req.log.warn({ paused }, "kill switch changed");
      return s;
    });

    admin.put<{ Params: { id: string } }>("/api/admin/models/:id", async (req) => {
      const body = z.object({ enabled: z.boolean(), cycleMinutes: z.number().int().min(1).max(60) }).partial().parse(req.body);
      const m = await db.agentModel.update({ where: { id: req.params.id }, data: body });
      await invalidate("leaderboard");
      return m;
    });

    admin.put("/api/admin/watchlist", async (req) => {
      const { symbols } = z.object({ symbols: z.array(z.string()).max(100) }).parse(req.body);
      await db.$transaction([
        db.instrument.updateMany({ data: { onWatchlist: false } }),
        db.instrument.updateMany({ where: { symbol: { in: symbols }, assetClass: { not: "index" } }, data: { onWatchlist: true } }),
      ]);
      await invalidate("instruments:all");
      return { symbols };
    });

    // Queue one cycle now (respects the kill switch and the lock, not the schedule).
    admin.post<{ Params: { id: string } }>("/api/admin/models/:id/run", async (req, reply) => {
      const m = await db.agentModel.findUnique({ where: { id: req.params.id } });
      if (!m) return reply.status(404).send({ error: "No such model" });
      if (!providerAvailable(m.provider)) return reply.status(409).send({ error: `No API key configured for ${m.name}.` });
      if ((await getSettings()).tradingPaused) return reply.status(409).send({ error: "Trading is paused." });
      const job = await queue(QUEUE.agents(m.provider)).add("cycle", { modelId: m.id }, { jobId: `manual-${m.id}-${Date.now()}`, attempts: 1 });
      return { queued: job.id };
    });

    admin.get("/api/admin/holidays", () => db.marketHoliday.findMany({ orderBy: { date: "asc" } }));
    admin.post("/api/admin/holidays", async (req) => {
      const rows = z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().min(1) })).parse(req.body);
      for (const r of rows) {
        await db.marketHoliday.upsert({ where: { date: new Date(r.date) }, update: { description: r.description }, create: { date: new Date(r.date), description: r.description } });
      }
      await loadHolidays(true);
      return { upserted: rows.length };
    });
    admin.delete<{ Params: { date: string } }>("/api/admin/holidays/:date", async (req) => {
      await db.marketHoliday.delete({ where: { date: new Date(req.params.date) } });
      await loadHolidays(true);
      return { deleted: req.params.date };
    });

    admin.put("/api/admin/kite-token", async (req) => {
      const { accessToken } = z.object({ accessToken: z.string().min(10) }).parse(req.body);
      if (!config.kite.apiKey) return { error: "Set KITE_API_KEY first." };
      await setKiteAccessToken(accessToken);
      return syncKiteContracts();
    });
    admin.post("/api/admin/refresh-prices", async () => refreshIntraday());

    // Queue a backtest; poll GET /api/backtests/:id or listen for the "backtest" event.
    admin.post("/api/admin/backtests", async (req, reply) => reply.status(202).send(await enqueueBacktest(req.body)));
  });

  return app;
}
