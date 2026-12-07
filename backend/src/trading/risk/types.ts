// Types shared by the risk engine, its rules and the code that feeds it.
// Everything here is plain data so the engine stays a pure function of its input.

export type Side = "long" | "short";

export interface OpenRequest {
  modelId: string;
  symbol: string;
  side: Side;
  quantity: number;
  stopLoss: number;
  takeProfit: number;
}

export interface RiskSettings {
  tradingPaused: boolean;
  requireStop: boolean;
  maxOpen: number;
  dailyLossPct: number;
  maxPositionPct: number;
  maxLeverage: number;
}

export interface InstrumentSnapshot {
  assetClass: string;
  onWatchlist: boolean;
  lotSize: number;
  marginRate: number;
  expiry: Date | null;
  quote: null | { ltp: number; stale: boolean };
}

export interface AccountSnapshot {
  equity: number;
  cash: number;
  todayPct: number;
  derivativeNotional: number;
  heldSymbols: string[];
}

/** Everything the engine needs to judge one order, loaded once per check. */
export interface RiskContext {
  settings: RiskSettings;
  marketOpen: boolean;
  instrument: InstrumentSnapshot | null;
  account: AccountSnapshot;
  now: Date;
}

/** Values derived from the order and the context, computed once and shared by every rule. */
export interface OrderMetrics {
  price: number;
  notional: number;
  margin: number;
  /** Margin as a percentage of equity. */
  equityPct: number;
  isLeveraged: boolean;
}

export type RiskResult = { ok: true; price: number; margin: number } | { ok: false; reason: string; rule?: string };

/** A rule passes (null) or explains why it blocks the order. */
export type RuleVerdict = null | string;

/**
 * One independent pre-trade check. Rules are small, ordered and stateless, so
 * each is unit-testable on its own and new ones can be added without touching
 * the others (open/closed principle).
 */
export interface RiskRule {
  /** Stable identifier used in metrics and logs, e.g. "max-open-positions". */
  readonly id: string;
  /** Rules that run before order metrics exist (session, instrument checks) set this to false. */
  readonly needsMetrics: boolean;
  check(req: OpenRequest, ctx: RiskContext, metrics: OrderMetrics | null): RuleVerdict;
}
