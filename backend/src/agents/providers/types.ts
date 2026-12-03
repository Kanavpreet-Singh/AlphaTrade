import type { ToolOutcome } from "../tools";

export type ToolExecutor = (name: string, input: unknown) => Promise<ToolOutcome>;

export interface AgentTurnResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  stopReason?: string;
}
