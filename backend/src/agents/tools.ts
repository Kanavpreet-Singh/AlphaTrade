import { z } from "zod";
import { db } from "../db";
import { BrokerRejection, closeBySymbol, openPosition } from "../trading/broker";
import { orders } from "../trading/orders/manager";
import { checkClose, checkOpen } from "../trading/risk";

// The three actions a model can take. Definitions are provider-neutral JSON
// Schema; each provider adapter wraps them in its own format.

export const OpenInput = z.object({
  symbol: z.string(),
  side: z.enum(["long", "short"]),
  quantity: z.number(),
  stopLoss: z.number(),
  takeProfit: z.number(),
  reasoning: z.string(),
});
export const CloseInput = z.object({ symbol: z.string(), reasoning: z.string() });
export const HoldInput = z.object({ reasoning: z.string() });
export const PlaceOrderInput = z.object({
  symbol: z.string(),
  side: z.enum(["long", "short"]),
  type: z.enum(["limit", "stop"]),
  triggerPrice: z.number(),
  quantity: z.number(),
  stopLoss: z.number(),
  takeProfit: z.number(),
  validMinutes: z.number(),
  reasoning: z.string(),
});
export const CancelOrderInput = z.object({ symbol: z.string(), reasoning: z.string() });

export const TOOL_DEFS = [
  {
    name: "openPosition",
    description:
      "Open a new long or short position at the current market price. Call this when the data gives a clear entry with a defined stop-loss and take-profit. Quantity must be a whole multiple of the instrument's lot size.",
    schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Instrument symbol exactly as listed in the market snapshot, e.g. RELIANCE" },
        side: { type: "string", enum: ["long", "short"] },
        quantity: { type: "number", description: "Number of shares or units" },
        stopLoss: { type: "number", description: "Price at which the position is closed to limit the loss" },
        takeProfit: { type: "number", description: "Price at which the position is closed to book the gain" },
        reasoning: { type: "string", description: "One to three sentences on why, citing the indicators" },
      },
      required: ["symbol", "side", "quantity", "stopLoss", "takeProfit", "reasoning"],
      additionalProperties: false,
    },
  },
  {
    name: "closePosition",
    description: "Close one of your open positions at the current market price. Call this when the reason you entered no longer holds or the target is reached.",
    schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Symbol of the open position to close" },
        reasoning: { type: "string", description: "One to three sentences on why" },
      },
      required: ["symbol", "reasoning"],
      additionalProperties: false,
    },
  },
  {
    name: "placeOrder",
    description:
      "Place a resting entry order that waits for a price. type 'limit' enters at a better price than now (a long below the current price, a short above it); type 'stop' enters on a breakout (a long above the current price, a short below it). When the trigger is reached the order passes the same risk checks as openPosition and fills; otherwise it expires after validMinutes. At most one working order per symbol.",
    schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Instrument symbol exactly as listed in the market snapshot" },
        side: { type: "string", enum: ["long", "short"] },
        type: { type: "string", enum: ["limit", "stop"] },
        triggerPrice: { type: "number", description: "Price at which the order triggers" },
        quantity: { type: "number", description: "Number of shares or units, a multiple of the lot size" },
        stopLoss: { type: "number", description: "Stop-loss for the position once filled, on the losing side of triggerPrice" },
        takeProfit: { type: "number", description: "Target for the position once filled, on the winning side of triggerPrice" },
        validMinutes: { type: "number", description: "Minutes the order stays working, 1 to 375" },
        reasoning: { type: "string", description: "One to three sentences on why, citing the indicators" },
      },
      required: ["symbol", "side", "type", "triggerPrice", "quantity", "stopLoss", "takeProfit", "validMinutes", "reasoning"],
      additionalProperties: false,
    },
  },
  {
    name: "cancelOrder",
    description: "Cancel your pending order in a symbol.",
    schema: {
      type: "object",
      properties: {
        symbol: { type: "string", description: "Symbol of the pending order" },
        reasoning: { type: "string", description: "One sentence on why" },
      },
      required: ["symbol", "reasoning"],
      additionalProperties: false,
    },
  },
  {
    name: "hold",
    description: "Take no action this cycle. Call this when no setup is clear enough to trade and no open position needs closing.",
    schema: {
      type: "object",
      properties: { reasoning: { type: "string", description: "One or two sentences on why you are waiting" } },
      required: ["reasoning"],
      additionalProperties: false,
    },
  },
] as const;

export type ToolName = (typeof TOOL_DEFS)[number]["name"];

export interface ToolOutcome {
  name: string;
  args: unknown;
  result: string;
  risk: "approved" | "rejected";
  riskReason?: string;
  decision: {
    action: "open" | "close" | "hold" | "order" | "cancel";
    symbol?: string;
    side?: string;
    qty?: number;
    price?: number;
    pnl?: number;
    reasoning: string;
  };
}

/** Validate, risk-check and execute one tool call. Never throws for model mistakes. */
export async function executeTool(modelId: string, name: string, rawInput: unknown): Promise<ToolOutcome> {
  const reject = (reason: string, decision: ToolOutcome["decision"]): ToolOutcome => ({
    name,
    args: rawInput,
    result: `Rejected: ${reason}`,
    risk: "rejected",
    riskReason: reason,
    decision,
  });

  if (name === "openPosition") {
    const p = OpenInput.safeParse(rawInput);
    if (!p.success) return reject(`Invalid arguments: ${p.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, { action: "open", reasoning: "" });
    const a = { ...p.data, symbol: p.data.symbol.trim().toUpperCase() };
    const d = { action: "open" as const, symbol: a.symbol, side: a.side, qty: a.quantity, reasoning: a.reasoning };
    const risk = await checkOpen({ modelId, ...a });
    if (!risk.ok) return reject(risk.reason, d);
    let pos;
    try {
      pos = await openPosition({ modelId, ...a, price: risk.price, margin: risk.margin });
    } catch (e) {
      // Lost a race (e.g. cash spent by a concurrent order): report it like any risk rejection.
      if (e instanceof BrokerRejection) return reject(e.message, d);
      throw e;
    }
    return {
      name,
      args: a,
      result: `Filled: ${a.side} ${a.quantity} ${a.symbol} @ ₹${pos.entryPrice.toFixed(2)} (paper, after slippage). Charges ₹${pos.entryFees.toFixed(2)}. Stop ₹${a.stopLoss}, target ₹${a.takeProfit}.`,
      risk: "approved",
      decision: { ...d, price: pos.entryPrice },
    };
  }

  if (name === "closePosition") {
    const p = CloseInput.safeParse(rawInput);
    if (!p.success) return reject(`Invalid arguments: ${p.error.issues.map((i) => i.message).join("; ")}`, { action: "close", reasoning: "" });
    const symbol = p.data.symbol.trim().toUpperCase();
    const d = { action: "close" as const, symbol, reasoning: p.data.reasoning };
    const risk = await checkClose(modelId, symbol);
    if (!risk.ok) return reject(risk.reason, d);
    const c = await closeBySymbol(modelId, symbol, "Closed by model");
    if (!c) return reject(`${symbol} was already closed (stop-loss or target hit).`, d);
    return {
      name,
      args: { symbol, reasoning: p.data.reasoning },
      result: `Closed ${c.qty} ${symbol} @ ₹${c.exitPrice!.toFixed(2)}. Realised P&L ₹${c.pnl!.toFixed(2)} after ₹${(c.entryFees + (c.exitFees ?? 0)).toFixed(2)} in charges.`,
      risk: "approved",
      decision: { ...d, side: c.side, qty: c.qty, price: c.exitPrice!, pnl: c.pnl! },
    };
  }

  if (name === "placeOrder") {
    const p = PlaceOrderInput.safeParse(rawInput);
    if (!p.success) return reject(`Invalid arguments: ${p.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, { action: "order", reasoning: "" });
    const a = { ...p.data, symbol: p.data.symbol.trim().toUpperCase() };
    const d = { action: "order" as const, symbol: a.symbol, side: a.side, qty: a.quantity, price: a.triggerPrice, reasoning: a.reasoning };
    const r = await orders.place({ modelId, ...a });
    if (!r.ok) return reject(r.reason, d);
    return {
      name,
      args: a,
      result: `Order placed: ${a.type} ${a.side} ${a.quantity} ${a.symbol} at ₹${a.triggerPrice}, working until ${r.expiresAt.toISOString().slice(11, 16)} UTC. It fills only if the price reaches the trigger and the risk checks pass then.`,
      risk: "approved",
      decision: d,
    };
  }

  if (name === "cancelOrder") {
    const p = CancelOrderInput.safeParse(rawInput);
    if (!p.success) return reject(`Invalid arguments: ${p.error.issues.map((i) => i.message).join("; ")}`, { action: "cancel", reasoning: "" });
    const symbol = p.data.symbol.trim().toUpperCase();
    const d = { action: "cancel" as const, symbol, reasoning: p.data.reasoning };
    const r = await orders.cancel(modelId, symbol);
    if (!r.ok) return reject(r.reason, d);
    return { name, args: { symbol, reasoning: p.data.reasoning }, result: `Cancelled your pending order in ${symbol}.`, risk: "approved", decision: d };
  }

  if (name === "hold") {
    const p = HoldInput.safeParse(rawInput);
    const reasoning = p.success ? p.data.reasoning : "Held.";
    return { name, args: rawInput, result: "No action taken.", risk: "approved", decision: { action: "hold", reasoning } };
  }

  return reject(`Unknown tool ${name}. Use openPosition, closePosition, placeOrder, cancelOrder or hold.`, { action: "hold", reasoning: "" });
}

/** Persist the outcome of one model call. */
export async function recordInvocation(args: {
  modelId: string;
  startedAt: Date;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  prompt: string;
  response: string;
  stopReason?: string;
  error?: string;
  outcomes: ToolOutcome[];
}) {
  return db.invocation.create({
    data: {
      modelId: args.modelId,
      at: args.startedAt,
      latencyMs: args.latencyMs,
      inputTokens: args.inputTokens,
      outputTokens: args.outputTokens,
      costUsd: args.costUsd,
      prompt: args.prompt,
      response: args.response,
      stopReason: args.stopReason,
      error: args.error,
      toolCalls: {
        create: args.outcomes.map((o) => ({
          name: o.name,
          args: (o.args ?? {}) as object,
          result: o.result,
          risk: o.risk,
          riskReason: o.riskReason,
        })),
      },
      decisions: {
        create: args.outcomes.map((o) => ({
          modelId: args.modelId,
          at: args.startedAt,
          action: o.decision.action,
          symbol: o.decision.symbol,
          side: o.decision.side,
          qty: o.decision.qty,
          price: o.decision.price,
          pnl: o.decision.pnl,
          reasoning: o.decision.reasoning || args.response.slice(0, 500),
          risk: o.risk,
          riskReason: o.riskReason,
        })),
      },
    },
  });
}
