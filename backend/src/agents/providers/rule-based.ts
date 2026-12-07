import { BASELINE_RULES, runBaseline } from "../baseline";
import type { AgentProvider, AgentTurnResult, DecisionRequest, ToolExecutor } from "./types";

/** The rule-based baseline, behind the same interface as the LLMs. */
export class RuleBasedProvider implements AgentProvider {
  readonly id = "baseline" as const;
  readonly usesPrompt = false;

  isAvailable() {
    return true;
  }

  async decide(req: DecisionRequest, execute: ToolExecutor): Promise<AgentTurnResult> {
    const outcomes = await runBaseline(req.agentId, execute);
    return {
      text: outcomes.map((o) => o.decision.reasoning).join(" "),
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      prompt: BASELINE_RULES,
    };
  }
}
