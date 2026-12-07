import { Prisma } from "../../../generated/prisma/client";
import { db } from "../../db";
import { publish } from "../../lib/events";
import { child } from "../../lib/logger";
import { BrokerRejection, openPosition } from "../broker";
import { checkOpen, loadRiskContext, riskEngine } from "../risk";
import { assertTransition, fillReference, isTriggered, validateTerms, type OrderStatus, type OrderTerms } from "./lifecycle";

const log = child("orders");

export interface PlaceOrderInput extends OrderTerms {
  modelId: string;
  symbol: string;
  validMinutes: number;
  reasoning: string;
}

export type PlaceResult = { ok: true; orderId: string; expiresAt: Date } | { ok: false; reason: string };

/**
 * Order management for resting entry orders. Every status change is a
 * compare-and-set (`UPDATE … WHERE status = <expected>`), so any number of
 * workers can process orders concurrently and each order fills at most once.
 */
export class OrderManager {
  constructor(
    private readonly maxWorkingPerModel = 5,
    private readonly maxValidityMinutes = 375, // one NSE session
  ) {}

  async place(input: PlaceOrderInput): Promise<PlaceResult> {
    const req = { modelId: input.modelId, symbol: input.symbol, side: input.side, quantity: input.quantity, stopLoss: input.stopLoss, takeProfit: input.takeProfit };
    const ctx = await loadRiskContext(req);
    const ltp = ctx.instrument?.quote?.ltp;

    // The same pre-trade rules as a market order, sized at the trigger price.
    // Bracket placement is checked against the trigger by validateTerms instead.
    const atTrigger = ctx.instrument?.quote ? { ...ctx, instrument: { ...ctx.instrument, quote: { ...ctx.instrument.quote, ltp: input.triggerPrice } } } : ctx;
    const risk = riskEngine.without("stop-and-target").evaluate(req, atTrigger);
    if (!risk.ok) return risk;
    const invalid = validateTerms(input, ltp!);
    if (invalid) return { ok: false, reason: invalid };

    const working = await db.order.count({ where: { modelId: input.modelId, status: { in: ["pending", "triggered"] } } });
    if (working >= this.maxWorkingPerModel) return { ok: false, reason: `You already have ${working} working orders; the limit is ${this.maxWorkingPerModel}. Cancel one first.` };

    const minutes = Math.min(Math.max(1, Math.round(input.validMinutes)), this.maxValidityMinutes);
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    try {
      const order = await db.order.create({
        data: {
          modelId: input.modelId,
          symbol: input.symbol,
          side: input.side,
          type: input.type,
          quantity: input.quantity,
          triggerPrice: input.triggerPrice,
          stopLoss: input.stopLoss,
          takeProfit: input.takeProfit,
          reasoning: input.reasoning,
          expiresAt,
        },
      });
      return { ok: true, orderId: order.id, expiresAt };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, reason: `You already have a working order in ${input.symbol}.` };
      throw e;
    }
  }

  /** Cancel the model's working order in a symbol. */
  async cancel(modelId: string, symbol: string): Promise<{ ok: true; orderId: string } | { ok: false; reason: string }> {
    const order = await db.order.findFirst({ where: { modelId, symbol, status: "pending" } });
    if (!order) return { ok: false, reason: `You have no pending order in ${symbol}.` };
    return (await this.transition(order.id, "pending", "cancelled", { statusReason: "Cancelled by model" })) ? { ok: true, orderId: order.id } : { ok: false, reason: `The ${symbol} order was already triggered or expired.` };
  }

  /** Expire stale orders and fill the ones whose trigger has been reached. Run after each price refresh. */
  async process(now = new Date()) {
    const expired = await db.order.updateMany({ where: { status: "pending", expiresAt: { lte: now } }, data: { status: "expired", statusReason: "Validity ran out" } });
    const pending = await db.order.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" } });
    if (!pending.length) return { expired: expired.count, filled: 0, rejected: 0 };
    const quotes = new Map((await db.quote.findMany({ where: { symbol: { in: [...new Set(pending.map((o) => o.symbol))] } } })).map((q) => [q.symbol, q.ltp]));

    let filled = 0;
    let rejected = 0;
    for (const o of pending) {
      const ltp = quotes.get(o.symbol);
      const terms = { side: o.side as "long" | "short", type: o.type as "limit" | "stop", triggerPrice: o.triggerPrice };
      if (ltp == null || !isTriggered(terms, ltp)) continue;
      if (!(await this.transition(o.id, "pending", "triggered"))) continue; // another worker has it

      const outcome = await this.fill(o, ltp, fillReference(terms, ltp));
      if (outcome.ok) filled++;
      else rejected++;
    }
    if (filled || rejected || expired.count) log.info({ filled, rejected, expired: expired.count }, "orders processed");
    return { expired: expired.count, filled, rejected };
  }

  private async fill(o: Prisma.OrderGetPayload<object>, ltp: number, refPrice: number) {
    const side = o.side as "long" | "short";
    const risk = await checkOpen({ modelId: o.modelId, symbol: o.symbol, side, quantity: o.quantity, stopLoss: o.stopLoss, takeProfit: o.takeProfit });
    let reason: string | null = risk.ok ? null : risk.reason;
    let position: Awaited<ReturnType<typeof openPosition>> | null = null;
    if (risk.ok) {
      try {
        position = await openPosition({ modelId: o.modelId, symbol: o.symbol, side, quantity: o.quantity, price: refPrice, margin: risk.margin * (refPrice / risk.price), stopLoss: o.stopLoss, takeProfit: o.takeProfit });
      } catch (e) {
        if (!(e instanceof BrokerRejection)) throw e;
        reason = e.message;
      }
    }

    if (position) {
      await this.transition(o.id, "triggered", "filled", { fillPrice: position.entryPrice, positionId: position.id });
      await this.record(o, { action: "open", risk: "approved", price: position.entryPrice, reasoning: `${cap(o.type)} order filled at ₹${position.entryPrice.toFixed(2)} (trigger ₹${o.triggerPrice}, last ₹${ltp.toFixed(2)}). ${o.reasoning}` });
      return { ok: true as const };
    }
    await this.transition(o.id, "triggered", "rejected", { statusReason: reason });
    await this.record(o, { action: "open", risk: "rejected", riskReason: reason ?? undefined, reasoning: `${cap(o.type)} order triggered at ₹${ltp.toFixed(2)} but was blocked. ${o.reasoning}` });
    return { ok: false as const };
  }

  /** Compare-and-set status change; false if the order wasn't in `from` any more. */
  private async transition(id: string, from: OrderStatus, to: OrderStatus, data: Partial<Prisma.OrderUpdateManyMutationInput> = {}) {
    assertTransition(from, to);
    const r = await db.order.updateMany({ where: { id, status: from }, data: { ...data, status: to } });
    return r.count === 1;
  }

  /** Put order fills in the decision feed and Inspector, like any other trade. */
  private async record(o: { modelId: string; symbol: string; side: string; quantity: number }, d: { action: string; risk: "approved" | "rejected"; riskReason?: string; price?: number; reasoning: string }) {
    const inv = await db.invocation.create({ data: { modelId: o.modelId, latencyMs: 0, prompt: "Resting order processed by the order manager.", response: d.reasoning } });
    await db.decision.create({
      data: { modelId: o.modelId, invocationId: inv.id, action: d.action, symbol: o.symbol, side: o.side, qty: o.quantity, price: d.price, reasoning: d.reasoning, risk: d.risk, riskReason: d.riskReason },
    });
    void publish({ type: "decision", modelId: o.modelId, action: d.action, symbol: o.symbol, risk: d.risk });
  }
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export const orders = new OrderManager();
