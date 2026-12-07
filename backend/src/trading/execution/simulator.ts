import { IndianCostModel, type CostModel, type FeeBreakdown, type TradeSide } from "./costs";
import { SquareRootImpactSlippage, type SlippageModel } from "./slippage";

export interface FillRequest {
  assetClass: string;
  side: TradeSide;
  /** Reference price: the last traded price. */
  price: number;
  quantity: number;
  dailyValue?: number;
}

export interface Fill {
  /** Price after slippage: worse than the reference for the trader. */
  price: number;
  slippageBps: number;
  /** Rupee cost of slippage against the reference price. */
  slippageCost: number;
  fees: FeeBreakdown;
}

/**
 * Turns an order at the last price into a realistic fill: adverse slippage,
 * then charges on the actual turnover. Pure, so the live paper broker and the
 * backtester produce identical fills for identical inputs.
 */
export class ExecutionSimulator {
  constructor(
    private readonly costs: CostModel = new IndianCostModel(),
    private readonly slippage: SlippageModel = new SquareRootImpactSlippage(),
  ) {}

  fill(req: FillRequest): Fill {
    const bps = this.slippage.bps(req);
    const direction = req.side === "buy" ? 1 : -1;
    const price = round(req.price * (1 + (direction * bps) / 10_000), 4);
    return {
      price,
      slippageBps: bps,
      slippageCost: Math.abs(price - req.price) * req.quantity,
      fees: this.costs.fees(req.assetClass, req.side, price * req.quantity),
    };
  }
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** Opening a long buys; opening a short sells. Closing does the opposite. */
export const sideFor = (position: "long" | "short", action: "open" | "close"): TradeSide =>
  (position === "long") === (action === "open") ? "buy" : "sell";
