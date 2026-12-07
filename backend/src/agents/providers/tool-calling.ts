import { CircuitBreaker } from "../../lib/circuit-breaker";
import { reportCircuitState } from "../../lib/metrics";
import type { AgentProvider, AgentTurnResult, DecisionRequest, ProviderId, ToolExecutor } from "./types";

/** One tool call requested by the model, normalised across wire formats. */
export interface ToolCallRequest {
  id: string;
  name: string;
  input: unknown;
  /** Set when the provider sent arguments that are not valid JSON. */
  parseError?: string;
}

/** One model response, normalised across wire formats. */
export interface ModelTurn<M> {
  /** The assistant message to append to the conversation, unchanged. */
  assistant: M;
  text: string;
  toolCalls: ToolCallRequest[];
  usage: { input: number; output: number; costUsd: number };
  stopReason?: string;
  /** Stop the loop now (refusal, token limit). */
  halt: boolean;
  /** The model ended its turn to wait for tool results. */
  awaitingToolResults: boolean;
}

export interface ToolResult {
  call: ToolCallRequest;
  content: string;
  isError: boolean;
}

const NUDGE = "Call one of the tools now: openPosition, closePosition, placeOrder, cancelOrder or hold.";

/**
 * The agent loop every LLM runs, written once (template method). Subclasses only
 * translate between their wire format and the normalised types above; the loop
 * itself (turn limit, one nudge when no tool is called, tool execution, usage
 * accounting, circuit breaking) is identical for every model, which is what
 * keeps the competition fair.
 */
export abstract class ToolCallingProvider<M> implements AgentProvider {
  abstract readonly id: ProviderId;
  readonly usesPrompt = true;
  protected readonly maxTurns = 4;
  private readonly breakers = new Map<string, CircuitBreaker>();

  abstract isAvailable(): boolean;
  protected abstract initialMessages(system: string, user: string): M[];
  protected abstract complete(apiModel: string, system: string, messages: M[]): Promise<ModelTurn<M>>;
  protected abstract userText(text: string): M;
  protected abstract toolResultMessages(results: ToolResult[]): M[];
  /** Whether an error is the provider's fault (counts towards opening the circuit). */
  protected isProviderFailure(_err: unknown): boolean {
    return true;
  }

  async decide(req: DecisionRequest, execute: ToolExecutor): Promise<AgentTurnResult> {
    if (!this.isAvailable()) throw new Error(`${this.id} is not configured (missing API key).`);
    const breaker = this.breaker(req.apiModel);
    const messages = this.initialMessages(req.system, req.user);
    const usage = { input: 0, output: 0, cost: 0 };
    const texts: string[] = [];
    let stopReason: string | undefined;
    let calledTool = false;

    for (let turn = 0; turn < this.maxTurns; turn++) {
      const res = await breaker.exec(() => this.complete(req.apiModel, req.system, messages));
      usage.input += res.usage.input;
      usage.output += res.usage.output;
      usage.cost += res.usage.costUsd;
      stopReason = res.stopReason;
      if (res.text.trim()) texts.push(res.text.trim());
      if (res.halt) break;

      if (res.toolCalls.length === 0) {
        if (calledTool) break;
        // Tool choice "auto" does not guarantee a call; nudge once.
        messages.push(res.assistant, this.userText(NUDGE));
        continue;
      }

      calledTool = true;
      messages.push(res.assistant);
      const results: ToolResult[] = [];
      for (const call of res.toolCalls) {
        if (call.parseError) {
          results.push({ call, content: `Rejected: ${call.parseError}`, isError: true });
          continue;
        }
        const out = await execute(call.name, call.input);
        results.push({ call, content: out.result, isError: out.risk === "rejected" });
      }
      messages.push(...this.toolResultMessages(results));
      if (!res.awaitingToolResults) break;
    }

    return { text: texts.join("\n\n"), inputTokens: usage.input, outputTokens: usage.output, costUsd: usage.cost, stopReason };
  }

  private breaker(apiModel: string) {
    let b = this.breakers.get(apiModel);
    if (!b) {
      b = new CircuitBreaker(`${this.id}:${apiModel}`, {
        failureThreshold: 3,
        resetTimeoutMs: 2 * 60_000,
        isFailure: (e) => this.isProviderFailure(e),
        onStateChange: reportCircuitState,
      });
      this.breakers.set(apiModel, b);
    }
    return b;
  }
}
