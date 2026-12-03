import { Redis } from "ioredis";
import { config } from "../config";

// BullMQ needs maxRetriesPerRequest: null on its connections.
export const redisOptions = { maxRetriesPerRequest: null, enableReadyCheck: true } as const;

let shared: Redis | null = null;

/** Shared client for cache, locks and publishing. */
export function redis() {
  shared ??= new Redis(config.redisUrl, redisOptions);
  return shared;
}

/** A dedicated connection (pub/sub subscribers cannot share one). */
export function newRedis() {
  return new Redis(config.redisUrl, redisOptions);
}

/** Connection options for BullMQ queues and workers. */
export const bullConnection = () => ({ url: config.redisUrl, ...redisOptions });

export async function closeRedis() {
  await shared?.quit();
  shared = null;
}
