import { config } from "../config";
import { db, getSettings } from "../db";
import { canTrade } from "../market/hours";
import { isStale } from "../market/data";
import { accountState } from "./portfolio";

// The risk manager runs in code, never in the model. Every order a model asks
// for passes through here; a failed check blocks the order and the reason is
// returned to the model as the tool result.
//
// `evaluateOpen` is a pure function of a context object so every rule is unit
// tested; `checkOpen` loads that context from the database.

export type RiskResult = { ok: true; price: number; margin: number } | { ok: false; reason: string };

export interface OpenRequest {
  modelId: string;
  symbol: string;
  side: "long" | "short";
  quantity: number;
  stopLoss: number;
  takeProfit: number;
}

export interface RiskContext {
  settings: { tradingPaused: boolean; requireStop: boolean; maxOpen: number; dailyLossPct: number; maxPositionPct: number; maxLeverage: number };
  marketOpen: boolean;
  instrument: null | {
    assetClass: string;
    onWatchlist: boolean;
    lotSize: number;
    marginRate: number;
    expiry: Date | null;
    quote: null | { ltp: number; stale: boolean };
  };
  account: { equity: number; cash: number; todayPct: number; derivativeNotional: number; heldSymbols: string[] };
  now: Date;
}

const inr = (n: number) => `₹${n.toFixed(2)}`;

export function evaluateOpen(req: OpenRequest, ctx: RiskContext): RiskResult {
  const { settings, instrument: inst, account } = ctx;
  if (settings.tradingPaused) return { ok: false, reason: "Trading is paused by the operator (kill switch is on)." };
  if (!ctx.marketOpen) return { ok: false, reason: "The market is closed. Orders are accepted 09:15–15:30 IST on NSE trading days." };
  if (!inst || inst.assetClass === "index") return { ok: false, reason: `${req.symbol} is not a tradable instrument.` };
  if (!inst.onWatchlist) return { ok: false, reason: `${req.symbol} is not on the watchlist.` };
  if (!inst.quote) return { ok: false, reason: `No live price for ${req.symbol} yet.` };
  if (inst.quote.stale) return { ok: false, reason: `The last price for ${req.symbol} is stale, so it can't be traded safely right now.` };
  if (inst.expiry && inst.expiry.getTime() - ctx.now.getTime() < 24 * 3600_000) {
    return { ok: false, reason: `${req.symbol} expires within a day. Trade next month's contract instead.` };
  }

  const price = inst.quote.ltp;
  if (!Number.isFinite(req.quantity) || req.quantity <= 0) return { ok: false, reason: "Quantity must be greater than zero." };
  if (req.quantity % inst.lotSize !== 0) return { ok: false, reason: `${req.symbol} trades in lots of ${inst.lotSize}.` };

  if (settings.requireStop) {
    const validLong = req.side === "long" && req.stopLoss < price && req.takeProfit > price;
    const validShort = req.side === "short" && req.stopLoss > price && req.takeProfit < price;
    if (!validLong && !validShort) {
      return {
        ok: false,
        reason:
          req.side === "long"
            ? `For a long at ${inr(price)}, stopLoss must be below the price and takeProfit above it.`
            : `For a short at ${inr(price)}, stopLoss must be above the price and takeProfit below it.`,
      };
    }
  }

  if (account.heldSymbols.includes(req.symbol)) return { ok: false, reason: `You already hold ${req.symbol}. Close it before opening a new position.` };
  if (account.heldSymbols.length >= settings.maxOpen) return { ok: false, reason: `Already at the limit of ${settings.maxOpen} open positions.` };
  if (account.todayPct <= -settings.dailyLossPct) {
    return { ok: false, reason: `Daily loss limit of ${settings.dailyLossPct}% reached (today ${account.todayPct.toFixed(2)}%). No new positions until the next session.` };
  }

  const notional = price * req.quantity;
  const margin = notional * inst.marginRate;
  const pct = (margin / account.equity) * 100;
  if (pct > settings.maxPositionPct) return { ok: false, reason: `Position would use ${pct.toFixed(1)}% of equity. The limit is ${settings.maxPositionPct}%.` };
  if (margin > account.cash) return { ok: false, reason: `Not enough cash: needs ₹${margin.toFixed(0)}, available ₹${account.cash.toFixed(0)}.` };
  if (inst.marginRate < 1) {
    const lev = (account.derivativeNotional + notional) / account.equity;
    if (lev > settings.maxLeverage) return { ok: false, reason: `Leveraged exposure would be ${lev.toFixed(2)}x equity. The cap is ${settings.maxLeverage}x.` };
  }
  return { ok: true, price, margin };
}

export async function checkOpen(req: OpenRequest): Promise<RiskResult> {
  const now = new Date();
  const [settings, inst, acct] = await Promise.all([
    getSettings(),
    db.instrument.findUnique({ where: { symbol: req.symbol }, include: { quote: true } }),
    accountState(req.modelId),
  ]);
  return evaluateOpen(req, {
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
  });
}

/** Closing only reduces risk, so it is allowed while paused, but not on a closed market. */
export async function checkClose(modelId: string, symbol: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!canTrade()) return { ok: false, reason: "The market is closed. Orders are accepted 09:15–15:30 IST on NSE trading days." };
  const pos = await db.position.findFirst({ where: { modelId, symbol, status: "open" } });
  if (!pos) return { ok: false, reason: `You have no open position in ${symbol}.` };
  return { ok: true };
}
