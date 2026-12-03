import { randomUUID } from "node:crypto";
import { redis } from "./redis";

// Distributed mutex (single Redis, SET NX PX + token-checked release).
// Guarantees that one model never runs two cycles at once, even with several
// workers. The TTL bounds how long a crashed holder can block others.

const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

export async function withLock<T>(name: string, ttlMs: number, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  const key = `alphatrade:lock:${name}`;
  const token = randomUUID();
  const got = await redis().set(key, token, "PX", ttlMs, "NX");
  if (got !== "OK") return { ok: false };
  try {
    return { ok: true, value: await fn() };
  } finally {
    await redis().eval(RELEASE, 1, key, token);
  }
}
