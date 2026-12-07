import { config } from "../../config";
import { db, getSettings } from "../../db";
import { riskRejections } from "../../lib/metrics";
import { isStale } from "../../market/data";
import { canTrade } from "../../market/hours";
import { accountState } from "../portfolio";
import { RiskEngine } from "./engine";
import type { OpenRequest, RiskContext, RiskResult } from "./types";

// The risk manager runs in code, never in the model. Every order a model asks
// for passes through the engine; a failed check blocks the order and the reason
// is returned to the model as the tool result.
//
// The engine is pure (see engine.ts and rules.ts); this module loads its
// context from the database for live trading.

export * from "./types";
export * from "./rules";
export { RiskEngine } from "./engine";

/** The live engine. Rejections are counted per rule in Prometheus. */
export const riskEngine = new RiskEngine().onRejection((rule) => riskRejections.inc({ rule }));

/** Evaluate an order against a ready-made context (pure; used by tests). */
export function evaluateOpen(req: OpenRequest, ctx: RiskContext): RiskResult {
  return riskEngine.evaluate(req, ctx);
}

/** Load the order's context from the database and evaluate it. */
export async function checkOpen(req: OpenRequest): Promise<RiskResult> {
  return evaluateOpen(req, await loadRiskContext(req));
}

export async function loadRiskContext(req: OpenRequest, now = new Date()): Promise<RiskContext> {
  const [settings, inst, acct] = await Promise.all([
    getSettings(),
    db.instrument.findUnique({ where: { symbol: req.symbol }, include: { quote: true } }),
    accountState(req.modelId),
  ]);
  return {
    settings,
    marketOpen: canTrade(now),
    now,
    instrument: inst && {
      assetClass: inst.assetClass,
      onWatchlist: inst.onWatchlist,
      lotSize: inst.lotSize,
      marginRate: inst.marginRate,
      expiry: inst.expiry,
      // In IGNORE_MARKET_HOURS test mode every quote is old, so staleness is not checked.
      quote: inst.quote && { ltp: inst.quote.ltp, stale: !config.ignoreMarketHours && isStale(inst.quote.updatedAt, now) },
    },
    account: {
      equity: acct.equity,
      cash: acct.cash,
      todayPct: acct.todayPct,
      derivativeNotional: acct.derivativeNotional,
      heldSymbols: acct.positions.map((p) => p.symbol),
    },
  };
}

/** Closing only reduces risk, so it is allowed while paused, but not on a closed market. */
export async function checkClose(modelId: string, symbol: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!canTrade()) return { ok: false, reason: "The market is closed. Orders are accepted 09:15–15:30 IST on NSE trading days." };
  const pos = await db.position.findFirst({ where: { modelId, symbol, status: "open" } });
  if (!pos) return { ok: false, reason: `You have no open position in ${symbol}.` };
  return { ok: true };
}
