import { redis } from "./redis";
import { child } from "./logger";

// Read-through cache in Redis for expensive, read-heavy endpoints
// (leaderboard, equity curves). Shared by every API instance, so N replicas
// cost the database one query per TTL window instead of N.
// Concurrent misses on the same key are collapsed into one computation.

const log = child("cache");
const inflight = new Map<string, Promise<unknown>>();
const PREFIX = "alphatrade:cache:";

export async function cached<T>(key: string, ttlSeconds: number, compute: () => Promise<T>): Promise<T> {
  const k = PREFIX + key;
  try {
    const hit = await redis().get(k);
    if (hit) return JSON.parse(hit) as T;
  } catch (e) {
    log.warn({ err: (e as Error).message }, "cache read failed, computing");
  }
  const existing = inflight.get(k);
  if (existing) return existing as Promise<T>;
  const p = compute()
    .then(async (v) => {
      try {
        await redis().set(k, JSON.stringify(v), "EX", ttlSeconds);
      } catch {
        /* cache write is best-effort */
      }
      return v;
    })
    .finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

/** Drop cached keys by prefix, e.g. after a trade or settings change. */
export async function invalidate(...keys: string[]) {
  try {
    if (keys.length) await redis().del(...keys.map((k) => PREFIX + k));
  } catch {
    /* best-effort */
  }
}
