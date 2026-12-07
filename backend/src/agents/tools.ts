import { z } from "zod";
import { db } from "../db";
import { BrokerRejection, closeBySymbol, openPosition } from "../trading/broker";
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
    action: "open" | "close" | "hold";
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

  if (name === "hold") {
    const p = HoldInput.safeParse(rawInput);
    const reasoning = p.success ? p.data.reasoning : "Held.";
    return { name, args: rawInput, result: "No action taken.", risk: "approved", decision: { action: "hold", reasoning } };
  }

  return reject(`Unknown tool ${name}. Use openPosition, closePosition or hold.`, { action: "hold", reasoning: "" });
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
