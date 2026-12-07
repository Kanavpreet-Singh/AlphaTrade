import { db } from "../db";
import { ema } from "../indicators";
import { getCandles } from "../market/data";
import { accountState } from "../trading/portfolio";
import type { ToolExecutor } from "./providers/types";
import type { ToolOutcome } from "./tools";

// Rule-based benchmark: EMA 20/50 crossover on 5-minute bars, long only.
// Exit on the reverse cross; size 10% of equity; 2% stop, 4% target.

export const BASELINE_RULES =
  "Rule-based baseline: for each watchlist stock and ETF, go long when EMA 20 crosses above EMA 50 on 5-minute bars, close on the reverse cross. Size 10% of equity, stop 2% below entry, target 4% above. At most one action per cycle.";

export async function runBaseline(modelId: string, execute: ToolExecutor): Promise<ToolOutcome[]> {
  const acct = await accountState(modelId);
  const held = new Set(acct.positions.map((p) => p.symbol));
  const watch = await db.instrument.findMany({
    where: { onWatchlist: true, assetClass: { in: ["equity", "etf"] } },
    include: { quote: true },
  });

  for (const inst of watch) {
    const closes = (await getCandles(inst.symbol, "5m", 120)).map((c) => c.close);
    if (closes.length < 52 || !inst.quote) continue;
    const e20 = ema(closes, 20);
    const e50 = ema(closes, 50);
    const n = closes.length - 1;
    const [a0, b0, a1, b1] = [e20[n - 1]!, e50[n - 1]!, e20[n]!, e50[n]!];
    const crossUp = a0 <= b0 && a1 > b1;
    const crossDown = a0 >= b0 && a1 < b1;

    if (held.has(inst.symbol) && crossDown) {
      return [await execute("closePosition", { symbol: inst.symbol, reasoning: `EMA 20 (${a1.toFixed(2)}) crossed below EMA 50 (${b1.toFixed(2)}).` })];
    }
    if (!held.has(inst.symbol) && crossUp) {
      const px = inst.quote.ltp;
      const qty = Math.max(1, Math.floor((acct.equity * 0.1) / px));
      return [
        await execute("openPosition", {
          symbol: inst.symbol,
          side: "long",
          quantity: qty,
          stopLoss: +(px * 0.98).toFixed(2),
          takeProfit: +(px * 1.04).toFixed(2),
          reasoning: `EMA 20 (${a1.toFixed(2)}) crossed above EMA 50 (${b1.toFixed(2)}).`,
        }),
      ];
    }
  }
  return [await execute("hold", { reasoning: "No EMA 20/50 crossover on the watchlist this bar." })];
}
