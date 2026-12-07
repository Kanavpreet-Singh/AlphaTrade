import { ema } from "../../indicators";
import type { Bar } from "../types";
import { PerSymbolStrategy } from "./base";

export interface EmaCrossoverParams {
  fast: number;
  slow: number;
  sizePct: number;
  stopPct: number;
  targetPct: number;
}

/** Long when the fast EMA crosses above the slow one; exit on the reverse cross. */
export class EmaCrossoverStrategy extends PerSymbolStrategy<EmaCrossoverParams> {
  readonly id = "ema-crossover";

  get description() {
    const p = this.params;
    return `Go long when EMA ${p.fast} crosses above EMA ${p.slow}, close on the reverse cross. Size ${p.sizePct}% of equity, stop ${p.stopPct}% below entry, target ${p.targetPct}% above.`;
  }

  get warmup() {
    return this.params.slow + 2;
  }

  protected evaluate(bars: readonly Bar[], held: "long" | "short" | null) {
    const closes = bars.map((b) => b.close);
    const f = ema(closes, this.params.fast);
    const s = ema(closes, this.params.slow);
    const n = closes.length - 1;
    const [f0, s0, f1, s1] = [f[n - 1], s[n - 1], f[n], s[n]];
    if (f0 == null || s0 == null || f1 == null || s1 == null) return null;
    const label = `EMA ${this.params.fast} (${f1.toFixed(2)}) crossed`;
    if (held === "long" && f0 >= s0 && f1 < s1) return { action: "exit" as const, reason: `${label} below EMA ${this.params.slow} (${s1.toFixed(2)}).` };
    if (!held && f0 <= s0 && f1 > s1) return { action: "long" as const, reason: `${label} above EMA ${this.params.slow} (${s1.toFixed(2)}).` };
    return null;
  }
}
