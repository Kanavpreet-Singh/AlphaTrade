import { randomUUID } from "node:crypto";
import Fastify, { LogController } from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import compress from "@fastify/compress";
import rateLimit from "@fastify/rate-limit";
import { z } from "zod";
import { config } from "../config";
import { logger } from "../lib/logger";
import { httpDuration } from "../lib/metrics";
import { redis } from "../lib/redis";
import { BacktestValidationError } from "../backtest/service";
import { UnknownStrategyError } from "../backtest/strategies";
import { QueryError } from "../screener";
import { adminRoutes } from "./routes/admin";
import { competitionRoutes } from "./routes/competition";
import { marketRoutes } from "./routes/market";
import { researchRoutes } from "./routes/research";
import { systemRoutes } from "./routes/system";

// Stateless HTTP API. Run as many replicas as needed behind a load balancer:
// nothing is shared between requests except what lives in Redis (cache, rate
// limits, idempotency keys, event fan-out).
//
// Routes live in domain plugins (routes/*). Each declares its schemas through
// ApiRouter, which validates input and feeds the OpenAPI document at
// /api/openapi.json (interactive docs at /api/docs).

const REQUEST_ID = /^[\w.-]{1,128}$/;

export async function buildServer() {
  const app = Fastify({
    loggerInstance: logger.child({ component: "http" }),
    trustProxy: true,
    // Per-request access logs are off (metrics cover traffic); errors are still logged, with their request id.
    logController: new LogController({ disableRequestLogging: true }),
    // Reuse the caller's X-Request-Id (from the gateway or the web server) so one id follows a request across services.
    requestIdHeader: "x-request-id",
    genReqId: (req) => {
      const incoming = req.headers["x-request-id"];
      return typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    },
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(compress, { threshold: 1024 });
  await app.register(cors, { origin: config.corsOrigins, methods: ["GET", "POST", "PUT", "DELETE"], allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "X-Request-Id"], exposedHeaders: ["X-Request-Id", "Idempotent-Replayed"] });
  await app.register(rateLimit, {
    max: config.rateLimitPerMinute,
    timeWindow: "1 minute",
    redis: redis(), // shared counters across API replicas
    nameSpace: "alphatrade:ratelimit:",
    allowList: (req) => req.url === "/api/health" || req.url === "/metrics",
  });

  app.addHook("onRequest", async (req, reply) => {
    reply.header("X-Request-Id", req.id);
  });
  app.addHook("onResponse", async (req, reply) => {
    httpDuration.observe({ method: req.method, route: req.routeOptions.url ?? "unknown", status: String(reply.statusCode) }, reply.elapsedTime / 1000);
  });

  app.setErrorHandler((error, req, reply) => {
    const err = error as Error & { statusCode?: number };
    if (err instanceof QueryError) return reply.status(400).send({ error: err.message, position: err.pos });
    if (err instanceof BacktestValidationError || err instanceof UnknownStrategyError || /^Unknown preset/.test(err.message)) return reply.status(400).send({ error: err.message });
    if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") });
    const status = err.statusCode;
    if (status && status < 500) return reply.status(status).send({ error: err.message });
    req.log.error({ err }, "request failed");
    return reply.status(500).send({ error: "Something went wrong on the server. Check the backend logs.", requestId: req.id });
  });

  await app.register(systemRoutes);
  await app.register(marketRoutes);
  await app.register(competitionRoutes);
  await app.register(researchRoutes);
  await app.register(adminRoutes);
  return app;
}
