import { z } from "zod";

// Request schemas for the HTTP API. They validate requests and generate the
// OpenAPI document, so describe() text here is what API users read.

const page = {
  limit: z.coerce.number().int().min(1).max(500).optional().describe("Rows to return (max 500)"),
  before: z.coerce.number().int().optional().describe("Cursor: unix seconds of the last row you have"),
};

export const InstrumentsQuery = z.object({ assetClass: z.enum(["equity", "fno", "commodity", "etf", "currency", "index"]).optional() });
export const CandlesQuery = z.object({ interval: z.enum(["1d", "5m"]).default("1d") });
export const PositionsQuery = z.object({ modelId: z.string().optional() });
export const DecisionsQuery = z.object({
  ...page,
  modelId: z.string().optional(),
  action: z.enum(["open", "close", "hold", "order", "cancel"]).optional(),
  risk: z.enum(["approved", "rejected"]).optional(),
  symbol: z.string().optional(),
});
export const InvocationsQuery = z.object({ ...page, modelId: z.string().optional() });
export const OrdersQuery = z.object({
  modelId: z.string().optional(),
  status: z.enum(["pending", "triggered", "filled", "rejected", "cancelled", "expired"]).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export const ListQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export const OptionLeg = z.object({
  type: z.enum(["CE", "PE", "FUT"]),
  side: z.enum(["buy", "sell"]),
  strike: z.number().positive().describe("Strike, or entry price for a FUT leg"),
  qty: z.number().positive().max(1e6).describe("Units (lots × lot size)"),
  premium: z.number().min(0).describe("Price per unit paid or received"),
  vol: z.number().min(0.001).max(5).describe("Implied volatility as a fraction (0.14 = 14%)"),
  expiryDays: z.number().min(0).max(3650),
});
export const AnalyzeOptionsBody = z.object({
  legs: z.array(OptionLeg).min(1).max(12),
  spot: z.number().positive(),
  r: z.number().min(-0.1).max(0.5).default(0.065).describe("Risk-free rate"),
  daysForward: z.number().min(0).default(0).describe("Evaluate the T+N curve this many days ahead"),
});
export const PresetQuery = z.object({
  spot: z.coerce.number().positive(),
  strikeStep: z.coerce.number().positive().default(50),
  vol: z.coerce.number().min(0.01).max(5).default(0.14),
  r: z.coerce.number().default(0.065),
  expiryDays: z.coerce.number().min(1).max(365).default(14),
  lotSize: z.coerce.number().int().positive().default(75),
  lots: z.coerce.number().int().min(1).max(100).default(1),
});
export const ImpliedVolBody = z.object({
  type: z.enum(["CE", "PE"]),
  price: z.number().positive(),
  spot: z.number().positive(),
  strike: z.number().positive(),
  expiryDays: z.number().positive(),
  r: z.number().default(0.065),
});

export const ScreenBody = z.object({
  query: z.string().max(1_000).describe('Screen, e.g. rsi(14) < 50 and close > sma(100). See GET /api/screener/fields.'),
  limit: z.number().int().min(1).max(500).default(100),
});

export const SettingsBody = z
  .object({
    maxPositionPct: z.number().min(1).max(100),
    maxOpen: z.number().int().min(1).max(20),
    dailyLossPct: z.number().min(0.5).max(20),
    maxLeverage: z.number().min(1).max(5),
    requireStop: z.boolean(),
  })
  .partial();
export const KillSwitchBody = z.object({ paused: z.boolean() });
export const ModelUpdateBody = z.object({ enabled: z.boolean(), cycleMinutes: z.number().int().min(1).max(60) }).partial();
export const WatchlistBody = z.object({ symbols: z.array(z.string()).max(100) });
export const HolidaysBody = z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), description: z.string().min(1) }));
export const KiteTokenBody = z.object({ accessToken: z.string().min(10) });
