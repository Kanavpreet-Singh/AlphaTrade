import { Worker, type Job } from "bullmq";
import { config } from "../config";
import { child } from "../lib/logger";
import { jobDuration } from "../lib/metrics";
import { bullConnection } from "../lib/redis";
import * as h from "./handlers";
import { PROVIDERS, QUEUE } from "./queues";

const log = child("worker");

type Handler = (job: Job) => Promise<unknown>;

const MARKET: Record<string, Handler> = {
  intraday: () => h.intradayJob(),
  daily: () => h.dailyJob(),
  "kite-sync": () => h.kiteSyncJob(),
  "square-off": () => h.squareOffJob(),
  "closing-oi": () => h.closingOiJob(),
};
const MAINTENANCE: Record<string, Handler> = {
  snapshot: () => h.snapshotJob(),
  retention: () => h.retentionJob(),
  holidays: () => h.holidaysJob(),
};

function instrumented(handlers: Record<string, Handler>) {
  return async (job: Job) => {
    const fn = handlers[job.name];
    if (!fn) throw new Error(`No handler for job ${job.name}`);
    const end = jobDuration.startTimer({ job: job.name });
    try {
      const out = await fn(job);
      end({ status: "ok" });
      return out;
    } catch (e) {
      end({ status: "error" });
      throw e;
    }
  };
}

export function startWorkers() {
  const base = { connection: bullConnection(), prefix: "alphatrade" };
  const workers: Worker[] = [
    // Market data jobs run one at a time per worker: they write the same rows.
    new Worker(QUEUE.market, instrumented(MARKET), { ...base, concurrency: 1 }),
    new Worker(QUEUE.maintenance, instrumented(MAINTENANCE), { ...base, concurrency: 1 }),
    new Worker(QUEUE.dispatch, instrumented({ dispatch: () => h.dispatchJob() }), { ...base, concurrency: 1 }),
    // Backtests are CPU-bound; two per worker keeps the event loop responsive for other queues.
    new Worker(QUEUE.backtests, instrumented({ backtest: (job) => h.backtestJob(job.data) }), { ...base, concurrency: 2, lockDuration: 5 * 60_000 }),
    ...PROVIDERS.map(
      (p) =>
        new Worker(QUEUE.agents(p), instrumented({ cycle: (job) => h.agentJob(job.data) }), {
          ...base,
          concurrency: config.agentConcurrency,
          // Provider-wide rate limit, enforced in Redis across all workers.
          limiter: { max: config.providerRpm[p], duration: 60_000 },
          // A cycle can wait on a model for minutes; extend the job lock accordingly.
          lockDuration: 10 * 60_000,
        }),
    ),
  ];
  for (const w of workers) {
    w.on("failed", (job, err) => log.error({ queue: w.name, job: job?.name, err: err.message }, "job failed"));
    w.on("error", (err) => log.error({ queue: w.name, err: err.message }, "worker error"));
  }
  log.info({ queues: workers.map((w) => w.name), agentConcurrency: config.agentConcurrency }, "workers started");
  return workers;
}
