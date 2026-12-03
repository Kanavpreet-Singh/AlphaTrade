import { db } from "../db";
import { unrealised } from "./portfolio";

// Paper broker: fills at the latest quote. A live broker adapter (Kite Connect,
// Upstox, ...) would implement the same two functions.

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
  const inst = await db.instrument.findUniqueOrThrow({ where: { symbol: args.symbol } });
  const [pos] = await db.$transaction([
    db.position.create({
      data: {
        modelId: args.modelId,
        symbol: args.symbol,
        assetClass: inst.assetClass,
        side: args.side,
        qty: args.quantity,
        entryPrice: args.price,
        margin: args.margin,
        stopLoss: args.stopLoss,
        takeProfit: args.takeProfit,
      },
    }),
    db.agentModel.update({ where: { id: args.modelId }, data: { cash: { decrement: args.margin } } }),
  ]);
  return pos;
}

export async function closePosition(modelId: string, symbol: string, reason: string) {
  const pos = await db.position.findFirstOrThrow({ where: { modelId, symbol, status: "open" } });
  const quote = await db.quote.findUnique({ where: { symbol } });
  const exit = quote?.ltp ?? pos.entryPrice;
  const pnl = unrealised(pos, exit);
  const [closed] = await db.$transaction([
    db.position.update({
      where: { id: pos.id },
      data: { status: "closed", closedAt: new Date(), exitPrice: exit, pnl, closeReason: reason },
    }),
    db.agentModel.update({ where: { id: modelId }, data: { cash: { increment: pos.margin + pnl } } }),
  ]);
  return closed;
}

/** Close any position whose stop-loss or take-profit has been hit. */
export async function enforceStops() {
  const positions = await db.position.findMany({ where: { status: "open" } });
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
    const c = await closePosition(p.modelId, p.symbol, reason);
    // Record it in the decision log so it shows in the feed.
    const inv = await db.invocation.create({
      data: { modelId: p.modelId, latencyMs: 0, prompt: "Automatic exit by the risk manager.", response: `${reason} on ${p.symbol} at ₹${c.exitPrice!.toFixed(2)}.` },
    });
    await db.decision.create({
      data: {
        modelId: p.modelId,
        invocationId: inv.id,
        action: "close",
        symbol: p.symbol,
        side: p.side,
        qty: p.qty,
        price: c.exitPrice,
        pnl: c.pnl,
        reasoning: `${reason}. Closed automatically at ₹${c.exitPrice!.toFixed(2)}.`,
        risk: "approved",
      },
    });
    closed.push(`${p.modelId}:${p.symbol}`);
  }
  return closed;
}
