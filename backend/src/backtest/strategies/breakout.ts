import type { Bar } from "../types";
import { PerSymbolStrategy } from "./base";

export interface BreakoutParams {
  entryLookback: number;
  exitLookback: number;
  allowShort: boolean;
  sizePct: number;
  stopPct: number;
  targetPct: number;
}

/** Donchian channel breakout (trend following, in the style of the Turtle rules). */
export class DonchianBreakoutStrategy extends PerSymbolStrategy<BreakoutParams> {
  readonly id = "donchian-breakout";

  get description() {
    const p = this.params;
    return `Enter on a close beyond the ${p.entryLookback}-bar high${p.allowShort ? " or low" : ""}; exit on a close beyond the opposite ${p.exitLookback}-bar extreme.`;
  }

  get warmup() {
    return Math.max(this.params.entryLookback, this.params.exitLookback) + 1;
  }

  protected evaluate(bars: readonly Bar[], held: "long" | "short" | null) {
    const last = bars.at(-1)!;
    const prior = (n: number) => bars.slice(-n - 1, -1);
    const hi = (n: number) => Math.max(...prior(n).map((b) => b.high));
    const lo = (n: number) => Math.min(...prior(n).map((b) => b.low));
    const { entryLookback: e, exitLookback: x } = this.params;
    if (held === "long" && last.close < lo(x)) return { action: "exit" as const, reason: `Close ${last.close} broke the ${x}-bar low.` };
    if (held === "short" && last.close > hi(x)) return { action: "exit" as const, reason: `Close ${last.close} broke the ${x}-bar high.` };
    if (!held && last.close > hi(e)) return { action: "long" as const, reason: `Close ${last.close} broke out above the ${e}-bar high.` };
    if (!held && this.params.allowShort && last.close < lo(e)) return { action: "short" as const, reason: `Close ${last.close} broke down below the ${e}-bar low.` };
    return null;
  }
}
