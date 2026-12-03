import { config } from "../config";
import { db } from "../db";
import { usdInr } from "../market/data";
import { BASELINE_RULES, runBaseline } from "./baseline";
import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt";
import { anthropicAvailable, runClaude } from "./providers/anthropic";
import { openrouterAvailable, runOpenRouter } from "./providers/openrouter";
import { executeTool, recordInvocation, type ToolOutcome } from "./tools";

const MAX_ACTIONS = 2;
const running = new Set<string>();

export function providerAvailable(provider: string) {
  if (provider === "anthropic") return anthropicAvailable();
  if (provider === "openrouter") return openrouterAvailable();
  return provider === "baseline";
}

/** Run one decision cycle for a model and log everything it did. */
export async function runCycle(modelId: string) {
  if (running.has(modelId)) return { skipped: "already running" };
  running.add(modelId);
  const startedAt = new Date();
  const t0 = Date.now();
  const outcomes: ToolOutcome[] = [];

  // Shared executor: caps actions per cycle and records each outcome.
  const execute = async (name: string, input: unknown) => {
    const isAction = name === "openPosition" || name === "closePosition";
    if (isAction && outcomes.filter((o) => o.decision.action !== "hold").length >= MAX_ACTIONS) {
      const o: ToolOutcome = {
        name,
        args: input,
        result: `Rejected: at most ${MAX_ACTIONS} actions per cycle.`,
        risk: "rejected",
        riskReason: `At most ${MAX_ACTIONS} actions per cycle.`,
        decision: { action: name === "openPosition" ? "open" : "close", reasoning: "" },
      };
      outcomes.push(o);
      return o;
    }
    const o = await executeTool(modelId, name, input);
    outcomes.push(o);
    return o;
  };

  try {
    const model = await db.agentModel.findUniqueOrThrow({ where: { id: modelId } });
    if (model.provider === "baseline") {
      await runBaseline(modelId, execute);
      return await recordInvocation({
        modelId, startedAt, latencyMs: Date.now() - t0, inputTokens: 0, outputTokens: 0, costUsd: 0,
        prompt: BASELINE_RULES, response: outcomes.map((o) => o.decision.reasoning).join(" "), outcomes,
      });
    }

    const user = await buildUserPrompt(modelId);
    const prompt = `${SYSTEM_PROMPT}\n\n---\n\n${user}`;
    try {
      const run = model.provider === "anthropic" ? runClaude : runOpenRouter;
      const r = await run(model.modelId, SYSTEM_PROMPT, user, execute);
      if (outcomes.length === 0) outcomes.push(await executeTool(modelId, "hold", { reasoning: r.text || "Model did not call a tool." }));
      return await recordInvocation({
        modelId, startedAt, latencyMs: Date.now() - t0,
        inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd,
        prompt, response: r.text, stopReason: r.stopReason, outcomes,
      });
    } catch (e) {
      const msg = (e as Error).message;
      console.error(`[${modelId}] model call failed: ${msg}`);
      return await recordInvocation({
        modelId, startedAt, latencyMs: Date.now() - t0, inputTokens: 0, outputTokens: 0, costUsd: 0,
        prompt, response: "", error: msg, outcomes,
      });
    }
  } finally {
    running.delete(modelId);
  }
}

export async function costInr(usd: number) {
  return usd * (await usdInr(config.usdInrFallback));
}
