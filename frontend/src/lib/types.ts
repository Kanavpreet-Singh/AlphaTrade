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
  sortino?: number;
  profitFactor?: number | null;
  chargesPaid?: number; // statutory + broker charges, INR
  slippageCost?: number;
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
  action: "open" | "close" | "hold" | "order" | "cancel";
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

// ---------------------------------------------------------------- backtests

export interface StrategyInfo {
  id: string;
  name: string;
  description: string;
  defaults: Record<string, number | boolean>;
}

export interface BacktestSummary {
  description: string;
  totalReturnPct: number;
  cagrPct: number | null;
  volatilityPct: number;
  sharpe: number | null;
  sortino: number | null;
  calmar: number | null;
  var95Pct: number | null;
  cvar95Pct: number | null;
  beta: number | null;
  alphaPct: number | null;
  informationRatio: number | null;
  maxDrawdownPct: number;
  longestDrawdownDays: number;
  trades: number;
  winRate: number;
  profitFactor: number | null;
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  payoffRatio: number | null;
  avgHoldingHours: number | null;
  finalEquity: number;
  totalCharges: number;
  totalSlippage: number;
  signals: number;
  bars: number;
  rejections: Record<string, number>;
}

export interface BacktestTrade {
  symbol: string;
  side: Side;
  qty: number;
  entryAt: number; // unix seconds
  entryPrice: number;
  exitAt: number;
  exitPrice: number;
  charges: number;
  slippageCost: number;
  pnl: number; // net of charges
  exitReason: string;
}

export interface BacktestRun {
  id: string;
  status: "queued" | "running" | "done" | "failed";
  strategy: string;
  params: Record<string, number | boolean>;
  symbols: string[];
  interval: "1d" | "5m";
  from: string; // ISO
  to: string;
  initialCapital: number;
  createdAt: string;
  durationMs: number | null;
  error: string | null;
  summary: BacktestSummary | null;
  equityCurve?: EquityPoint[];
  benchmarkCurve?: EquityPoint[];
  trades?: BacktestTrade[];
}

export interface RestingOrder {
  id: string;
  modelId: string;
  symbol: string;
  side: Side;
  type: "limit" | "stop";
  quantity: number;
  triggerPrice: number;
  stopLoss: number;
  takeProfit: number;
  status: "pending" | "triggered" | "filled" | "rejected" | "cancelled" | "expired";
  statusReason?: string;
  fillPrice?: number;
  reasoning: string;
  createdAt: number; // unix seconds
  expiresAt: number;
}
