import { TOOL_DEFS } from "../tools";
import { ToolCallingProvider, type ModelTurn, type ToolResult } from "./tool-calling";

// DeepSeek, Qwen and Gemini through OpenRouter's OpenAI-compatible chat
// completions API, run through the same loop as Claude.

type WireToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: WireToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

type CompletionResponse = {
  choices?: { finish_reason?: string; message: { content: string | null; tool_calls?: WireToolCall[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message: string };
};

export class OpenRouterError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "OpenRouterError";
  }
}

export class OpenRouterProvider extends ToolCallingProvider<Message> {
  readonly id = "openrouter" as const;
  private static readonly URL = "https://openrouter.ai/api/v1/chat/completions";
  private readonly tools = TOOL_DEFS.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.schema },
  }));

  constructor(private readonly apiKey: string, private readonly fetchImpl: typeof fetch = fetch) {
    super();
  }

  isAvailable() {
    return Boolean(this.apiKey);
  }

  protected initialMessages(system: string, user: string): Message[] {
    return [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
  }

  protected userText(text: string): Message {
    return { role: "user", content: text };
  }

  protected toolResultMessages(results: ToolResult[]): Message[] {
    return results.map((r) => ({ role: "tool" as const, tool_call_id: r.call.id, content: r.content }));
  }

  protected isProviderFailure(err: unknown) {
    if (!(err instanceof OpenRouterError)) return true; // network errors, timeouts
    return err.status === 429 || err.status >= 500;
  }

  protected async complete(apiModel: string, _system: string, messages: Message[]): Promise<ModelTurn<Message>> {
    const res = await this.fetchImpl(OpenRouterProvider.URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json", "X-Title": "AlphaTrade" },
      body: JSON.stringify({ model: apiModel, messages, tools: this.tools, tool_choice: "auto", usage: { include: true } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new OpenRouterError(res.status, `OpenRouter ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as CompletionResponse;
    if (body.error) throw new OpenRouterError(502, `OpenRouter: ${body.error.message}`);
    const choice = body.choices?.[0];
    if (!choice) throw new OpenRouterError(502, "OpenRouter returned no choices.");

    const calls = choice.message.tool_calls ?? [];
    return {
      assistant: calls.length
        ? { role: "assistant", content: choice.message.content, tool_calls: calls }
        : { role: "assistant", content: choice.message.content ?? "" },
      text: choice.message.content ?? "",
      toolCalls: calls.map((c) => {
        try {
          return { id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments || "{}") };
        } catch {
          return { id: c.id, name: c.function.name, input: undefined, parseError: "arguments were not valid JSON." };
        }
      }),
      usage: { input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0, costUsd: body.usage?.cost ?? 0 },
      stopReason: choice.finish_reason,
      halt: false,
      awaitingToolResults: choice.finish_reason === "tool_calls",
    };
  }
}
