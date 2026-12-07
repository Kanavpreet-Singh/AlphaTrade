import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "../../config";
import { db, getSettings } from "../../db";
import { invalidate } from "../../lib/cache";
import { publish } from "../../lib/events";
import { redis } from "../../lib/redis";
import { providerAvailable } from "../../agents/runner";
import { BacktestSpec } from "../../backtest/service";
import { enqueueBacktest } from "../../jobs/handlers";
import { QUEUE, queue } from "../../jobs/queues";
import { refreshIntraday, syncKiteContracts } from "../../market/data";
import { loadHolidays } from "../../market/hours";
import { setKiteAccessToken } from "../../market/providers/kite";
import { idempotency } from "../plugins/idempotency";
import { ApiRouter } from "../router";
import { HolidaysBody, KillSwitchBody, KiteTokenBody, ModelUpdateBody, SettingsBody, WatchlistBody } from "../schemas";

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Admin routes need `Authorization: Bearer <ADMIN_TOKEN>`, compared in constant time. */
async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (!config.adminToken) {
    if (config.env === "production") return reply.status(503).send({ error: "Admin API is disabled: set ADMIN_TOKEN." });
    return; // development without a token: open, with a warning at boot
  }
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!safeEqual(token, config.adminToken)) return reply.status(401).send({ error: "Missing or invalid admin token." });
}

/** State-changing operations. Registered as an encapsulated plugin so the auth hook covers only these. */
export async function adminRoutes(app: FastifyInstance) {
  app.addHook("onRequest", requireAdmin);
  await idempotency(redis)(app); // hooks on this scope only
  const r = new ApiRouter(app);
  const tag = "Admin";
  const admin = true;

  r.put({ url: "/api/admin/settings", tag, admin, summary: "Update risk limits", body: SettingsBody }, ({ body }) => db.settings.update({ where: { id: 1 }, data: body }));

  r.post({ url: "/api/admin/kill-switch", tag, admin, idempotent: true, summary: "Pause or resume all trading", body: KillSwitchBody }, async ({ body, req }) => {
    const s = await db.settings.update({ where: { id: 1 }, data: { tradingPaused: body.paused } });
    void publish({ type: "settings", tradingPaused: body.paused });
    req.log.warn({ paused: body.paused }, "kill switch changed");
    return s;
  });

  r.put({ url: "/api/admin/models/:id", tag, admin, summary: "Enable or disable a model, or change its cycle", body: ModelUpdateBody }, async ({ params, body }) => {
    const m = await db.agentModel.update({ where: { id: params.id }, data: body });
    await invalidate("leaderboard");
    return m;
  });

  r.put({ url: "/api/admin/watchlist", tag, admin, summary: "Replace the watchlist", body: WatchlistBody }, async ({ body }) => {
    await db.$transaction([
      db.instrument.updateMany({ data: { onWatchlist: false } }),
      db.instrument.updateMany({ where: { symbol: { in: body.symbols }, assetClass: { not: "index" } }, data: { onWatchlist: true } }),
    ]);
    await invalidate("instruments:all");
    return { symbols: body.symbols };
  });

  r.post(
    { url: "/api/admin/models/:id/run", tag, admin, idempotent: true, summary: "Queue one decision cycle now", description: "Respects the kill switch and the per-model lock, not the schedule.", responses: { 404: "Unknown model", 409: "No API key, or trading paused" } },
    async ({ params, reply }) => {
      const m = await db.agentModel.findUnique({ where: { id: params.id } });
      if (!m) return reply.status(404).send({ error: "No such model" });
      if (!providerAvailable(m.provider)) return reply.status(409).send({ error: `No API key configured for ${m.name}.` });
      if ((await getSettings()).tradingPaused) return reply.status(409).send({ error: "Trading is paused." });
      const job = await queue(QUEUE.agents(m.provider)).add("cycle", { modelId: m.id }, { jobId: `manual-${m.id}-${Date.now()}`, attempts: 1 });
      return { queued: job.id };
    },
  );

  r.get({ url: "/api/admin/holidays", tag, admin, summary: "NSE trading holidays" }, () => db.marketHoliday.findMany({ orderBy: { date: "asc" } }));
  r.post({ url: "/api/admin/holidays", tag, admin, idempotent: true, summary: "Add or update holidays (from the NSE circular)", body: HolidaysBody }, async ({ body }) => {
    for (const h of body) {
      await db.marketHoliday.upsert({ where: { date: new Date(h.date) }, update: { description: h.description }, create: { date: new Date(h.date), description: h.description } });
    }
    await loadHolidays(true);
    return { upserted: body.length };
  });
  r.delete({ url: "/api/admin/holidays/:date", tag, admin, summary: "Remove a holiday" }, async ({ params }) => {
    await db.marketHoliday.delete({ where: { date: new Date(params.date) } });
    await loadHolidays(true);
    return { deleted: params.date };
  });

  r.put({ url: "/api/admin/kite-token", tag, admin, summary: "Set today's Kite Connect access token and re-sync contracts", body: KiteTokenBody, responses: { 409: "KITE_API_KEY is not set" } }, async ({ body, reply }) => {
    if (!config.kite.apiKey) return reply.status(409).send({ error: "Set KITE_API_KEY first." });
    await setKiteAccessToken(body.accessToken);
    return syncKiteContracts();
  });
  r.post({ url: "/api/admin/refresh-prices", tag, admin, summary: "Refresh all quotes now" }, () => refreshIntraday());

  r.post(
    { url: "/api/admin/backtests", tag, admin, idempotent: true, summary: "Queue a backtest", description: "Returns 202 with the stored run. Poll GET /api/backtests/:id or listen for the `backtest` event.", body: BacktestSpec, responses: { 202: "Queued" } },
    async ({ body, reply }) => reply.status(202).send(await enqueueBacktest(body)),
  );
}
