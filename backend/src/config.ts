import "dotenv/config";
import { z } from "zod";

// All configuration comes from the environment and is validated once at boot.
// A bad value fails fast with a readable message instead of failing later.

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");
const int = (def: number) => z.coerce.number().int().positive().default(def);

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  // Which parts of the system this process runs: api, worker, or all (dev).
  ROLE: z.enum(["api", "worker", "all"]).default("all"),
  PORT: int(4000),
  WORKER_METRICS_PORT: int(4001),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_POOL_SIZE: int(10),
  REDIS_URL: z.string().default("redis://localhost:6380"),

  // Mutating endpoints require `Authorization: Bearer <ADMIN_TOKEN>`.
  ADMIN_TOKEN: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(16, "ADMIN_TOKEN must be at least 16 characters").optional()),
  CORS_ORIGINS: z.string().default("http://localhost:3000,http://localhost:3123"),
  RATE_LIMIT_PER_MINUTE: int(300),

  ANTHROPIC_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  DEEPSEEK_MODEL: z.string().default("deepseek/deepseek-chat"),
  QWEN_MODEL: z.string().default("qwen/qwen-max"),
  GEMINI_MODEL: z.string().default("google/gemini-2.5-pro"),

  // Worker concurrency and provider rate limits (requests per minute).
  AGENT_CONCURRENCY: int(4),
  ANTHROPIC_RPM: int(50),
  OPENROUTER_RPM: int(60),

  // Market data: "yahoo" covers NSE cash, ETFs, indices and FX.
  // Kite Connect credentials add NSE F&O, MCX and the option chain.
  KITE_API_KEY: z.string().optional(),
  KITE_ACCESS_TOKEN: z.string().optional(),
  STALE_QUOTE_MINUTES: int(30),

  IGNORE_MARKET_HOURS: bool,
  SNAPSHOT_RETENTION_DAYS: int(30),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const msg = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
  console.error(`Invalid configuration:\n${msg}\nSee backend/.env.example.`);
  process.exit(1);
}
const env = parsed.data;
const blank = (v?: string) => (v && v.trim() ? v.trim() : "");

export const config = {
  env: env.NODE_ENV,
  role: env.ROLE,
  port: env.PORT,
  workerMetricsPort: env.WORKER_METRICS_PORT,
  logLevel: env.LOG_LEVEL,
  databaseUrl: env.DATABASE_URL,
  databasePoolSize: env.DATABASE_POOL_SIZE,
  redisUrl: env.REDIS_URL,
  adminToken: blank(env.ADMIN_TOKEN),
  corsOrigins: env.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  rateLimitPerMinute: env.RATE_LIMIT_PER_MINUTE,
  anthropicKey: blank(env.ANTHROPIC_API_KEY),
  openrouterKey: blank(env.OPENROUTER_API_KEY),
  openrouterModels: { deepseek: env.DEEPSEEK_MODEL, qwen: env.QWEN_MODEL, gemini: env.GEMINI_MODEL },
  agentConcurrency: env.AGENT_CONCURRENCY,
  providerRpm: { anthropic: env.ANTHROPIC_RPM, openrouter: env.OPENROUTER_RPM, baseline: 600 },
  kite: { apiKey: blank(env.KITE_API_KEY), accessToken: blank(env.KITE_ACCESS_TOKEN) },
  staleQuoteMinutes: env.STALE_QUOTE_MINUTES,
  ignoreMarketHours: env.IGNORE_MARKET_HOURS,
  snapshotRetentionDays: env.SNAPSHOT_RETENTION_DAYS,
  startingCapital: 10_00_000,
  /** Fallback USD→INR rate when the live USDINR quote is unavailable. */
  usdInrFallback: 88,
} as const;

export const kiteEnabled = () => Boolean(config.kite.apiKey && config.kite.accessToken);
