import type { OpenRequest, OrderMetrics, RiskContext, RiskRule, RuleVerdict } from "./types";

// Each pre-trade check is one class. The engine runs them in order and stops at
// the first rejection, so the model always gets the most fundamental reason first
// (a closed market before a sizing problem).

const inr = (n: number) => `₹${n.toFixed(2)}`;
const DAY_MS = 24 * 3600_000;
const MARKET_CLOSED = "The market is closed. Orders are accepted 09:15–15:30 IST on NSE trading days.";

/** Base for checks that only look at the request and context. */
abstract class ContextRule implements RiskRule {
  abstract readonly id: string;
  readonly needsMetrics = false;
  abstract check(req: OpenRequest, ctx: RiskContext): RuleVerdict;
}

/** Base for checks that need the order's price, notional and margin. */
abstract class SizingRule implements RiskRule {
  abstract readonly id: string;
  readonly needsMetrics = true;
  abstract check(req: OpenRequest, ctx: RiskContext, m: OrderMetrics): RuleVerdict;
}

// ---------------------------------------------------------------- session and instrument

export class KillSwitchRule extends ContextRule {
  readonly id = "kill-switch";
  check(_r: OpenRequest, ctx: RiskContext) {
    return ctx.settings.tradingPaused ? "Trading is paused by the operator (kill switch is on)." : null;
  }
}

export class MarketSessionRule extends ContextRule {
  readonly id = "market-session";
  check(_r: OpenRequest, ctx: RiskContext) {
    return ctx.marketOpen ? null : MARKET_CLOSED;
  }
}

export class TradableInstrumentRule extends ContextRule {
  readonly id = "tradable-instrument";
  check(req: OpenRequest, ctx: RiskContext) {
    return !ctx.instrument || ctx.instrument.assetClass === "index" ? `${req.symbol} is not a tradable instrument.` : null;
  }
}

export class WatchlistRule extends ContextRule {
  readonly id = "watchlist";
  check(req: OpenRequest, ctx: RiskContext) {
    return ctx.instrument?.onWatchlist ? null : `${req.symbol} is not on the watchlist.`;
  }
}

export class LiveQuoteRule extends ContextRule {
  readonly id = "live-quote";
  check(req: OpenRequest, ctx: RiskContext) {
    const q = ctx.instrument?.quote;
    if (!q) return `No live price for ${req.symbol} yet.`;
    if (q.stale) return `The last price for ${req.symbol} is stale, so it can't be traded safely right now.`;
    return null;
  }
}

export class ExpiryRule extends ContextRule {
  readonly id = "expiry";
  check(req: OpenRequest, ctx: RiskContext) {
    const expiry = ctx.instrument?.expiry;
    return expiry && expiry.getTime() - ctx.now.getTime() < DAY_MS ? `${req.symbol} expires within a day. Trade next month's contract instead.` : null;
  }
}

export class QuantityRule extends ContextRule {
  readonly id = "quantity";
  check(req: OpenRequest, ctx: RiskContext) {
    if (!Number.isFinite(req.quantity) || req.quantity <= 0) return "Quantity must be greater than zero.";
    const lot = ctx.instrument?.lotSize ?? 1;
    return req.quantity % lot !== 0 ? `${req.symbol} trades in lots of ${lot}.` : null;
  }
}

// ---------------------------------------------------------------- order shape

export class BracketRule extends SizingRule {
  readonly id = "stop-and-target";
  check(req: OpenRequest, ctx: RiskContext, m: OrderMetrics) {
    if (!ctx.settings.requireStop) return null;
    const p = m.price;
    if (req.side === "long") {
      return req.stopLoss < p && req.takeProfit > p ? null : `For a long at ${inr(p)}, stopLoss must be below the price and takeProfit above it.`;
    }
    return req.stopLoss > p && req.takeProfit < p ? null : `For a short at ${inr(p)}, stopLoss must be above the price and takeProfit below it.`;
  }
}

// ---------------------------------------------------------------- portfolio limits

export class DuplicatePositionRule extends ContextRule {
  readonly id = "duplicate-position";
  check(req: OpenRequest, ctx: RiskContext) {
    return ctx.account.heldSymbols.includes(req.symbol) ? `You already hold ${req.symbol}. Close it before opening a new position.` : null;
  }
}

export class MaxOpenPositionsRule extends ContextRule {
  readonly id = "max-open-positions";
  check(_r: OpenRequest, ctx: RiskContext) {
    const max = ctx.settings.maxOpen;
    return ctx.account.heldSymbols.length >= max ? `Already at the limit of ${max} open positions.` : null;
  }
}

export class DailyLossLimitRule extends ContextRule {
  readonly id = "daily-loss-limit";
  check(_r: OpenRequest, ctx: RiskContext) {
    const { todayPct } = ctx.account;
    const limit = ctx.settings.dailyLossPct;
    return todayPct <= -limit ? `Daily loss limit of ${limit}% reached (today ${todayPct.toFixed(2)}%). No new positions until the next session.` : null;
  }
}

export class PositionSizeRule extends SizingRule {
  readonly id = "position-size";
  check(_r: OpenRequest, ctx: RiskContext, m: OrderMetrics) {
    const max = ctx.settings.maxPositionPct;
    return m.equityPct > max ? `Position would use ${m.equityPct.toFixed(1)}% of equity. The limit is ${max}%.` : null;
  }
}

export class CashRule extends SizingRule {
  readonly id = "cash";
  check(_r: OpenRequest, ctx: RiskContext, m: OrderMetrics) {
    return m.margin > ctx.account.cash ? `Not enough cash: needs ₹${m.margin.toFixed(0)}, available ₹${ctx.account.cash.toFixed(0)}.` : null;
  }
}

export class LeverageRule extends SizingRule {
  readonly id = "leverage";
  check(_r: OpenRequest, ctx: RiskContext, m: OrderMetrics) {
    if (!m.isLeveraged) return null;
    const lev = (ctx.account.derivativeNotional + m.notional) / ctx.account.equity;
    const cap = ctx.settings.maxLeverage;
    return lev > cap ? `Leveraged exposure would be ${lev.toFixed(2)}x equity. The cap is ${cap}x.` : null;
  }
}

/** The production rule set, in evaluation order. */
export const defaultRules = (): RiskRule[] => [
  new KillSwitchRule(),
  new MarketSessionRule(),
  new TradableInstrumentRule(),
  new WatchlistRule(),
  new LiveQuoteRule(),
  new ExpiryRule(),
  new QuantityRule(),
  new BracketRule(),
  new DuplicatePositionRule(),
  new MaxOpenPositionsRule(),
  new DailyLossLimitRule(),
  new PositionSizeRule(),
  new CashRule(),
  new LeverageRule(),
];
