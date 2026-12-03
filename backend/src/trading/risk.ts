import { db, getSettings } from "../db";
import { canTrade } from "../market/hours";
import { accountState } from "./portfolio";

// The risk manager runs in code, never in the model. Every order a model asks
// for passes through here; a failed check blocks the order and the reason is
// returned to the model as the tool result.

export type RiskResult = { ok: true } | { ok: false; reason: string };

export interface OpenRequest {
  modelId: string;
  symbol: string;
  side: "long" | "short";
  quantity: number;
  stopLoss: number;
  takeProfit: number;
}

export async function checkOpen(req: OpenRequest): Promise<RiskResult & { price?: number; margin?: number }> {
  const settings = await getSettings();
  if (settings.tradingPaused) return { ok: false, reason: "Trading is paused by the operator (kill switch is on)." };
  if (!canTrade()) return { ok: false, reason: "NSE is closed. Orders are accepted 09:15–15:30 IST, Monday to Friday." };

  const inst = await db.instrument.findUnique({ where: { symbol: req.symbol }, include: { quote: true } });
  if (!inst || inst.assetClass === "index") return { ok: false, reason: `${req.symbol} is not a tradable instrument.` };
  if (!inst.onWatchlist) return { ok: false, reason: `${req.symbol} is not on the watchlist.` };
  if (!inst.quote) return { ok: false, reason: `No live price for ${req.symbol} yet.` };

  const price = inst.quote.ltp;
  if (!(req.quantity > 0)) return { ok: false, reason: "Quantity must be greater than zero." };
  if (req.quantity % inst.lotSize !== 0) return { ok: false, reason: `${req.symbol} trades in lots of ${inst.lotSize}.` };

  if (settings.requireStop) {
    const validLong = req.side === "long" && req.stopLoss < price && req.takeProfit > price;
    const validShort = req.side === "short" && req.stopLoss > price && req.takeProfit < price;
    if (!validLong && !validShort) {
      return {
        ok: false,
        reason:
          req.side === "long"
            ? `For a long at ₹${price.toFixed(2)}, stopLoss must be below the price and takeProfit above it.`
            : `For a short at ₹${price.toFixed(2)}, stopLoss must be above the price and takeProfit below it.`,
      };
    }
  }

  const acct = await accountState(req.modelId);
  if (acct.positions.some((p) => p.symbol === req.symbol)) {
    return { ok: false, reason: `You already hold ${req.symbol}. Close it before opening a new position.` };
  }
  if (acct.positions.length >= settings.maxOpen) {
    return { ok: false, reason: `Already at the limit of ${settings.maxOpen} open positions.` };
  }
  if (acct.todayPct <= -settings.dailyLossPct) {
    return { ok: false, reason: `Daily loss limit of ${settings.dailyLossPct}% reached (today ${acct.todayPct.toFixed(2)}%). No new positions until tomorrow.` };
  }

  const notional = price * req.quantity;
  const margin = notional * inst.marginRate;
  const pctOfEquity = (margin / acct.equity) * 100;
  if (pctOfEquity > settings.maxPositionPct) {
    return { ok: false, reason: `Position would use ${pctOfEquity.toFixed(1)}% of equity. The limit is ${settings.maxPositionPct}%.` };
  }
  if (margin > acct.cash) {
    return { ok: false, reason: `Not enough cash: needs ₹${margin.toFixed(0)}, available ₹${acct.cash.toFixed(0)}.` };
  }
  if (inst.marginRate < 1) {
    const lev = (acct.derivativeNotional + notional) / acct.equity;
    if (lev > settings.maxLeverage) {
      return { ok: false, reason: `Leveraged exposure would be ${lev.toFixed(2)}x equity. The cap is ${settings.maxLeverage}x.` };
    }
  }
  return { ok: true, price, margin };
}

export async function checkClose(modelId: string, symbol: string): Promise<RiskResult> {
  const settings = await getSettings();
  // Closing is always allowed while paused: it only reduces risk.
  if (!canTrade() && !settings.tradingPaused) return { ok: false, reason: "NSE is closed. Orders are accepted 09:15–15:30 IST." };
  const pos = await db.position.findFirst({ where: { modelId, symbol, status: "open" } });
  if (!pos) return { ok: false, reason: `You have no open position in ${symbol}.` };
  return { ok: true };
}
