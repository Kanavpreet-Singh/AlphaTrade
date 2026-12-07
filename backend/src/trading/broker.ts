import { Prisma } from "../../generated/prisma/client";
import { db } from "../db";
import { publish } from "../lib/events";
import { child } from "../lib/logger";
import { ExecutionSimulator, sideFor } from "./execution";
import { unrealised } from "./portfolio";

// Paper broker: fills at the latest quote. Every write is atomic and guarded so
// it stays correct with many workers running in parallel:
//   - opening debits cash with `cash >= margin` in the WHERE clause, so cash
//     can never be double-spent (plus a CHECK cash >= 0 in the database)
//   - a partial unique index allows one open position per model and symbol
//   - closing flips status open→closed with `status = 'open'` in the WHERE
//     clause, so a stop-loss and a model close can't both settle the same position
//
// Fills are not at the bare last price: the ExecutionSimulator applies adverse
// slippage (half-spread + square-root impact) and Indian statutory charges (STT,
// exchange, SEBI, stamp duty, GST, brokerage). Entry charges are paid from cash
// on open; exit charges are deducted from the proceeds; Position.pnl is net.
// A live broker adapter (Kite, Upstox, ...) would implement the same functions.

const log = child("broker");

export class BrokerRejection extends Error {}

const execution = new ExecutionSimulator();

async function referenceQuote(symbol: string) {
  const q = await db.quote.findUnique({ where: { symbol }, select: { ltp: true, volume: true } });
  return q ? { ltp: q.ltp, dailyValue: q.volume * q.ltp } : null;
}

export async function openPosition(args: {
  modelId: string;
  symbol: string;
  side: "long" | "short";
  quantity: number;
  price: number;
  margin: number;
  stopLoss: number;
  takeProfit: number;
}) {
  const inst = await db.instrument.findUniqueOrThrow({ where: { symbol: args.symbol }, select: { assetClass: true } });
  const ref = await referenceQuote(args.symbol);
  const fill = execution.fill({
    assetClass: inst.assetClass,
    side: sideFor(args.side, "open"),
    price: args.price,
    quantity: args.quantity,
    dailyValue: ref?.dailyValue,
  });
  // Margin scales with the actual fill price; charges are paid on top.
  const margin = args.margin * (fill.price / args.price);
  const debit = margin + fill.fees.total;
  try {
    const pos = await db.$transaction(async (tx) => {
      const debited = await tx.agentModel.updateMany({
        where: { id: args.modelId, cash: { gte: debit } },
        data: { cash: { decrement: debit } },
      });
      if (debited.count === 0) throw new BrokerRejection(`Not enough cash for this position and its charges (₹${debit.toFixed(0)}).`);
      return tx.position.create({
        data: {
          modelId: args.modelId,
          symbol: args.symbol,
          assetClass: inst.assetClass,
          side: args.side,
          qty: args.quantity,
          entryPrice: fill.price,
          margin,
          entryFees: fill.fees.total,
          slippageCost: fill.slippageCost,
          stopLoss: args.stopLoss,
          takeProfit: args.takeProfit,
        },
      });
    });
    void publish({ type: "position", modelId: args.modelId, symbol: args.symbol, status: "open" });
    return pos;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new BrokerRejection(`You already hold ${args.symbol}.`);
    }
    throw e;
  }
}

/** Close at the latest price. Returns null if the position was already closed elsewhere. */
export async function closePosition(positionId: string, reason: string) {
  const pos = await db.position.findUnique({ where: { id: positionId } });
  if (!pos || pos.status !== "open") return null;
  const ref = await referenceQuote(pos.symbol);
  const fill = execution.fill({
    assetClass: pos.assetClass,
    side: sideFor(pos.side as "long" | "short", "close"),
    price: ref?.ltp ?? pos.entryPrice,
    quantity: pos.qty,
    dailyValue: ref?.dailyValue,
  });
  const gross = unrealised(pos, fill.price);
  const exitFees = fill.fees.total;
  const pnl = gross - pos.entryFees - exitFees; // net of all charges
  const closed = await db.$transaction(async (tx) => {
    const flipped = await tx.position.updateMany({
      where: { id: pos.id, status: "open" },
      data: {
        status: "closed",
        closedAt: new Date(),
        exitPrice: fill.price,
        exitFees,
        slippageCost: { increment: fill.slippageCost },
        pnl,
        closeReason: reason,
      },
    });
    if (flipped.count === 0) return null; // someone else closed it first
    // One atomic statement (no read-modify-write race with a concurrent open).
    // Entry charges were paid on open, so the credit is margin + gross P&L - exit charges.
    // A loss larger than the blocked margin is floored at zero cash (paper account).
    const credit = pos.margin + gross - exitFees;
    await tx.$executeRaw`UPDATE "AgentModel" SET "cash" = GREATEST(0, "cash" + ${credit}) WHERE "id" = ${pos.modelId}`;
    return tx.position.findUniqueOrThrow({ where: { id: pos.id } });
  });
  if (closed) void publish({ type: "position", modelId: pos.modelId, symbol: pos.symbol, status: "closed" });
  return closed;
}

export async function closeBySymbol(modelId: string, symbol: string, reason: string) {
  const pos = await db.position.findFirst({ where: { modelId, symbol, status: "open" } });
  return pos ? closePosition(pos.id, reason) : null;
}

/** Record an automatic exit in the decision log so it shows in the feed and Inspector. */
async function logAutoExit(p: { modelId: string; symbol: string; side: string; qty: number }, exitPrice: number, pnl: number, reason: string) {
  const inv = await db.invocation.create({
    data: { modelId: p.modelId, latencyMs: 0, prompt: "Automatic exit by the risk manager.", response: `${reason} on ${p.symbol} at ₹${exitPrice.toFixed(2)}.` },
  });
  await db.decision.create({
    data: {
      modelId: p.modelId, invocationId: inv.id, action: "close", symbol: p.symbol, side: p.side, qty: p.qty,
      price: exitPrice, pnl, reasoning: `${reason}. Closed automatically at ₹${exitPrice.toFixed(2)}.`, risk: "approved",
    },
  });
  void publish({ type: "decision", modelId: p.modelId, action: "close", symbol: p.symbol, risk: "approved" });
}

/** Close any position whose stop-loss or take-profit has been hit. */
export async function enforceStops() {
  const positions = await db.position.findMany({ where: { status: "open" } });
  if (!positions.length) return [];
  const quotes = await db.quote.findMany({ where: { symbol: { in: [...new Set(positions.map((p) => p.symbol))] } } });
  const ltp = new Map(quotes.map((q) => [q.symbol, q.ltp]));
  const closed: string[] = [];
  for (const p of positions) {
    const px = ltp.get(p.symbol);
    if (px == null) continue;
    const hitStop = p.side === "long" ? px <= p.stopLoss : px >= p.stopLoss;
    const hitTarget = p.side === "long" ? px >= p.takeProfit : px <= p.takeProfit;
    if (!hitStop && !hitTarget) continue;
    const reason = hitStop ? "Stop-loss hit" : "Take-profit hit";
    const c = await closePosition(p.id, reason);
    if (!c) continue;
    await logAutoExit(p, c.exitPrice!, c.pnl!, reason);
    closed.push(`${p.modelId}:${p.symbol}`);
  }
  if (closed.length) log.info({ closed }, "stops and targets enforced");
  return closed;
}

/** Square off derivatives on expiry day at 15:15 IST, as brokers do. */
export async function squareOffExpiring(now = new Date()) {
  const endOfDay = new Date(now.getTime() + 24 * 3600_000);
  const expiring = await db.instrument.findMany({ where: { expiry: { lte: endOfDay, gte: new Date(now.getTime() - 24 * 3600_000) } }, select: { symbol: true } });
  if (!expiring.length) return [];
  const positions = await db.position.findMany({ where: { status: "open", symbol: { in: expiring.map((e) => e.symbol) } } });
  const out: string[] = [];
  for (const p of positions) {
    const c = await closePosition(p.id, "Expiry square-off");
    if (!c) continue;
    await logAutoExit(p, c.exitPrice!, c.pnl!, "Expiry square-off");
    out.push(`${p.modelId}:${p.symbol}`);
  }
  return out;
}
