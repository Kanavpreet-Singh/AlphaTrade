import { z } from "zod";
import { Prisma } from "../../generated/prisma/client";
import { config } from "../config";
import { db } from "../db";
import { publish } from "../lib/events";
import { child } from "../lib/logger";
import { BENCHMARK } from "../market/universe";
import { BacktestEngine, type BacktestResult } from "./engine";
import { STRATEGY_IDS, createStrategy } from "./strategies";
import type { Bar, InstrumentSpec } from "./types";

const log = child("backtest");
const MAX_CURVE_POINTS = 1_000;

export const BacktestSpec = z
  .object({
    strategy: z.enum(STRATEGY_IDS),
    params: z.record(z.string(), z.unknown()).default({}),
    symbols: z.array(z.string().trim().toUpperCase()).min(1).max(30),
    interval: z.enum(["1d", "5m"]).default("1d"),
    from: z.coerce.date(),
    to: z.coerce.date().default(() => new Date()),
    initialCapital: z.number().min(10_000).max(1e9).default(config.startingCapital),
  })
  .refine((s) => s.from < s.to, { message: "from must be before to", path: ["from"] });
export type BacktestSpec = z.infer<typeof BacktestSpec>;

const sec = (ms: number) => Math.floor(ms / 1000);
const toSeconds = (p: { t: number; equity: number }) => ({ t: sec(p.t), equity: p.equity });

export class BacktestValidationError extends Error {
  readonly statusCode = 400;
}

/** Downsample a curve for storage and charts, always keeping the last point. */
export function thin<T>(points: T[], max = MAX_CURVE_POINTS): T[] {
  if (points.length <= max) return points;
  const step = points.length / max;
  return [...Array.from({ length: max - 1 }, (_, i) => points[Math.floor(i * step)]), points.at(-1)!];
}

/**
 * Application service for backtests: validates a request, stores it, and runs
 * it (from a queue worker or the CLI). The engine itself knows nothing about
 * the database.
 */
export class BacktestService {
  constructor(private readonly engine = new BacktestEngine()) {}

  /** Validate and store a run. The caller decides how to execute it (queue or inline). */
  async create(raw: unknown) {
    const spec = BacktestSpec.parse(raw);
    createStrategy(spec.strategy, spec.params); // validates params, throws a ZodError
    const found = await db.instrument.findMany({ where: { symbol: { in: spec.symbols }, assetClass: { not: "index" } }, select: { symbol: true } });
    const missing = spec.symbols.filter((s) => !found.some((f) => f.symbol === s));
    if (missing.length) throw new BacktestValidationError(`Unknown or untradable symbols: ${missing.join(", ")}.`);
    return db.backtest.create({
      data: {
        strategy: spec.strategy,
        params: spec.params as Prisma.InputJsonValue,
        symbols: spec.symbols,
        interval: spec.interval,
        from: spec.from,
        to: spec.to,
        initialCapital: spec.initialCapital,
      },
    });
  }

  async execute(id: string): Promise<BacktestResult | null> {
    const claimed = await db.backtest.updateMany({ where: { id, status: "queued" }, data: { status: "running", startedAt: new Date() } });
    if (claimed.count === 0) return null; // already run, or running elsewhere
    const run = await db.backtest.findUniqueOrThrow({ where: { id } });
    const t0 = Date.now();
    try {
      const { strategy, params } = createStrategy(run.strategy, run.params);
      const interval = run.interval as "1d" | "5m";
      const instruments = await this.instruments(run.symbols);
      const bars = await this.bars(run.symbols, interval, run.from, run.to);
      const benchmark = (await this.bars([BENCHMARK], interval, run.from, run.to)).get(BENCHMARK) ?? [];
      if (![...bars.values()].some((b) => b.length > strategy.warmup)) {
        throw new BacktestValidationError(`Not enough ${interval} candles in this range: the strategy needs ${strategy.warmup} bars of history.`);
      }

      const result = this.engine.run({ strategy, instruments, bars, initialCapital: run.initialCapital, benchmark, barsPerDay: interval === "5m" ? 75 : 1 });
      await db.backtest.update({
        where: { id },
        data: {
          status: "done",
          finishedAt: new Date(),
          durationMs: Date.now() - t0,
          params: params as Prisma.InputJsonValue,
          summary: {
            ...result.report,
            description: strategy.description,
            finalEquity: result.finalEquity,
            totalCharges: result.totalCharges,
            totalSlippage: result.totalSlippage,
            signals: result.signals,
            bars: result.bars,
            rejections: result.rejections,
          } as Prisma.InputJsonValue,
          // The API speaks unix seconds (see api/views.ts); the engine works in ms.
          equityCurve: thin(result.equityCurve).map(toSeconds),
          benchmarkCurve: thin(result.benchmarkCurve).map(toSeconds),
          trades: result.trades.slice(-2_000).map((t) => ({ ...t, entryAt: sec(t.entryAt), exitAt: sec(t.exitAt) })),
        },
      });
      log.info({ id, strategy: run.strategy, trades: result.trades.length, ms: Date.now() - t0 }, "backtest done");
      void publish({ type: "backtest", id, status: "done" });
      return result;
    } catch (e) {
      await db.backtest.update({ where: { id }, data: { status: "failed", finishedAt: new Date(), durationMs: Date.now() - t0, error: (e as Error).message } });
      void publish({ type: "backtest", id, status: "failed" });
      if (e instanceof BacktestValidationError) return null;
      throw e;
    }
  }

  list(limit = 50) {
    return db.backtest.findMany({
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 200),
      omit: { equityCurve: true, benchmarkCurve: true, trades: true },
    });
  }

  get(id: string) {
    return db.backtest.findUnique({ where: { id } });
  }

  private async instruments(symbols: string[]): Promise<InstrumentSpec[]> {
    const rows = await db.instrument.findMany({ where: { symbol: { in: symbols } }, select: { symbol: true, assetClass: true, lotSize: true, marginRate: true } });
    return rows;
  }

  private async bars(symbols: string[], interval: "1d" | "5m", from: Date, to: Date) {
    const rows = await db.candle.findMany({
      where: { symbol: { in: symbols }, interval, time: { gte: from, lte: to } },
      orderBy: { time: "asc" },
      select: { symbol: true, time: true, open: true, high: true, low: true, close: true, volume: true },
    });
    const out = new Map<string, Bar[]>();
    for (const { symbol, ...bar } of rows) {
      const list = out.get(symbol) ?? [];
      list.push(bar);
      out.set(symbol, list);
    }
    return out;
  }
}

export const backtests = new BacktestService();
