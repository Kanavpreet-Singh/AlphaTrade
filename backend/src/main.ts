import http from "node:http";
import type { Worker } from "bullmq";
import { config } from "./config";
import { db } from "./db";
import { closeEvents } from "./lib/events";
import { logger } from "./lib/logger";
import { registry } from "./lib/metrics";
import { closeRedis, redis } from "./lib/redis";
import { buildServer } from "./api/server";
import { providerAvailable } from "./agents/runner";
import { loadHolidays } from "./market/hours";
import { closeQueues, registerSchedules } from "./jobs/queues";
import { startWorkers } from "./jobs/worker";
import { seed } from "./seed";

// One entry point, three roles (ROLE env):
//   api     stateless HTTP API; scale horizontally behind a load balancer
//   worker  BullMQ workers (market data, snapshots, agent cycles); scale for throughput
//   all     both in one process, for local development

export async function main(role = config.role) {
  const log = logger.child({ component: "main" });
  await redis().ping();
  await seed(); // idempotent
  await loadHolidays(true);

  if (!config.adminToken) {
    log.warn(config.env === "production" ? "ADMIN_TOKEN not set: admin API disabled." : "ADMIN_TOKEN not set: admin API is open (development only).");
  }
  for (const m of await db.agentModel.findMany()) {
    log.info({ model: m.name, status: providerAvailable(m.provider) ? (m.enabled ? "ready" : "disabled") : "no API key" }, "model");
  }

  let app: Awaited<ReturnType<typeof buildServer>> | null = null;
  let workers: Worker[] = [];
  let metricsServer: http.Server | null = null;

  if (role === "api" || role === "all") {
    const server = await buildServer();
    await server.listen({ port: config.port, host: "0.0.0.0" });
    app = server;
    log.info(`API on http://localhost:${config.port}`);
  }
  if (role === "worker" || role === "all") {
    await registerSchedules();
    workers = startWorkers();
    if (role === "worker") {
      // Workers expose their own metrics and liveness for the orchestrator.
      metricsServer = http.createServer(async (req, res) => {
        if (req.url === "/metrics") {
          res.setHeader("Content-Type", registry.contentType);
          res.end(await registry.metrics());
        } else if (req.url === "/health") res.end('{"ok":true}');
        else res.writeHead(404).end();
      });
      metricsServer.listen(config.workerMetricsPort);
    }
  }
  if (config.ignoreMarketHours) log.warn("IGNORE_MARKET_HOURS is on: models will trade outside NSE hours.");

  // Graceful shutdown: stop taking work, let running jobs finish, close connections.
  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, "shutting down");
    const force = setTimeout(() => process.exit(1), 30_000);
    await app?.close();
    await Promise.all(workers.map((w) => w.close()));
    metricsServer?.close();
    await closeQueues();
    await closeEvents();
    await closeRedis();
    await db.$disconnect();
    clearTimeout(force);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}
