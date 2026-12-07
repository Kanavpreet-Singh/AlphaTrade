import { test } from "node:test";
import assert from "node:assert/strict";
import { CircuitBreaker, CircuitOpenError, type BreakerState } from "../src/lib/circuit-breaker";

const fail = () => Promise.reject(new Error("down"));
const ok = () => Promise.resolve("ok");

function setup(opts: { isFailure?: (e: unknown) => boolean } = {}) {
  let now = 0;
  const states: BreakerState[] = [];
  const b = new CircuitBreaker("test", { failureThreshold: 3, resetTimeoutMs: 1_000, now: () => now, onStateChange: (_n, s) => states.push(s), ...opts });
  return { b, states, advance: (ms: number) => (now += ms) };
}

test("opens after consecutive failures and then fails fast", async () => {
  const { b, states } = setup();
  for (let i = 0; i < 3; i++) await assert.rejects(b.exec(fail), /down/);
  assert.equal(b.state, "open");
  let called = false;
  await assert.rejects(b.exec(async () => ((called = true), "x")), CircuitOpenError);
  assert.equal(called, false);
  assert.deepEqual(states, ["open"]);
});

test("a success resets the failure count", async () => {
  const { b } = setup();
  await assert.rejects(b.exec(fail));
  await assert.rejects(b.exec(fail));
  await b.exec(ok);
  await assert.rejects(b.exec(fail));
  assert.equal(b.state, "closed");
});

test("half-open lets one trial through: success closes, failure re-opens", async () => {
  const { b, states, advance } = setup();
  for (let i = 0; i < 3; i++) await assert.rejects(b.exec(fail));
  advance(1_000);
  assert.equal(b.state, "half-open");
  await assert.rejects(b.exec(fail), /down/);
  assert.equal(b.state, "open");
  advance(1_000);
  assert.equal(await b.exec(ok), "ok");
  assert.equal(b.state, "closed");
  assert.deepEqual(states, ["open", "half-open", "open", "half-open", "closed"]);
});

test("errors that are not the dependency's fault don't count", async () => {
  const { b } = setup({ isFailure: (e) => !(e as Error).message.includes("bad request") });
  for (let i = 0; i < 5; i++) await assert.rejects(b.exec(() => Promise.reject(new Error("bad request"))));
  assert.equal(b.state, "closed");
});
