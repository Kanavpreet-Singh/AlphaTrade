import type { ToolOutcome } from "../tools";

export type ProviderId = "anthropic" | "openrouter" | "baseline";

export type ToolExecutor = (name: string, input: unknown) => Promise<ToolOutcome>;

/** What a provider is asked to decide on in one cycle. */
export interface DecisionRequest {
  /** AlphaTrade competitor id (AgentModel.id). */
  agentId: string;
  /** The provider's model id, e.g. "claude-opus-5-5" or "deepseek/deepseek-chat". */
  apiModel: string;
  system: string;
  user: string;
}

export interface AgentTurnResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  stopReason?: string;
  /** Overrides the prompt recorded for this cycle (rule-based agents record their rules). */
  prompt?: string;
}

/**
 * A source of trading decisions. LLM providers and rule-based agents share this
 * interface, so the cycle runner, queues and metrics treat every competitor alike.
 */
export interface AgentProvider {
  readonly id: ProviderId;
  /** False for agents that don't read the market prompt (saves building it). */
  readonly usesPrompt: boolean;
  isAvailable(): boolean;
  decide(req: DecisionRequest, execute: ToolExecutor): Promise<AgentTurnResult>;
}
