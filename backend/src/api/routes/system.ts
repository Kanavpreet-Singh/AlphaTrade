import type { FastifyInstance } from "fastify";
import { config } from "../../config";
import { db } from "../../db";
import { onEvent } from "../../lib/events";
import { registry } from "../../lib/metrics";
import { redis } from "../../lib/redis";
import { isMarketOpen } from "../../market/hours";
import { kiteReady } from "../../market/providers/kite";
import { DOCS_HTML, buildOpenApiDocument } from "../openapi";
import { ApiRouter } from "../router";

/** Probes, metrics, API docs and the live event stream. */
export async function systemRoutes(app: FastifyInstance) {
  const r = new ApiRouter(app);
  r.get({ url: "/api/health", tag: "System", summary: "Liveness: the process is up" }, () => ({ ok: true }));
  r.get({ url: "/api/ready", tag: "System", summary: "Readiness: Postgres and Redis are reachable", responses: { 503: "A dependency is down" } }, async ({ reply }) => {
    try {
      await Promise.all([db.$queryRaw`SELECT 1`, redis().ping()]);
      return { ok: true, marketOpen: isMarketOpen(), kite: await kiteReady() };
    } catch (e) {
      return reply.status(503).send({ ok: false, error: (e as Error).message });
    }
  });

  app.get("/metrics", async (_req, reply) => reply.type(registry.contentType).send(await registry.metrics()));
  app.get("/api/openapi.json", async () => buildOpenApiDocument(process.env.npm_package_version ?? "1.0.0"));
  app.get("/api/docs", async (_req, reply) => reply.type("text/html").send(DOCS_HTML));

  // Server-Sent Events: workers publish to Redis; every API replica fans out to its browsers.
  r.get({ url: "/api/events", tag: "System", summary: "Live events (Server-Sent Events): decision, position, snapshot, quotes, settings, backtest" }, ({ req, reply }) => {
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
}
