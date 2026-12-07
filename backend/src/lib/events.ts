import type { Redis } from "ioredis";
import { newRedis, redis } from "./redis";
import { child } from "./logger";

// Domain events fan out through Redis pub/sub, so any worker can publish and
// every API instance can forward them to its connected browsers (SSE).

export type AppEvent =
  | { type: "decision"; modelId: string; action: string; symbol?: string; risk: string }
  | { type: "position"; modelId: string; symbol: string; status: "open" | "closed" }
  | { type: "snapshot"; at: number }
  | { type: "quotes"; at: number; count: number }
  | { type: "settings"; tradingPaused: boolean }
  | { type: "backtest"; id: string; status: "done" | "failed" };

const CHANNEL = "alphatrade:events";
const log = child("events");

export async function publish(event: AppEvent) {
  try {
    await redis().publish(CHANNEL, JSON.stringify(event));
  } catch (e) {
    // Events are best-effort; the database is the source of truth.
    log.warn({ err: (e as Error).message }, "publish failed");
  }
}

type Listener = (e: AppEvent) => void;
const listeners = new Set<Listener>();
let sub: Redis | null = null;

/** Subscribe in-process; one Redis subscription per process is shared by all listeners. */
export async function onEvent(fn: Listener) {
  listeners.add(fn);
  if (!sub) {
    sub = newRedis();
    await sub.subscribe(CHANNEL);
    sub.on("message", (_ch, raw) => {
      let e: AppEvent;
      try {
        e = JSON.parse(raw);
      } catch {
        return;
      }
      for (const l of listeners) l(e);
    });
  }
  return () => listeners.delete(fn);
}

export async function closeEvents() {
  await sub?.quit();
  sub = null;
}
