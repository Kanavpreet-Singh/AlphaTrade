import { rsi } from "../../indicators";
import type { Bar } from "../types";
import { PerSymbolStrategy } from "./base";

export interface RsiReversionParams {
  period: number;
  oversold: number;
  exitAbove: number;
  sizePct: number;
  stopPct: number;
  targetPct: number;
}

/** Mean reversion: buy when RSI is oversold, sell once it recovers. */
export class RsiReversionStrategy extends PerSymbolStrategy<RsiReversionParams> {
  readonly id = "rsi-reversion";

  get description() {
    const p = this.params;
    return `Buy when RSI ${p.period} falls below ${p.oversold}, sell when it rises above ${p.exitAbove}. Size ${p.sizePct}% of equity, stop ${p.stopPct}%, target ${p.targetPct}%.`;
  }

  get warmup() {
    return this.params.period + 2;
  }

  protected evaluate(bars: readonly Bar[], held: "long" | "short" | null) {
    const r = rsi(bars.map((b) => b.close), this.params.period).at(-1);
    if (r == null) return null;
    if (held === "long" && r > this.params.exitAbove) return { action: "exit" as const, reason: `RSI recovered to ${r.toFixed(1)}.` };
    if (!held && r < this.params.oversold) return { action: "long" as const, reason: `RSI oversold at ${r.toFixed(1)}.` };
    return null;
  }
}
