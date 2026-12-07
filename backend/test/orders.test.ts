import { test } from "node:test";
import assert from "node:assert/strict";
import { IllegalTransitionError, assertTransition, canTransition, fillReference, isTerminal, isTriggered, validateTerms, type OrderTerms } from "../src/trading/orders/lifecycle";

const terms = (o: Partial<OrderTerms> = {}): OrderTerms => ({ side: "long", type: "limit", triggerPrice: 95, quantity: 10, stopLoss: 90, takeProfit: 105, ...o });

test("limit orders trigger at a better price, stop orders on a breakout", () => {
  assert.equal(isTriggered(terms(), 96), false);
  assert.equal(isTriggered(terms(), 95), true);
  assert.equal(isTriggered(terms({ side: "short", triggerPrice: 105 }), 106), true);
  assert.equal(isTriggered(terms({ type: "stop", triggerPrice: 105 }), 104), false);
  assert.equal(isTriggered(terms({ type: "stop", triggerPrice: 105 }), 105.5), true);
  assert.equal(isTriggered(terms({ side: "short", type: "stop", triggerPrice: 95 }), 94), true);
});

test("limit orders never fill worse than the limit; stops fill at the market", () => {
  assert.equal(fillReference(terms(), 93), 93); // gapped through: better price
  assert.equal(fillReference(terms(), 95), 95);
  assert.equal(fillReference(terms({ side: "short", triggerPrice: 105 }), 107), 107);
  assert.equal(fillReference(terms({ type: "stop", triggerPrice: 105 }), 106.4), 106.4);
});

test("orders that would fill immediately are refused", () => {
  assert.match(validateTerms(terms({ triggerPrice: 101 }), 100)!, /would fill immediately/);
  assert.match(validateTerms(terms({ type: "stop", triggerPrice: 99 }), 100)!, /trigger above/);
  assert.equal(validateTerms(terms(), 100), null);
});

test("brackets are checked against the trigger, not the current price", () => {
  assert.match(validateTerms(terms({ stopLoss: 96 }), 100)!, /stopLoss must be below the trigger/);
  assert.equal(validateTerms(terms({ side: "short", type: "limit", triggerPrice: 110, stopLoss: 115, takeProfit: 100 }), 100), null);
});

test("the lifecycle only allows legal transitions", () => {
  assert.equal(canTransition("pending", "triggered"), true);
  assert.equal(canTransition("triggered", "filled"), true);
  assert.equal(canTransition("pending", "filled"), false); // must pass the trigger step and its risk check
  assert.equal(canTransition("filled", "cancelled"), false);
  assert.throws(() => assertTransition("expired", "pending"), IllegalTransitionError);
  assert.deepEqual((["pending", "triggered", "filled", "rejected", "cancelled", "expired"] as const).filter(isTerminal), ["filled", "rejected", "cancelled", "expired"]);
});
