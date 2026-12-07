import type { Bar, InstrumentSpec, Signal, Strategy, StrategyContext } from "../types";

export interface SizingParams {
  /** Share of equity committed per position, in percent. */
  sizePct: number;
  stopPct: number;
  targetPct: number;
}

/**
 * Base for strategies that evaluate each instrument independently. Subclasses
 * implement `evaluate` for one symbol; sizing, stops and lot rounding live here.
 */
export abstract class PerSymbolStrategy<P extends SizingParams> implements Strategy {
  abstract readonly id: string;
  abstract readonly description: string;
  abstract readonly warmup: number;

  constructor(protected readonly params: P) {}

  protected abstract evaluate(bars: readonly Bar[], held: "long" | "short" | null): { action: "long" | "short" | "exit"; reason: string } | null;

  onBar(ctx: StrategyContext): Signal[] {
    const out: Signal[] = [];
    for (const inst of ctx.universe) {
      const bars = ctx.history(inst.symbol);
      if (bars.length < this.warmup) continue;
      const pos = ctx.position(inst.symbol);
      const d = this.evaluate(bars, pos?.side ?? null);
      if (!d) continue;
      if (d.action === "exit") {
        if (pos) out.push({ type: "close", symbol: inst.symbol, reason: d.reason });
      } else if (!pos) {
        const open = this.openSignal(inst, bars.at(-1)!.close, d.action, ctx.equity, d.reason);
        if (open) out.push(open);
      }
    }
    return out;
  }

  protected openSignal(inst: InstrumentSpec, price: number, side: "long" | "short", equity: number, reason: string): Signal | null {
    const { sizePct, stopPct, targetPct } = this.params;
    const perLot = price * inst.lotSize * inst.marginRate;
    const lots = Math.floor((equity * sizePct) / 100 / perLot);
    if (lots < 1) return null;
    const dir = side === "long" ? 1 : -1;
    return {
      type: "open",
      symbol: inst.symbol,
      side,
      quantity: lots * inst.lotSize,
      stopLoss: round2(price * (1 - (dir * stopPct) / 100)),
      takeProfit: round2(price * (1 + (dir * targetPct) / 100)),
      reason,
    };
  }
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
