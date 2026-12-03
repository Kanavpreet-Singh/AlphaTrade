// Domain types shared by the UI. These mirror the planned Prisma schema so the
// mock layer in `lib/mock` can be swapped for real API calls without UI changes.

export type AssetClass = "equity" | "fno" | "commodity" | "etf" | "currency";
export type Exchange = "NSE" | "BSE" | "MCX" | "NSE-CDS";

export interface Instrument {
  symbol: string;
  name: string;
  assetClass: AssetClass;
  exchange: Exchange;
  sector?: string;
  lotSize?: number;
  expiry?: string; // ISO date, F&O / commodity / currency contracts
  ltp: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  oi?: number; // open interest for derivatives
}

export interface IndexQuote {
  symbol: string;
  name: string;
  value: number;
  prevClose: number;
}

export interface Candle {
  time: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OptionRow {
  strike: number;
  call: OptionLeg;
  put: OptionLeg;
}
export interface OptionLeg {
  ltp: number;
  change: number;
  oi: number;
  oiChange: number;
  iv: number;
  volume: number;
}

export interface AgentModel {
  id: string;
  name: string;
  provider: string;
  modelId: string;
  color: string; // categorical slot, fixed per model
  kind: "llm" | "baseline";
  startingCapital: number;
  cycleMinutes: number;
  enabled: boolean;
}

export interface EquityPoint {
  t: number; // unix seconds
  equity: number;
}

export interface ModelStats {
  modelId: string;
  equity: number;
  cash: number;
  returnPct: number;
  todayPct: number;
  realisedPnl: number;
  unrealisedPnl: number;
  sharpe: number;
  maxDrawdownPct: number;
  winRate: number;
  trades: number;
  openPositions: number;
  llmCost: number; // INR spent on model calls
}

export type Side = "long" | "short";

export interface Position {
  id: string;
  modelId: string;
  symbol: string;
  assetClass: AssetClass;
  side: Side;
  qty: number;
  entryPrice: number;
  ltp: number;
  stopLoss: number;
  takeProfit: number;
  openedAt: number;
}

export type RiskDecision = "approved" | "rejected";

export interface TradeDecision {
  id: string;
  modelId: string;
  invocationId: string;
  at: number;
  action: "open" | "close" | "hold";
  symbol?: string;
  side?: Side;
  qty?: number;
  price?: number;
  pnl?: number; // set on closes
  reasoning: string;
  risk: RiskDecision;
  riskReason?: string;
}

export interface ToolCall {
  name: "openPosition" | "closePosition" | "hold";
  args: Record<string, unknown>;
  result: string;
  risk: RiskDecision;
}

export interface Invocation {
  id: string;
  modelId: string;
  at: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  costInr: number;
  prompt: string;
  response: string;
  toolCalls: ToolCall[];
}
