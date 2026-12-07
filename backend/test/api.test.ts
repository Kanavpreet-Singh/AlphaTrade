// HTTP-level tests of the API with real Postgres and Redis (CI provides both).
// Skipped automatically when Redis isn't reachable, e.g. on a laptop without Docker.

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";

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

describe("HTTP API", { skip: !reachable && "Redis not reachable" }, () => {
  let app: Awaited<ReturnType<typeof import("../src/api/server").buildServer>>;
  let teardown: () => Promise<void>;

  before(async () => {
    const [{ buildServer }, { db, getSettings }, { closeRedis }, { closeEvents }] = await Promise.all([
      import("../src/api/server"),
      import("../src/db"),
      import("../src/lib/redis"),
      import("../src/lib/events"),
    ]);
    await getSettings(); // make sure the settings row exists
    app = await buildServer();
    await app.ready();
    teardown = async () => {
      await db.settings.update({ where: { id: 1 }, data: { tradingPaused: false } });
      await app.close();
      await closeEvents();
      await closeRedis();
      await db.$disconnect();
    };
  });
  after(async () => teardown?.());

  test("health and request ids", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health", headers: { "x-request-id": "trace-123" } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["x-request-id"], "trace-123");
    const fresh = await app.inject({ method: "GET", url: "/api/health" });
    assert.match(String(fresh.headers["x-request-id"]), /^[0-9a-f-]{36}$/);
  });

  test("the OpenAPI document covers every route with schemas", async () => {
    const doc = (await app.inject({ method: "GET", url: "/api/openapi.json" })).json();
    assert.equal(doc.openapi, "3.1.0");
    assert.ok(Object.keys(doc.paths).length >= 30);
    const analyze = doc.paths["/api/options/analyze"].post;
    assert.ok(analyze.requestBody.content["application/json"].schema.properties.legs);
    assert.deepEqual(doc.paths["/api/admin/backtests"].post.security, [{ adminToken: [] }]);
    assert.ok(doc.paths["/api/instruments/{symbol}"].get.parameters.some((p: { name: string }) => p.name === "symbol"));
  });

  test("validation errors are 400s that name the field", async () => {
    const res = await app.inject({ method: "POST", url: "/api/options/analyze", payload: { legs: [], spot: 100 } });
    assert.equal(res.statusCode, 400);
    assert.match(res.json().error, /legs/);
  });

  test("options analysis end to end", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/options/analyze",
      payload: { spot: 100, legs: [{ type: "CE", side: "buy", strike: 100, qty: 1, premium: 5, vol: 0.2, expiryDays: 30 }] },
    });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json().breakevens, [105]);
  });

  test("screener syntax errors return the column", async () => {
    const res = await app.inject({ method: "POST", url: "/api/screener", payload: { query: "rsi(14) <" } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().position, 9);
  });

  test("idempotency keys replay the first response and reject a different body", async () => {
    const key = randomUUID();
    const send = (paused: boolean) => app.inject({ method: "POST", url: "/api/admin/kill-switch", headers: { "idempotency-key": key }, payload: { paused } });
    const first = await send(true);
    assert.equal(first.statusCode, 200);
    const replay = await send(true);
    assert.equal(replay.statusCode, 200);
    assert.equal(replay.headers["idempotent-replayed"], "true");
    assert.deepEqual(replay.json(), first.json());
    assert.equal((await send(false)).statusCode, 422);
  });
});
