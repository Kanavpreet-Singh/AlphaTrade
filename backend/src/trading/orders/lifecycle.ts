// Entry orders: the rules, with no I/O.
//
//   limit  enter at a better price than now: a long fills when the price falls
//          to the trigger, a short when it rises to it
//   stop   enter on a breakout: a long fills when the price rises through the
//          trigger, a short when it falls through it
//
// Lifecycle (every transition is a guarded compare-and-set in the database):
//
//   pending ──► triggered ──► filled
//      │            └───────► rejected   (risk check failed at trigger time)
//      ├──► cancelled  (by the model)
//      └──► expired    (validity ran out)

import type { Side } from "../risk/types";

export type OrderType = "limit" | "stop";
export type OrderStatus = "pending" | "triggered" | "filled" | "rejected" | "cancelled" | "expired";

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  pending: ["triggered", "cancelled", "expired"],
  triggered: ["filled", "rejected"],
  filled: [],
  rejected: [],
  cancelled: [],
  expired: [],
};

export class IllegalTransitionError extends Error {
  constructor(from: OrderStatus, to: OrderStatus) {
    super(`An order can't go from ${from} to ${to}.`);
    this.name = "IllegalTransitionError";
  }
}

export const canTransition = (from: OrderStatus, to: OrderStatus) => TRANSITIONS[from].includes(to);

export function assertTransition(from: OrderStatus, to: OrderStatus) {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}

export const isTerminal = (s: OrderStatus) => TRANSITIONS[s].length === 0;

export interface OrderTerms {
  side: Side;
  type: OrderType;
  triggerPrice: number;
  quantity: number;
  stopLoss: number;
  takeProfit: number;
}

/** True when the last price has reached the order's trigger. */
export function isTriggered(o: Pick<OrderTerms, "side" | "type" | "triggerPrice">, ltp: number) {
  const buying = o.side === "long";
  if (o.type === "limit") return buying ? ltp <= o.triggerPrice : ltp >= o.triggerPrice;
  return buying ? ltp >= o.triggerPrice : ltp <= o.triggerPrice;
}

/**
 * The price a triggered order fills at, before slippage. A limit order never
 * fills worse than its limit (a gap through it fills at the better market
 * price); a stop order becomes a market order and fills at the last price.
 */
export function fillReference(o: Pick<OrderTerms, "side" | "type" | "triggerPrice">, ltp: number) {
  if (o.type === "stop") return ltp;
  return o.side === "long" ? Math.min(ltp, o.triggerPrice) : Math.max(ltp, o.triggerPrice);
}

/** Checks an order against the current price before it is accepted. Returns a reason, or null. */
export function validateTerms(o: OrderTerms, ltp: number): string | null {
  if (!Number.isFinite(o.triggerPrice) || o.triggerPrice <= 0) return "triggerPrice must be a positive price.";
  if (!Number.isFinite(o.quantity) || o.quantity <= 0) return "Quantity must be greater than zero.";
  if (isTriggered(o, ltp)) {
    const would = o.type === "limit" ? (o.side === "long" ? "below" : "above") : o.side === "long" ? "above" : "below";
    return `A ${o.side} ${o.type} order needs its trigger ${would} the current price ₹${ltp.toFixed(2)}; this one would fill immediately. Use openPosition to trade now.`;
  }
  const t = o.triggerPrice;
  const ok = o.side === "long" ? o.stopLoss < t && o.takeProfit > t : o.stopLoss > t && o.takeProfit < t;
  if (!ok) return o.side === "long" ? "For a long order, stopLoss must be below the trigger price and takeProfit above it." : "For a short order, stopLoss must be above the trigger price and takeProfit below it.";
  return null;
}
