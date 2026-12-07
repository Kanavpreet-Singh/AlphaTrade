import { z } from "zod";
import type { Strategy } from "../types";
import { DonchianBreakoutStrategy } from "./breakout";
import { BuyAndHoldStrategy } from "./buy-and-hold";
import { EmaCrossoverStrategy } from "./ema-crossover";
import { RsiReversionStrategy } from "./rsi-reversion";

export { EmaCrossoverStrategy, RsiReversionStrategy, DonchianBreakoutStrategy, BuyAndHoldStrategy };

const sizing = {
  sizePct: z.number().min(1).max(100).default(10),
  stopPct: z.number().min(0.1).max(50).default(2),
  targetPct: z.number().min(0.1).max(200).default(4),
};

interface StrategyDefinition<S extends z.ZodType> {
  id: string;
  name: string;
  params: S;
  create(params: z.infer<S>): Strategy;
}

const define = <S extends z.ZodType>(d: StrategyDefinition<S>) => d;

/**
 * Every strategy the backtester (and the live baseline) can run, with a
 * validated parameter schema. Adding one is a class plus an entry here.
 */
export const STRATEGIES = [
  define({
    id: "ema-crossover",
    name: "EMA crossover",
    params: z
      .object({ fast: z.number().int().min(2).max(200).default(20), slow: z.number().int().min(3).max(400).default(50), ...sizing })
      .refine((p) => p.fast < p.slow, "fast must be shorter than slow"),
    create: (p) => new EmaCrossoverStrategy(p),
  }),
  define({
    id: "rsi-reversion",
    name: "RSI mean reversion",
    params: z.object({
      period: z.number().int().min(2).max(100).default(14),
      oversold: z.number().min(1).max(50).default(30),
      exitAbove: z.number().min(30).max(99).default(55),
      ...sizing,
      stopPct: sizing.stopPct.default(5),
      targetPct: sizing.targetPct.default(8),
    }),
    create: (p) => new RsiReversionStrategy(p),
  }),
  define({
    id: "donchian-breakout",
    name: "Donchian breakout",
    params: z.object({
      entryLookback: z.number().int().min(2).max(250).default(20),
      exitLookback: z.number().int().min(2).max(250).default(10),
      allowShort: z.boolean().default(false),
      ...sizing,
      stopPct: sizing.stopPct.default(4),
      targetPct: sizing.targetPct.default(12),
    }),
    create: (p) => new DonchianBreakoutStrategy(p),
  }),
  define({
    id: "buy-and-hold",
    name: "Buy and hold",
    params: z.object({ sizePct: z.number().min(1).max(100).default(95) }),
    create: (p) => new BuyAndHoldStrategy(p),
  }),
] as const;

export type StrategyId = (typeof STRATEGIES)[number]["id"];
export const STRATEGY_IDS = STRATEGIES.map((s) => s.id) as [StrategyId, ...StrategyId[]];

export class UnknownStrategyError extends Error {}

/** Build a strategy from its id and raw (unvalidated) parameters. Throws a ZodError on bad params. */
export function createStrategy(id: string, rawParams: unknown = {}): { strategy: Strategy; params: Record<string, unknown> } {
  const def = STRATEGIES.find((s) => s.id === id);
  if (!def) throw new UnknownStrategyError(`Unknown strategy "${id}". Available: ${STRATEGY_IDS.join(", ")}.`);
  const params = (def.params as z.ZodType).parse(rawParams ?? {}) as Record<string, unknown>;
  return { strategy: (def.create as (p: unknown) => Strategy)(params), params };
}

export function describeStrategies() {
  return STRATEGIES.map((s) => ({ id: s.id, name: s.name, description: s.create((s.params as z.ZodType).parse({}) as never).description, defaults: (s.params as z.ZodType).parse({}) }));
}
