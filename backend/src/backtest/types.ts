import type { Side } from "../trading/risk/types";

export interface Bar {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface InstrumentSpec {
  symbol: string;
  assetClass: string;
  lotSize: number;
  marginRate: number;
}

export interface PositionView {
  symbol: string;
  side: Side;
  qty: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
}

/**
 * What a strategy sees on each bar. History never includes the future: in a
 * backtest it ends at the current bar, live it ends at the latest bar.
 */
export interface StrategyContext {
  time: Date;
  universe: readonly InstrumentSpec[];
  history(symbol: string): readonly Bar[];
  position(symbol: string): PositionView | undefined;
  equity: number;
  cash: number;
}

export type Signal =
  | { type: "open"; symbol: string; side: Side; quantity: number; stopLoss: number; takeProfit: number; reason: string }
  | { type: "close"; symbol: string; reason: string };

export interface Strategy {
  readonly id: string;
  readonly description: string;
  /** Bars of history needed before the strategy can produce a signal. */
  readonly warmup: number;
  onBar(ctx: StrategyContext): Signal[];
}
