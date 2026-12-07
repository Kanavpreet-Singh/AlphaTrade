import type { TradeSide } from "./costs";

export interface SlippageInput {
  assetClass: string;
  side: TradeSide;
  price: number;
  quantity: number;
  /** Average traded value per session in rupees, if known. */
  dailyValue?: number;
}

export interface SlippageModel {
  /** Adverse price move in basis points for this order. */
  bps(input: SlippageInput): number;
}

/** Half the typical bid-ask spread, in basis points, by asset class. */
const HALF_SPREAD_BPS: Record<string, number> = { equity: 2, etf: 3, fno: 1, commodity: 2, currency: 0.5 };

/**
 * Half-spread plus square-root market impact:
 *
 *   slippage(bps) = halfSpread + k * sqrt(orderValue / dailyValue) * 10_000
 *
 * The square-root law is the standard empirical model of market impact: cost
 * grows with the square root of the share of daily volume an order takes.
 * Capped so a missing or tiny volume figure can't produce absurd fills.
 */
export class SquareRootImpactSlippage implements SlippageModel {
  constructor(
    private readonly impactCoefficient = 0.1,
    private readonly capBps = 50,
  ) {}

  bps({ assetClass, price, quantity, dailyValue }: SlippageInput) {
    const spread = HALF_SPREAD_BPS[assetClass] ?? 2;
    const participation = dailyValue && dailyValue > 0 ? (price * quantity) / dailyValue : 0;
    const impact = this.impactCoefficient * Math.sqrt(participation) * 10_000;
    return Math.min(this.capBps, spread + impact);
  }
}

export class NoSlippage implements SlippageModel {
  bps() {
    return 0;
  }
}
