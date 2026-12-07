// Statutory and broker charges on Indian exchange trades.
//
// Rates are the published schedules for a discount broker (2026), rounded to the
// precision that matters on a ₹10 lakh account. They are configuration, not
// law: pass a different schedule to the CostModel to model another broker.

export type TradeSide = "buy" | "sell";

export interface FeeBreakdown {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stampDuty: number;
  gst: number;
  total: number;
}

/** Percentages are fractions of turnover (0.001 = 0.1%). */
export interface ChargeSchedule {
  /** Securities / commodities transaction tax on buys and sells. */
  sttBuy: number;
  sttSell: number;
  exchangeTxn: number;
  /** Stamp duty is charged to the buyer only. */
  stampBuy: number;
}

export interface BrokerTariff {
  /** Brokerage per executed order: the lower of a flat fee and a percentage of turnover. */
  flatPerOrder: number;
  pctPerOrder: number;
  /** SEBI turnover fee, ₹10 per crore. */
  sebiFee: number;
  /** GST on brokerage, exchange and SEBI charges. */
  gst: number;
}

export const DISCOUNT_BROKER: BrokerTariff = { flatPerOrder: 20, pctPerOrder: 0.0003, sebiFee: 0.000001, gst: 0.18 };

/** Charges by asset class. Equities are held across sessions, so they pay delivery rates. */
export const NSE_SCHEDULE: Record<string, ChargeSchedule> = {
  equity: { sttBuy: 0.001, sttSell: 0.001, exchangeTxn: 0.0000297, stampBuy: 0.00015 },
  etf: { sttBuy: 0, sttSell: 0.00001, exchangeTxn: 0.0000297, stampBuy: 0.00015 },
  fno: { sttBuy: 0, sttSell: 0.0002, exchangeTxn: 0.0000173, stampBuy: 0.00002 },
  commodity: { sttBuy: 0, sttSell: 0.0001, exchangeTxn: 0.000021, stampBuy: 0.00002 },
  currency: { sttBuy: 0, sttSell: 0, exchangeTxn: 0.0000035, stampBuy: 0.000001 },
};

export interface CostModel {
  fees(assetClass: string, side: TradeSide, turnover: number): FeeBreakdown;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export class IndianCostModel implements CostModel {
  constructor(
    private readonly schedule: Record<string, ChargeSchedule> = NSE_SCHEDULE,
    private readonly tariff: BrokerTariff = DISCOUNT_BROKER,
  ) {}

  fees(assetClass: string, side: TradeSide, turnover: number): FeeBreakdown {
    const s = this.schedule[assetClass] ?? this.schedule.equity;
    const t = this.tariff;
    const brokerage = Math.min(t.flatPerOrder, turnover * t.pctPerOrder);
    const stt = turnover * (side === "buy" ? s.sttBuy : s.sttSell);
    const exchange = turnover * s.exchangeTxn;
    const sebi = turnover * t.sebiFee;
    const stampDuty = side === "buy" ? turnover * s.stampBuy : 0;
    const gst = (brokerage + exchange + sebi) * t.gst;
    const parts = { brokerage, stt, exchange, sebi, stampDuty, gst };
    const rounded = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round2(v)])) as Omit<FeeBreakdown, "total">;
    return { ...rounded, total: round2(brokerage + stt + exchange + sebi + stampDuty + gst) };
  }
}

/** No charges: for tests and for comparing gross and net results. */
export class ZeroCostModel implements CostModel {
  fees(): FeeBreakdown {
    return { brokerage: 0, stt: 0, exchange: 0, sebi: 0, stampDuty: 0, gst: 0, total: 0 };
  }
}
