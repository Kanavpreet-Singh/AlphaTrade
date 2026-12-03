import { config } from "../config";
import { db } from "../db";
import { invalidate } from "../lib/cache";
import { publish } from "../lib/events";
import { withLock } from "../lib/lock";
import { child } from "../lib/logger";
import { agentCycles, agentLatency, llmCostUsd, toolCalls } from "../lib/metrics";
import { BASELINE_RULES, runBaseline } from "./baseline";
import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt";
import { anthropicAvailable, runClaude } from "./providers/anthropic";
import { openrouterAvailable, runOpenRouter } from "./providers/openrouter";
import { executeTool, recordInvocation, type ToolOutcome } from "./tools";

const log = child("runner");
const MAX_ACTIONS = 2;
// A cycle holds its model's lock for at most this long (model calls time out well before).
const LOCK_TTL_MS = 10 * 60_000;

export function providerAvailable(provider: string) {
  if (provider === "anthropic") return anthropicAvailable();
  if (provider === "openrouter") return openrouterAvailable();
  return provider === "baseline";
}

/**
 * Run one decision cycle for a model and log everything it did.
 * A Redis lock per model makes this safe to call from any number of workers:
 * a second concurrent call for the same model is skipped, not run twice.
 */
export async function runCycle(modelId: string) {
  const timer = agentLatency.startTimer({ model: modelId });
  const res = await withLock(`cycle:${modelId}`, LOCK_TTL_MS, () => cycle(modelId));
  timer();
  if (!res.ok) {
    agentCycles.inc({ model: modelId, outcome: "skipped" });
    return null;
  }
  const inv = res.value;
  agentCycles.inc({ model: modelId, outcome: inv.error ? "error" : "ok" });
  llmCostUsd.inc({ model: modelId }, inv.costUsd);
  await invalidate("leaderboard", "equity-curves");
  return inv;
}

async function cycle(modelId: string) {
  const startedAt = new Date();
  const t0 = Date.now();
  const outcomes: ToolOutcome[] = [];

  // Shared executor: caps actions per cycle and records each outcome.
  const execute = async (name: string, input: unknown) => {
    const isAction = name === "openPosition" || name === "closePosition";
    let o: ToolOutcome;
    if (isAction && outcomes.filter((x) => x.decision.action !== "hold").length >= MAX_ACTIONS) {
      o = {
        name,
        args: input,
        result: `Rejected: at most ${MAX_ACTIONS} actions per cycle.`,
        risk: "rejected",
        riskReason: `At most ${MAX_ACTIONS} actions per cycle.`,
        decision: { action: name === "openPosition" ? "open" : "close", reasoning: "" },
      };
    } else {
      o = await executeTool(modelId, name, input);
    }
    outcomes.push(o);
    toolCalls.inc({ model: modelId, tool: name, risk: o.risk });
    return o;
  };

  const model = await db.agentModel.findUniqueOrThrow({ where: { id: modelId } });
  let inv;
  if (model.provider === "baseline") {
    await runBaseline(modelId, execute);
    inv = await recordInvocation({
      modelId, startedAt, latencyMs: Date.now() - t0, inputTokens: 0, outputTokens: 0, costUsd: 0,
      prompt: BASELINE_RULES, response: outcomes.map((o) => o.decision.reasoning).join(" "), outcomes,
    });
  } else {
    const user = await buildUserPrompt(modelId);
    const prompt = `${SYSTEM_PROMPT}\n\n---\n\n${user}`;
    try {
      const run = model.provider === "anthropic" ? runClaude : runOpenRouter;
      const r = await run(model.modelId, SYSTEM_PROMPT, user, execute);
      if (outcomes.length === 0) outcomes.push(await executeTool(modelId, "hold", { reasoning: r.text || "Model did not call a tool." }));
      inv = await recordInvocation({
        modelId, startedAt, latencyMs: Date.now() - t0,
        inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd,
        prompt, response: r.text, stopReason: r.stopReason, outcomes,
      });
    } catch (e) {
      const msg = (e as Error).message;
      log.error({ modelId, err: msg }, "model call failed");
      inv = await recordInvocation({
        modelId, startedAt, latencyMs: Date.now() - t0, inputTokens: 0, outputTokens: 0, costUsd: 0,
        prompt, response: "", error: msg, outcomes,
      });
    }
  }

  for (const o of outcomes) {
    void publish({ type: "decision", modelId, action: o.decision.action, symbol: o.decision.symbol, risk: o.risk });
  }
  log.info({ modelId, actions: outcomes.map((o) => `${o.name}:${o.risk}`), ms: Date.now() - t0 }, "cycle done");
  return inv;
}

export async function costInr(usd: number) {
  const q = await db.quote.findUnique({ where: { symbol: "USDINR" } });
  return usd * (q?.ltp ?? config.usdInrFallback);
}
