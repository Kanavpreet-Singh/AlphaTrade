import { Queue } from "bullmq";
import type { ProviderId } from "../agents/providers/types";
import { bullConnection } from "../lib/redis";
import { dailyBarsStale } from "../market/data";

// Queue topology
//
//   market        price refresh, stops, daily bars, contract sync, expiry square-off
//   maintenance   portfolio snapshots, retention, holiday reload
//   dispatch      once a minute: decides which models are due, enqueues their cycles
//   backtests     on-demand strategy backtests (CPU-bound, small concurrency)
//   agents:<provider>
//                 one decision cycle per job. A queue per provider gives each its own
//                 rate limit and concurrency, so a slow or throttled provider never
//                 delays the others.
//
// Repeatable jobs are stored in Redis by BullMQ, so any number of worker
// replicas can run: each scheduled tick is executed exactly once.

export const QUEUE = {
  market: "market",
  maintenance: "maintenance",
  dispatch: "dispatch",
  backtests: "backtests",
  agents: (provider: string) => `agents-${provider}`,
} as const;


// One agents queue per provider (see AgentProvider).
export const PROVIDERS: readonly ProviderId[] = ["anthropic", "openrouter", "baseline"];

const queues = new Map<string, Queue>();

export function queue(name: string) {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: bullConnection(),
      prefix: "alphatrade",
      defaultJobOptions: {
        removeOnComplete: { count: 500, age: 24 * 3600 },
        removeOnFail: { count: 2000, age: 7 * 24 * 3600 },
      },
    });
    queues.set(name, q);
  }
  return q;
}

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
}

/** Register every repeatable job. Idempotent: safe to call from every worker on boot. */
export async function registerSchedules() {
  const IST = "Asia/Kolkata";
  const retry = { attempts: 3, backoff: { type: "exponential" as const, delay: 5_000 } };

  await queue(QUEUE.market).upsertJobScheduler("intraday", { every: 60_000 }, { name: "intraday", opts: retry });
  await queue(QUEUE.market).upsertJobScheduler("daily", { pattern: "0 8 * * 1-5", tz: IST }, { name: "daily", opts: retry });
  await queue(QUEUE.market).upsertJobScheduler("kite-sync", { pattern: "30 8 * * 1-5", tz: IST }, { name: "kite-sync", opts: retry });
  await queue(QUEUE.market).upsertJobScheduler("square-off", { pattern: "15 15 * * 1-5", tz: IST }, { name: "square-off", opts: retry });
  await queue(QUEUE.market).upsertJobScheduler("closing-oi", { pattern: "32 15 * * 1-5", tz: IST }, { name: "closing-oi", opts: retry });

  await queue(QUEUE.maintenance).upsertJobScheduler("snapshot", { every: 5 * 60_000 }, { name: "snapshot" });
  await queue(QUEUE.maintenance).upsertJobScheduler("retention", { pattern: "0 2 * * *", tz: IST }, { name: "retention" });
  await queue(QUEUE.maintenance).upsertJobScheduler("holidays", { every: 3600_000 }, { name: "holidays" });

  await queue(QUEUE.dispatch).upsertJobScheduler("dispatch", { every: 60_000 }, { name: "dispatch" });

  // Fresh install or long downtime: backfill daily bars now instead of waiting for 08:00.
  if (await dailyBarsStale()) {
    await queue(QUEUE.market).add("daily", {}, { jobId: `daily-backfill-${new Date().toISOString().slice(0, 10)}`, ...retry });
  }
}
