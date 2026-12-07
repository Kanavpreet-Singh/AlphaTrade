import { test } from "node:test";
import assert from "node:assert/strict";
import { ToolCallingProvider, type ModelTurn, type ToolResult } from "../src/agents/providers/tool-calling";
import type { ToolOutcome } from "../src/agents/tools";

// A scripted provider: each complete() returns the next canned turn.
type Msg = { role: string; text: string };
class ScriptedProvider extends ToolCallingProvider<Msg> {
  readonly id = "baseline" as const;
  sent: Msg[][] = [];
  constructor(private readonly script: Partial<ModelTurn<Msg>>[]) {
    super();
  }
  isAvailable() {
    return true;
  }
  protected initialMessages(system: string, user: string) {
    return [{ role: "system", text: system }, { role: "user", text: user }];
  }
  protected userText(text: string) {
    return { role: "user", text };
  }
  protected toolResultMessages(results: ToolResult[]) {
    return results.map((r) => ({ role: "tool", text: r.content }));
  }
  protected async complete(_m: string, _s: string, messages: Msg[]): Promise<ModelTurn<Msg>> {
    this.sent.push([...messages]);
    const next = this.script.shift();
    if (!next) throw new Error("script exhausted");
    return { assistant: { role: "assistant", text: next.text ?? "" }, text: "", toolCalls: [], usage: { input: 10, output: 5, costUsd: 0.001 }, halt: false, awaitingToolResults: false, ...next };
  }
}

const holdOutcome = (result = "No action taken."): ToolOutcome => ({ name: "hold", args: {}, result, risk: "approved", decision: { action: "hold", reasoning: "" } });
const req = { agentId: "a", apiModel: "m", system: "sys", user: "go" };

test("executes tool calls and feeds results back until the model stops", async () => {
  const p = new ScriptedProvider([
    { toolCalls: [{ id: "1", name: "openPosition", input: { symbol: "X" } }], awaitingToolResults: true },
    { text: "done" },
  ]);
  const calls: string[] = [];
  const r = await p.decide(req, async (name) => (calls.push(name), holdOutcome("Filled")));
  assert.deepEqual(calls, ["openPosition"]);
  assert.equal(r.text, "done");
  assert.equal(r.inputTokens, 20);
  assert.equal(p.sent[1].at(-1)!.text, "Filled");
});

test("nudges once when the model answers without calling a tool", async () => {
  const p = new ScriptedProvider([{ text: "thinking out loud" }, { toolCalls: [{ id: "1", name: "hold", input: {} }] }]);
  const calls: string[] = [];
  await p.decide(req, async (name) => (calls.push(name), holdOutcome()));
  assert.deepEqual(calls, ["hold"]);
  assert.match(p.sent[1].at(-1)!.text, /Call exactly one of the tools/);
});

test("invalid tool arguments are rejected back to the model without executing", async () => {
  const p = new ScriptedProvider([{ toolCalls: [{ id: "1", name: "hold", input: undefined, parseError: "bad JSON" }], awaitingToolResults: true }, {}]);
  let executed = false;
  await p.decide(req, async () => ((executed = true), holdOutcome()));
  assert.equal(executed, false);
  assert.equal(p.sent[1].at(-1)!.text, "Rejected: bad JSON");
});

test("the loop is bounded by the turn limit", async () => {
  const always = { toolCalls: [{ id: "1", name: "hold", input: {} }], awaitingToolResults: true };
  const p = new ScriptedProvider([always, always, always, always, always, always]);
  await p.decide(req, async () => holdOutcome());
  assert.equal(p.sent.length, 4);
});
