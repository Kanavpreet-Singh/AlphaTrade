import { config } from "../../config";
import { TOOL_DEFS } from "../tools";
import type { AgentTurnResult, ToolExecutor } from "./types";

// DeepSeek, Qwen and Gemini through OpenRouter's chat completions API, with the
// same tools and loop shape as the Claude adapter.

const URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_TURNS = 4;

type Msg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

const tools = TOOL_DEFS.map((t) => ({
  type: "function" as const,
  function: { name: t.name, description: t.description, parameters: t.schema },
}));

export const openrouterAvailable = () => Boolean(config.openrouterKey);

export async function runOpenRouter(modelId: string, system: string, user: string, execute: ToolExecutor): Promise<AgentTurnResult> {
  if (!config.openrouterKey) throw new Error("OPENROUTER_API_KEY is not set.");
  const messages: Msg[] = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
  const usage = { input: 0, output: 0, cost: 0 };
  const texts: string[] = [];
  let stopReason: string | undefined;
  let calledTool = false;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await fetch(URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.openrouterKey}`,
        "Content-Type": "application/json",
        "X-Title": "AlphaTrade",
      },
      body: JSON.stringify({ model: modelId, messages, tools, tool_choice: "auto", usage: { include: true } }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as {
      choices?: { finish_reason?: string; message: { content: string | null; tool_calls?: ToolCall[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      error?: { message: string };
    };
    if (body.error) throw new Error(`OpenRouter: ${body.error.message}`);
    const choice = body.choices?.[0];
    if (!choice) throw new Error("OpenRouter returned no choices.");

    usage.input += body.usage?.prompt_tokens ?? 0;
    usage.output += body.usage?.completion_tokens ?? 0;
    usage.cost += body.usage?.cost ?? 0;
    stopReason = choice.finish_reason;
    if (choice.message.content?.trim()) texts.push(choice.message.content.trim());

    const calls = choice.message.tool_calls ?? [];
    if (calls.length === 0) {
      if (calledTool) break;
      messages.push({ role: "assistant", content: choice.message.content ?? "" });
      messages.push({ role: "user", content: "Call exactly one of the tools now: openPosition, closePosition or hold." });
      continue;
    }

    calledTool = true;
    messages.push({ role: "assistant", content: choice.message.content, tool_calls: calls });
    for (const c of calls) {
      let input: unknown;
      try {
        input = JSON.parse(c.function.arguments || "{}");
      } catch {
        messages.push({ role: "tool", tool_call_id: c.id, content: "Rejected: arguments were not valid JSON." });
        continue;
      }
      const out = await execute(c.function.name, input);
      messages.push({ role: "tool", tool_call_id: c.id, content: out.result });
    }
    if (choice.finish_reason !== "tool_calls") break;
  }

  return { text: texts.join("\n\n"), inputTokens: usage.input, outputTokens: usage.output, costUsd: usage.cost, stopReason };
}
