import { ExecutionSimulator, sideFor, type Fill } from "../trading/execution";
import { unrealised } from "../trading/portfolio-math";
import type { Side } from "../trading/risk/types";
import type { InstrumentSpec, PositionView } from "./types";

export interface SimPosition extends PositionView {
  assetClass: string;
  marginRate: number;
  margin: number;
  entryAt: Date;
  entryFees: number;
  slippageCost: number;
}

export interface BacktestTrade {
  symbol: string;
  side: Side;
  qty: number;
  entryAt: number;
  entryPrice: number;
  exitAt: number;
  exitPrice: number;
  charges: number;
  slippageCost: number;
  /** Net of charges. */
  pnl: number;
  exitReason: string;
}

/**
 * In-memory paper account with the same accounting as the live broker:
 * margin plus entry charges leave cash on open; margin plus gross P&L minus
 * exit charges return on close; equity is cash plus margin plus unrealised P&L.
 */
export class SimulatedAccount {
  private readonly open = new Map<string, SimPosition>();
  readonly trades: BacktestTrade[] = [];
  totalCharges = 0;
  totalSlippage = 0;

  constructor(
    public cash: number,
    private readonly execution: ExecutionSimulator,
  ) {}

  position(symbol: string) {
    return this.open.get(symbol);
  }

  get positions() {
    return [...this.open.values()];
  }

  equity(marks: ReadonlyMap<string, number>) {
    let v = this.cash;
    for (const p of this.open.values()) v += p.margin + unrealised(p, marks.get(p.symbol) ?? p.entryPrice);
    return v;
  }

  derivativeNotional(marks: ReadonlyMap<string, number>) {
    let n = 0;
    for (const p of this.open.values()) if (p.marginRate < 1) n += (marks.get(p.symbol) ?? p.entryPrice) * p.qty;
    return n;
  }

  /** Returns the fill, or null if cash can't cover margin plus charges. */
  openPosition(args: { inst: InstrumentSpec; side: Side; qty: number; refPrice: number; stopLoss: number; takeProfit: number; at: Date; dailyValue?: number }): Fill | null {
    const fill = this.execution.fill({ assetClass: args.inst.assetClass, side: sideFor(args.side, "open"), price: args.refPrice, quantity: args.qty, dailyValue: args.dailyValue });
    const margin = fill.price * args.qty * args.inst.marginRate;
    const debit = margin + fill.fees.total;
    if (debit > this.cash) return null;
    this.cash -= debit;
    this.totalCharges += fill.fees.total;
    this.totalSlippage += fill.slippageCost;
    this.open.set(args.inst.symbol, {
      symbol: args.inst.symbol,
      side: args.side,
      qty: args.qty,
      entryPrice: fill.price,
      stopLoss: args.stopLoss,
      takeProfit: args.takeProfit,
      assetClass: args.inst.assetClass,
      marginRate: args.inst.marginRate,
      margin,
      entryAt: args.at,
      entryFees: fill.fees.total,
      slippageCost: fill.slippageCost,
    });
    return fill;
  }

  closePosition(symbol: string, refPrice: number, at: Date, reason: string, dailyValue?: number): BacktestTrade | null {
    const p = this.open.get(symbol);
    if (!p) return null;
    const fill = this.execution.fill({ assetClass: p.assetClass, side: sideFor(p.side, "close"), price: refPrice, quantity: p.qty, dailyValue });
    const gross = unrealised(p, fill.price);
    const exitFees = fill.fees.total;
    // A loss beyond the margin floors cash at zero, as in the live paper broker.
    this.cash = Math.max(0, this.cash + p.margin + gross - exitFees);
    this.totalCharges += exitFees;
    this.totalSlippage += fill.slippageCost;
    this.open.delete(symbol);
    const trade: BacktestTrade = {
      symbol,
      side: p.side,
      qty: p.qty,
      entryAt: p.entryAt.getTime(),
      entryPrice: p.entryPrice,
      exitAt: at.getTime(),
      exitPrice: fill.price,
      charges: p.entryFees + exitFees,
      slippageCost: p.slippageCost + fill.slippageCost,
      pnl: gross - p.entryFees - exitFees,
      exitReason: reason,
    };
    this.trades.push(trade);
    return trade;
  }
}
