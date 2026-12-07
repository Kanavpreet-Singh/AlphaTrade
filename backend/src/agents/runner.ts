import { db } from "../db";
import { invalidate } from "../lib/cache";
import { publish } from "../lib/events";
import { withLock } from "../lib/lock";
import { child } from "../lib/logger";
import { agentCycles, agentLatency, llmCostUsd, toolCalls } from "../lib/metrics";
import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt";
import { providers, type ProviderRegistry, type ToolExecutor } from "./providers";
import { executeTool, recordInvocation, type ToolOutcome } from "./tools";

const log = child("runner");

/** Tools that place or change orders, and the decision each records. Holds are not capped. */
const ACTION_BY_TOOL = { openPosition: "open", closePosition: "close", placeOrder: "order", cancelOrder: "cancel" } as const;
const isActionTool = (name: string): name is keyof typeof ACTION_BY_TOOL => name in ACTION_BY_TOOL;

export interface CycleRunnerOptions {
  /** Orders (open or close) a model may place in one cycle. */
  maxActions: number;
  /** A cycle holds its model's lock for at most this long (model calls time out well before). */
  lockTtlMs: number;
}

/**
 * Runs one decision cycle for a competitor and records everything it did.
 *
 * A Redis lock per competitor makes this safe to call from any number of
 * workers: a second concurrent call for the same competitor is skipped, not run
 * twice. The provider (Claude, OpenRouter, rule-based) is looked up in the
 * registry, so the runner has no provider-specific code.
 */
export class AgentCycleRunner {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly opts: CycleRunnerOptions = { maxActions: 2, lockTtlMs: 10 * 60_000 },
  ) {}

  async run(agentId: string) {
    const timer = agentLatency.startTimer({ model: agentId });
    const res = await withLock(`cycle:${agentId}`, this.opts.lockTtlMs, () => this.cycle(agentId));
    timer();
    if (!res.ok) {
      agentCycles.inc({ model: agentId, outcome: "skipped" });
      return null;
    }
    const inv = res.value;
    agentCycles.inc({ model: agentId, outcome: inv.error ? "error" : "ok" });
    llmCostUsd.inc({ model: agentId }, inv.costUsd);
    await invalidate("leaderboard", "equity-curves");
    return inv;
  }

  /** Caps orders per cycle and records each outcome. */
  private executor(agentId: string, outcomes: ToolOutcome[]): ToolExecutor {
    const { maxActions } = this.opts;
    return async (name, input) => {
      const actionsSoFar = outcomes.filter((x) => x.decision.action !== "hold").length;
      const o: ToolOutcome =
        isActionTool(name) && actionsSoFar >= maxActions
          ? {
              name,
              args: input,
              result: `Rejected: at most ${maxActions} actions per cycle.`,
              risk: "rejected",
              riskReason: `At most ${maxActions} actions per cycle.`,
              decision: { action: ACTION_BY_TOOL[name], reasoning: "" },
            }
          : await executeTool(agentId, name, input);
      outcomes.push(o);
      toolCalls.inc({ model: agentId, tool: name, risk: o.risk });
      return o;
    };
  }

  private async cycle(agentId: string) {
    const startedAt = new Date();
    const t0 = Date.now();
    const outcomes: ToolOutcome[] = [];
    const execute = this.executor(agentId, outcomes);

    const model = await db.agentModel.findUniqueOrThrow({ where: { id: agentId } });
    const provider = this.registry.get(model.provider);
    const user = provider.usesPrompt ? await buildUserPrompt(agentId) : "";
    const fullPrompt = `${SYSTEM_PROMPT}\n\n---\n\n${user}`;
    const base = { modelId: agentId, startedAt, outcomes };

    let inv;
    try {
      const r = await provider.decide({ agentId, apiModel: model.modelId, system: SYSTEM_PROMPT, user }, execute);
      if (outcomes.length === 0) outcomes.push(await executeTool(agentId, "hold", { reasoning: r.text || "Model did not call a tool." }));
      inv = await recordInvocation({
        ...base,
        latencyMs: Date.now() - t0,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        costUsd: r.costUsd,
        prompt: r.prompt ?? fullPrompt,
        response: r.text,
        stopReason: r.stopReason,
      });
    } catch (e) {
      const msg = (e as Error).message;
      log.error({ agentId, err: msg }, "model call failed");
      inv = await recordInvocation({
        ...base,
        latencyMs: Date.now() - t0,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        prompt: fullPrompt,
        response: "",
        error: msg,
      });
    }

    for (const o of outcomes) {
      void publish({ type: "decision", modelId: agentId, action: o.decision.action, symbol: o.decision.symbol, risk: o.risk });
    }
    log.info({ agentId, actions: outcomes.map((o) => `${o.name}:${o.risk}`), ms: Date.now() - t0 }, "cycle done");
    return inv;
  }
}

export const cycleRunner = new AgentCycleRunner(providers);

export const runCycle = (agentId: string) => cycleRunner.run(agentId);
export const providerAvailable = (provider: string) => providers.isAvailable(provider);
