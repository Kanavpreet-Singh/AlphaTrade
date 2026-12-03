import Anthropic from "@anthropic-ai/sdk";
import { config } from "../../config";
import { TOOL_DEFS } from "../tools";
import type { AgentTurnResult, ToolExecutor } from "./types";

// Claude via the official Anthropic SDK. Manual tool loop so every model in the
// arena runs the same harness (same prompt, same tools, same risk checks).

// Bounded so a cycle always finishes inside its lock TTL (runner.ts): 4 turns x 2 attempts x 60 s.
const client = config.anthropicKey ? new Anthropic({ apiKey: config.anthropicKey, timeout: 60_000, maxRetries: 1 }) : null;

// Claude Opus 5.5 pricing, USD per million tokens.
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const MAX_TURNS = 4;

const tools: Anthropic.Beta.BetaTool[] = TOOL_DEFS.map((t, i) => ({
  name: t.name,
  description: t.description,
  input_schema: t.schema as unknown as Anthropic.Beta.BetaTool.InputSchema,
  strict: true,
  // Cache the tools + system prefix; it is identical every cycle.
  ...(i === TOOL_DEFS.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
}));

export const anthropicAvailable = () => client !== null;

export async function runClaude(modelId: string, system: string, user: string, execute: ToolExecutor): Promise<AgentTurnResult> {
  if (!client) throw new Error("ANTHROPIC_API_KEY is not set.");
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: user }];
  const usage = { input: 0, output: 0, cost: 0 };
  const texts: string[] = [];
  let stopReason: string | undefined;
  let calledTool = false;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await client.beta.messages.create({
      model: modelId,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      // If a safety classifier declines, re-run on Anthropic's recommended fallback model.
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools,
      tool_choice: { type: "auto" },
      messages,
    });

    const u = res.usage;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    usage.input += u.input_tokens + cacheRead + cacheWrite;
    usage.output += u.output_tokens;
    usage.cost +=
      (u.input_tokens * PRICE.input + cacheRead * PRICE.cacheRead + cacheWrite * PRICE.cacheWrite + u.output_tokens * PRICE.output) / 1e6;
    stopReason = res.stop_reason ?? undefined;

    for (const b of res.content) if (b.type === "text" && b.text.trim()) texts.push(b.text.trim());
    if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") break;

    const toolUses = res.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) {
      if (calledTool) break;
      // auto tool choice does not guarantee a call; nudge once.
      messages.push({ role: "assistant", content: res.content });
      messages.push({ role: "user", content: "Call exactly one of the tools now: openPosition, closePosition or hold." });
      continue;
    }

    calledTool = true;
    // Pass the full content back unchanged (thinking blocks included).
    messages.push({ role: "assistant", content: res.content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      const out = await execute(tu.name, tu.input);
      results.push({ type: "tool_result", tool_use_id: tu.id, content: out.result, is_error: out.risk === "rejected" });
    }
    messages.push({ role: "user", content: results });
    if (res.stop_reason !== "tool_use") break;
  }

  return { text: texts.join("\n\n"), inputTokens: usage.input, outputTokens: usage.output, costUsd: usage.cost, stopReason };
}
