import type { Signal, Strategy, StrategyContext } from "../types";
import { round2 } from "./base";

export interface BuyAndHoldParams {
  sizePct: number;
}

/** Buys every instrument once, in equal weight, and holds: the passive benchmark. */
export class BuyAndHoldStrategy implements Strategy {
  readonly id = "buy-and-hold";
  readonly warmup = 1;

  constructor(private readonly params: BuyAndHoldParams) {}

  get description() {
    return `Buy every instrument once with ${this.params.sizePct}% of equity split equally, and hold.`;
  }

  onBar(ctx: StrategyContext): Signal[] {
    const per = (ctx.equity * this.params.sizePct) / 100 / Math.max(1, ctx.universe.length);
    const out: Signal[] = [];
    for (const inst of ctx.universe) {
      const last = ctx.history(inst.symbol).at(-1);
      if (!last || ctx.position(inst.symbol)) continue;
      const lots = Math.floor(per / (last.close * inst.lotSize * inst.marginRate));
      if (lots < 1) continue;
      // Wide brackets: a passive holding should not be stopped out.
      out.push({ type: "open", symbol: inst.symbol, side: "long", quantity: lots * inst.lotSize, stopLoss: round2(last.close * 0.01), takeProfit: round2(last.close * 100), reason: "Initial allocation." });
    }
    return out;
  }
}
