import { db } from "../../db";
import { EmaCrossoverStrategy } from "../../backtest/strategies";
import type { Bar, Strategy, StrategyContext } from "../../backtest/types";
import { getCandles } from "../../market/data";
import { accountState } from "../../trading/portfolio";
import type { ToolOutcome } from "../tools";
import type { AgentProvider, AgentTurnResult, DecisionRequest, ToolExecutor } from "./types";

/**
 * Runs a backtestable Strategy as a live competitor (adapter pattern). The
 * strategy sees the same kind of context it sees in a backtest, built from the
 * database, and its signals become ordinary tool calls, so they go through the
 * same risk manager and broker as the LLMs. One code path for live and
 * simulated trading means the backtest of the baseline is the baseline.
 */
export class RuleBasedProvider implements AgentProvider {
  readonly id = "baseline" as const;
  readonly usesPrompt = false;

  constructor(
    private readonly strategy: Strategy = new EmaCrossoverStrategy({ fast: 20, slow: 50, sizePct: 10, stopPct: 2, targetPct: 4 }),
    private readonly interval: "5m" | "1d" = "5m",
    /** At most this many orders per cycle; the first signals win. */
    private readonly maxActions = 1,
  ) {}

  isAvailable() {
    return true;
  }

  async decide(req: DecisionRequest, execute: ToolExecutor): Promise<AgentTurnResult> {
    const ctx = await this.liveContext(req.agentId);
    const signals = this.strategy.onBar(ctx).slice(0, this.maxActions);
    const outcomes: ToolOutcome[] = [];
    for (const s of signals) {
      outcomes.push(
        s.type === "close"
          ? await execute("closePosition", { symbol: s.symbol, reasoning: s.reason })
          : await execute("openPosition", { symbol: s.symbol, side: s.side, quantity: s.quantity, stopLoss: s.stopLoss, takeProfit: s.takeProfit, reasoning: s.reason }),
      );
    }
    if (!outcomes.length) outcomes.push(await execute("hold", { reasoning: "No signal on the watchlist this bar." }));
    return {
      text: outcomes.map((o) => o.decision.reasoning).join(" "),
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      prompt: `Rule-based strategy "${this.strategy.id}" on ${this.interval} bars, equities and ETFs on the watchlist: ${this.strategy.description}`,
    };
  }

  private async liveContext(agentId: string): Promise<StrategyContext> {
    const [acct, watch] = await Promise.all([
      accountState(agentId),
      db.instrument.findMany({
        where: { onWatchlist: true, assetClass: { in: ["equity", "etf"] } },
        select: { symbol: true, assetClass: true, lotSize: true, marginRate: true },
        orderBy: { symbol: "asc" },
      }),
    ]);
    const lookback = Math.max(this.strategy.warmup * 2, 120);
    const history = new Map<string, Bar[]>(await Promise.all(watch.map(async (i) => [i.symbol, await getCandles(i.symbol, this.interval, lookback)] as const)));
    const positions = new Map(acct.positions.map((p) => [p.symbol, { ...p, side: p.side as "long" | "short" }]));
    return {
      time: new Date(),
      universe: watch,
      history: (s) => history.get(s) ?? [],
      position: (s) => positions.get(s),
      equity: acct.equity,
      cash: acct.cash,
    };
  }
}
