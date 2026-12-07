// Order manager against real Postgres and Redis (CI provides both).
// Skipped automatically when Redis isn't reachable.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { Redis } from "ioredis";

process.env.IGNORE_MARKET_HOURS = "true"; // the test may run at any hour; config reads this on import

const reachable = await (async () => {
  const probe = new Redis(process.env.REDIS_URL ?? "redis://localhost:6380", { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null, connectTimeout: 1_000 });
  probe.on("error", () => {});
  try {
    await probe.connect();
    await probe.ping();
    return true;
  } catch {
    return false;
  } finally {
    probe.disconnect();
  }
})();

describe("order manager (database)", { skip: !reachable && "Redis not reachable" }, () => {
  const MODEL = "claude";
  let m: typeof import("../src/trading/orders/manager");
  let db: typeof import("../src/db")["db"];
  let teardown: () => Promise<void>;

  const setPrice = (symbol: string, ltp: number) =>
    db.quote.upsert({
      where: { symbol },
      update: { ltp, updatedAt: new Date() },
      create: { symbol, ltp, prevClose: ltp, open: ltp, high: ltp, low: ltp, volume: 1_000_000, updatedAt: new Date() },
    });
  const order = (symbol: string, o: Partial<import("../src/trading/orders/manager").PlaceOrderInput> = {}) => ({
    modelId: MODEL, symbol, side: "long" as const, type: "limit" as const, triggerPrice: 990, quantity: 10, stopLoss: 970, takeProfit: 1_030, validMinutes: 60, reasoning: "test", ...o,
  });

  before(async () => {
    m = await import("../src/trading/orders/manager");
    ({ db } = await import("../src/db"));
    const { seed } = await import("../src/seed");
    const { closeRedis } = await import("../src/lib/redis");
    await seed();
    await db.settings.update({ where: { id: 1 }, data: { tradingPaused: false } });
    await db.instrument.updateMany({ where: { symbol: { in: ["RELIANCE", "TCS"] } }, data: { onWatchlist: true } });
    await db.order.deleteMany({ where: { modelId: MODEL } });
    await db.position.deleteMany({ where: { modelId: MODEL } });
    await db.agentModel.update({ where: { id: MODEL }, data: { cash: 1_000_000 } });
    await setPrice("RELIANCE", 1_000);
    await setPrice("TCS", 1_000);
    teardown = async () => {
      await db.order.deleteMany({ where: { modelId: MODEL } });
      await db.position.deleteMany({ where: { modelId: MODEL } });
      await db.agentModel.update({ where: { id: MODEL }, data: { cash: 1_000_000 } });
      await closeRedis();
      await db.$disconnect();
    };
  });
  after(async () => teardown?.());

  test("places a limit order and refuses a second working order in the same symbol", async () => {
    const first = await m.orders.place(order("RELIANCE"));
    assert.equal(first.ok, true);
    const second = await m.orders.place(order("RELIANCE", { triggerPrice: 985, stopLoss: 960 }));
    assert.deepEqual(second, { ok: false, reason: "You already have a working order in RELIANCE." });
  });

  test("refuses an order that would fill immediately", async () => {
    const r = await m.orders.place(order("TCS", { triggerPrice: 1_010, stopLoss: 990, takeProfit: 1_050 }));
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.reason : "", /would fill immediately/);
  });

  test("fills only once the trigger is reached, at no worse than the limit before slippage", async () => {
    assert.equal((await m.orders.process()).filled, 0);
    await setPrice("RELIANCE", 989);
    assert.equal((await m.orders.process()).filled, 1);
    const o = await db.order.findFirstOrThrow({ where: { modelId: MODEL, symbol: "RELIANCE" } });
    assert.equal(o.status, "filled");
    const pos = await db.position.findUniqueOrThrow({ where: { id: o.positionId! } });
    assert.equal(pos.status, "open");
    assert.ok(pos.entryPrice >= 989 && pos.entryPrice < 989 * 1.005, `slipped fill ${pos.entryPrice}`);
  });

  test("concurrent processors fill an order exactly once", async () => {
    assert.equal((await m.orders.place(order("TCS"))).ok, true);
    await setPrice("TCS", 985);
    const runs = await Promise.all([m.orders.process(), m.orders.process(), m.orders.process()]);
    assert.equal(runs.reduce((a, r) => a + r.filled, 0), 1);
    assert.equal(await db.position.count({ where: { modelId: MODEL, symbol: "TCS", status: "open" } }), 1);
  });

  test("cancel and expiry", async () => {
    // Start from a flat account so earlier fills don't count towards the daily loss limit.
    await db.position.updateMany({ where: { modelId: MODEL }, data: { status: "closed" } });
    await db.agentModel.update({ where: { id: MODEL }, data: { cash: 1_000_000 } });
    assert.equal((await m.orders.place(order("RELIANCE", { triggerPrice: 950, stopLoss: 930, takeProfit: 990 }))).ok, true);
    assert.equal((await m.orders.cancel(MODEL, "RELIANCE")).ok, true);
    assert.equal((await m.orders.cancel(MODEL, "RELIANCE")).ok, false);

    assert.equal((await m.orders.place(order("RELIANCE", { triggerPrice: 950, stopLoss: 930, takeProfit: 990 }))).ok, true);
    const r = await m.orders.process(new Date(Date.now() + 2 * 3600_000));
    assert.equal(r.expired, 1);
  });
});
