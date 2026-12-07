import { defaultRules } from "./rules";
import type { OpenRequest, OrderMetrics, RiskContext, RiskResult, RiskRule } from "./types";

/** Notified of every rejection, e.g. to count rejections per rule in Prometheus. */
export type RejectionListener = (ruleId: string, req: OpenRequest) => void;

/**
 * Runs an ordered chain of risk rules against one order (chain of responsibility).
 * Pure and synchronous: the same engine instance serves live trading, the
 * backtester and the unit tests, so a rule behaves identically everywhere.
 */
export class RiskEngine {
  private readonly listeners: RejectionListener[] = [];

  constructor(private readonly rules: readonly RiskRule[] = defaultRules()) {
    const ids = new Set<string>();
    for (const r of rules) {
      if (ids.has(r.id)) throw new Error(`Duplicate risk rule id: ${r.id}`);
      ids.add(r.id);
    }
  }

  /** The rule ids in evaluation order (shown in docs and the settings page). */
  get ruleIds() {
    return this.rules.map((r) => r.id);
  }

  onRejection(listener: RejectionListener) {
    this.listeners.push(listener);
    return this;
  }

  /** A copy of this engine with extra rules appended (e.g. backtest-only rules). */
  with(...extra: RiskRule[]) {
    const next = new RiskEngine([...this.rules, ...extra]);
    for (const l of this.listeners) next.onRejection(l);
    return next;
  }

  /** A copy without the given rules (e.g. a backtest has no live market session). */
  without(...ids: string[]) {
    const next = new RiskEngine(this.rules.filter((r) => !ids.includes(r.id)));
    for (const l of this.listeners) next.onRejection(l);
    return next;
  }

  evaluate(req: OpenRequest, ctx: RiskContext): RiskResult {
    let metrics: OrderMetrics | null = null;
    for (const rule of this.rules) {
      if (rule.needsMetrics) metrics ??= RiskEngine.metrics(req, ctx);
      if (rule.needsMetrics && !metrics) continue; // no price: an earlier rule has already rejected
      const reason = rule.check(req, ctx, metrics);
      if (reason) {
        for (const l of this.listeners) l(rule.id, req);
        return { ok: false, reason, rule: rule.id };
      }
    }
    metrics ??= RiskEngine.metrics(req, ctx);
    if (!metrics) return { ok: false, reason: `No live price for ${req.symbol} yet.`, rule: "live-quote" };
    return { ok: true, price: metrics.price, margin: metrics.margin };
  }

  /** Price, notional and margin for the order, or null without an instrument quote. */
  static metrics(req: OpenRequest, ctx: RiskContext): OrderMetrics | null {
    const inst = ctx.instrument;
    if (!inst?.quote) return null;
    const price = inst.quote.ltp;
    const notional = price * req.quantity;
    const margin = notional * inst.marginRate;
    return {
      price,
      notional,
      margin,
      equityPct: ctx.account.equity > 0 ? (margin / ctx.account.equity) * 100 : Infinity,
      isLeveraged: inst.marginRate < 1,
    };
  }
}
