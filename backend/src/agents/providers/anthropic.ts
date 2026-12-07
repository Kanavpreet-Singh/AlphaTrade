import Anthropic from "@anthropic-ai/sdk";
import { TOOL_DEFS } from "../tools";
import { ToolCallingProvider, type ModelTurn, type ToolResult } from "./tool-calling";

type Message = Anthropic.Beta.BetaMessageParam;

/** USD per million tokens. */
export interface TokenPricing {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

// Claude Opus 5.5 pricing.
const OPUS_PRICING: TokenPricing = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

/**
 * Claude via the official Anthropic SDK: adaptive thinking, strict tool schemas,
 * prompt caching on the fixed system prompt and tools, and server-side refusal
 * fallback so a declined request is retried on the recommended fallback model.
 */
export class ClaudeProvider extends ToolCallingProvider<Message> {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic | null;
  private readonly tools: Anthropic.Beta.BetaTool[];

  constructor(apiKey: string, private readonly pricing: TokenPricing = OPUS_PRICING) {
    super();
    // Bounded so a cycle always finishes inside its lock TTL: 4 turns x 2 attempts x 60 s.
    this.client = apiKey ? new Anthropic({ apiKey, timeout: 60_000, maxRetries: 1 }) : null;
    this.tools = TOOL_DEFS.map((t, i) => ({
      name: t.name,
      description: t.description,
      input_schema: t.schema as unknown as Anthropic.Beta.BetaTool.InputSchema,
      strict: true,
      // Cache the tools + system prefix; it is identical every cycle.
      ...(i === TOOL_DEFS.length - 1 ? { cache_control: { type: "ephemeral" as const } } : {}),
    }));
  }

  isAvailable() {
    return this.client !== null;
  }

  protected initialMessages(_system: string, user: string): Message[] {
    return [{ role: "user", content: user }];
  }

  protected userText(text: string): Message {
    return { role: "user", content: text };
  }

  protected toolResultMessages(results: ToolResult[]): Message[] {
    // All results for one assistant turn go back in a single user message.
    return [
      {
        role: "user",
        content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.call.id, content: r.content, is_error: r.isError })),
      },
    ];
  }

  protected isProviderFailure(err: unknown) {
    // A 4xx other than rate limiting means our request was wrong, not that Anthropic is down.
    const status = (err as { status?: number }).status;
    return status == null || status === 429 || status >= 500;
  }

  protected async complete(apiModel: string, system: string, messages: Message[]): Promise<ModelTurn<Message>> {
    const res = await this.client!.beta.messages.create({
      model: apiModel,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools: this.tools,
      tool_choice: { type: "auto" },
      messages,
    });

    const u = res.usage;
    const cacheRead = u.cache_read_input_tokens ?? 0;
    const cacheWrite = u.cache_creation_input_tokens ?? 0;
    const p = this.pricing;
    return {
      // Pass the full content back unchanged (thinking blocks included).
      assistant: { role: "assistant", content: res.content },
      text: res.content.map((b) => (b.type === "text" ? b.text : "")).join("\n").trim(),
      toolCalls: res.content
        .filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use")
        .map((b) => ({ id: b.id, name: b.name, input: b.input })),
      usage: {
        input: u.input_tokens + cacheRead + cacheWrite,
        output: u.output_tokens,
        costUsd: (u.input_tokens * p.input + cacheRead * p.cacheRead + cacheWrite * p.cacheWrite + u.output_tokens * p.output) / 1e6,
      },
      stopReason: res.stop_reason ?? undefined,
      halt: res.stop_reason === "refusal" || res.stop_reason === "max_tokens",
      awaitingToolResults: res.stop_reason === "tool_use",
    };
  }
}
