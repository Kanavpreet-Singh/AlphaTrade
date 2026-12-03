import { db, getSettings } from "../db";
import { canTrade, isMarketOpen } from "../market/hours";
import { refreshDaily, refreshIntraday } from "../market/data";
import { UNIVERSE } from "../market/universe";
import { providerAvailable, runCycle } from "../agents/runner";
import { enforceStops } from "../trading/broker";
import { accountState } from "../trading/portfolio";

// One timer drives everything. Each job tracks when it last ran.
const TICK_MS = 30_000;
const last = { intraday: 0, daily: 0, snapshot: 0 };
const lastCycle = new Map<string, number>();
let busy = false;

const log = (...a: unknown[]) => console.log(`[${new Date().toISOString()}]`, ...a);

export async function snapshotAll() {
  const models = await db.agentModel.findMany();
  const at = new Date(); // same timestamp for every model keeps curves aligned
  for (const m of models) {
    const acct = await accountState(m.id);
    await db.portfolioSnapshot.create({ data: { modelId: m.id, at, equity: acct.equity, cash: acct.cash } });
  }
}

async function tick() {
  if (busy) return;
  busy = true;
  const now = Date.now();
  const open = isMarketOpen();
  try {
    // Prices: every minute while NSE is open, every 15 minutes otherwise (FX trades longer hours).
    if (now - last.intraday > (open ? 60_000 : 15 * 60_000)) {
      last.intraday = now;
      const fails = await refreshIntraday(UNIVERSE.map((u) => u.symbol));
      if (fails.length) log("intraday refresh failures:", fails.slice(0, 5));
      const closed = await enforceStops();
      if (closed.length) log("stops/targets hit:", closed);
    }
    if (now - last.daily > 6 * 3600_000) {
      last.daily = now;
      const fails = await refreshDaily(UNIVERSE.map((u) => u.symbol));
      if (fails.length) log("daily refresh failures:", fails.slice(0, 5));
    }
    if (now - last.snapshot > (open ? 5 * 60_000 : 60 * 60_000)) {
      last.snapshot = now;
      await snapshotAll();
    }

    // Agent cycles.
    const settings = await getSettings();
    if (!settings.tradingPaused && canTrade()) {
      const models = await db.agentModel.findMany({ where: { enabled: true } });
      const due = models.filter(
        (m) => providerAvailable(m.provider) && now - (lastCycle.get(m.id) ?? 0) >= m.cycleMinutes * 60_000,
      );
      // Models run in parallel; each one's own cycle never overlaps itself.
      due.forEach((m) => lastCycle.set(m.id, now));
      await Promise.allSettled(
        due.map(async (m) => {
          const inv = await runCycle(m.id);
          if (inv && "id" in inv) log(`${m.id} cycle done${inv.error ? ` with error: ${inv.error}` : ""}`);
        }),
      );
    }
  } catch (e) {
    log("tick failed:", (e as Error).message);
  } finally {
    busy = false;
  }
}

export function startScheduler() {
  void tick();
  return setInterval(() => void tick(), TICK_MS);
}
