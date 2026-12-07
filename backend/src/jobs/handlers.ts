import { config } from "../config";
import { db, getSettings } from "../db";
import { invalidate } from "../lib/cache";
import { publish } from "../lib/events";
import { child } from "../lib/logger";
import { canTrade, isMarketOpen, loadHolidays } from "../market/hours";
import { refreshDaily, refreshIntraday, syncKiteContracts } from "../market/data";
import { kiteReady, storeClosingOi } from "../market/providers/kite";
import { providerAvailable, runCycle } from "../agents/runner";
import { enforceStops, squareOffExpiring } from "../trading/broker";
import { orders } from "../trading/orders/manager";
import { accountState } from "../trading/portfolio";
import { backtests } from "../backtest/service";
import { QUEUE, queue } from "./queues";

const log = child("jobs");
const minuteOfHour = () => new Date().getUTCMinutes();

// ---------------------------------------------------------------- market

export async function intradayJob() {
  await loadHolidays();
  // Every minute in session; every 15 minutes otherwise (FX trades longer hours).
  if (!isMarketOpen() && minuteOfHour() % 15 !== 0) return { skipped: "outside session" };
  const r = await refreshIntraday();
  const closed = await enforceStops();
  // Resting orders trigger on the fresh prices (only while models may trade).
  const o = canTrade() ? await orders.process() : { filled: 0, expired: 0, rejected: 0 };
  await invalidate("leaderboard", "equity-curves");
  void publish({ type: "quotes", at: Date.now(), count: r.count });
  return { quotes: r.count, failures: r.failures.length, stopsHit: closed.length, ordersFilled: o.filled, ordersExpired: o.expired };
}

export async function dailyJob() {
  const failures = await refreshDaily();
  return { failures: failures.length };
}

export async function kiteSyncJob() {
  return syncKiteContracts();
}

export async function squareOffJob() {
  return { squaredOff: await squareOffExpiring() };
}

export async function closingOiJob() {
  if (!(await kiteReady())) return { skipped: "kite not configured" };
  await storeClosingOi();
  return { ok: true };
}

// ---------------------------------------------------------------- maintenance

export async function snapshotJob() {
  // Every 5 minutes in session; hourly otherwise.
  if (!isMarketOpen() && minuteOfHour() >= 5) return { skipped: "outside session" };
  const models = await db.agentModel.findMany({ select: { id: true } });
  const at = new Date(); // one timestamp for all models keeps the curves aligned
  const rows = await Promise.all(models.map(async (m) => ({ modelId: m.id, at, ...(await equityAndCash(m.id)) })));
  await db.portfolioSnapshot.createMany({ data: rows });
  await invalidate("leaderboard", "equity-curves");
  void publish({ type: "snapshot", at: at.getTime() });
  return { snapshots: rows.length };
}

async function equityAndCash(modelId: string) {
  const a = await accountState(modelId);
  return { equity: a.equity, cash: a.cash };
}

/**
 * Keeps tables bounded as the season grows:
 *  - snapshots older than SNAPSHOT_RETENTION_DAYS are thinned to one per model per hour
 *  - 5-minute candles older than 10 days are dropped (prompts only use recent bars)
 *  - prompt text older than 180 days is pruned; decisions and tool calls are kept forever
 */
export async function retentionJob() {
  const days = config.snapshotRetentionDays;
  const thinned = await db.$executeRaw`
    DELETE FROM "PortfolioSnapshot" s
    WHERE s."at" < now() - make_interval(days => ${days})
      AND s."id" NOT IN (
        SELECT DISTINCT ON ("modelId", date_trunc('hour', "at")) "id"
        FROM "PortfolioSnapshot"
        WHERE "at" < now() - make_interval(days => ${days})
        ORDER BY "modelId", date_trunc('hour', "at"), "at" DESC
      )`;
  const candles = await db.candle.deleteMany({ where: { interval: "5m", time: { lt: new Date(Date.now() - 10 * 86_400_000) } } });
  const pruned = await db.invocation.updateMany({
    where: { at: { lt: new Date(Date.now() - 180 * 86_400_000) }, NOT: { prompt: "[pruned]" } },
    data: { prompt: "[pruned]" },
  });
  log.info({ thinned, candles: candles.count, pruned: pruned.count }, "retention done");
  return { thinned, candles: candles.count, prompts: pruned.count };
}

export async function holidaysJob() {
  await loadHolidays(true);
  return { ok: true };
}

// ---------------------------------------------------------------- dispatch

/**
 * Decide which models are due and enqueue one cycle each. The job id encodes
 * the model and its time slot, so even if two dispatchers run at once a slot is
 * enqueued only once (BullMQ ignores duplicate ids).
 */
export async function dispatchJob() {
  await loadHolidays();
  const settings = await getSettings();
  if (settings.tradingPaused) return { skipped: "trading paused" };
  if (!canTrade()) return { skipped: "market closed" };
  const models = await db.agentModel.findMany({ where: { enabled: true } });
  const now = Date.now();
  const enqueued: string[] = [];
  for (const m of models) {
    if (!providerAvailable(m.provider)) continue;
    const slot = Math.floor(now / (m.cycleMinutes * 60_000));
    await queue(QUEUE.agents(m.provider)).add(
      "cycle",
      { modelId: m.id },
      { jobId: `cycle-${m.id}-${m.cycleMinutes}-${slot}`, attempts: 1, removeOnComplete: { count: 200 }, removeOnFail: { count: 1000 } },
    );
    enqueued.push(m.id);
  }
  return { enqueued };
}

export async function agentJob(data: { modelId: string }) {
  const inv = await runCycle(data.modelId);
  return inv ? { invocationId: inv.id, error: inv.error ?? null } : { skipped: "cycle already running" };
}

// ---------------------------------------------------------------- backtests

export async function backtestJob(data: { backtestId: string }) {
  const r = await backtests.execute(data.backtestId);
  return r ? { trades: r.trades.length, finalEquity: r.finalEquity } : { skipped: "already run or invalid" };
}

/** Store a backtest request and queue it; the job id is the run id, so it is queued once. */
export async function enqueueBacktest(raw: unknown) {
  const run = await backtests.create(raw);
  await queue(QUEUE.backtests).add("backtest", { backtestId: run.id }, { jobId: run.id, attempts: 1 });
  return run;
}
