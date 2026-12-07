// Options pricing and multi-leg strategy analysis.
// Dependency-free and shared verbatim with the frontend
// (frontend/src/lib/options.ts); CI fails if the two copies differ.
//
// Conventions: time in years, rates and volatility as fractions (0.15 = 15%),
// quantities in units (lots × lot size). Theta is per calendar day, vega and
// rho per one percentage point.

export type OptionType = "CE" | "PE";
export type LegSide = "buy" | "sell";

export interface Greeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
}

// ---------------------------------------------------------------- Black-Scholes

/** Standard normal CDF (Hart / West double-precision algorithm, |error| < 1e-14). */
export function normCdf(x: number): number {
  const z = Math.abs(x);
  let c: number;
  if (z > 37) c = 0;
  else {
    const e = Math.exp((-z * z) / 2);
    if (z < 7.07106781186547) {
      const n = ((((((0.0352624965998911 * z + 0.700383064443688) * z + 6.37396220353165) * z + 33.912866078383) * z + 112.079291497871) * z + 221.213596169931) * z + 220.206867912376);
      const d = (((((((0.0883883476483184 * z + 1.75566716318264) * z + 16.064177579207) * z + 86.7807322029461) * z + 296.564248779674) * z + 637.333633378831) * z + 793.826512519948) * z + 440.413735824752);
      c = (e * n) / d;
    } else {
      const f = z + 1 / (z + 2 / (z + 3 / (z + 4 / (z + 0.65))));
      c = e / f / 2.506628274631;
    }
  }
  return x <= 0 ? c : 1 - c;
}

export const normPdf = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);

export interface BsInput {
  type: OptionType;
  spot: number;
  strike: number;
  /** Years to expiry. */
  t: number;
  /** Annual volatility. */
  vol: number;
  /** Risk-free rate. */
  r: number;
  /** Continuous dividend yield. */
  q?: number;
}

const intrinsic = (type: OptionType, spot: number, strike: number) => Math.max(0, type === "CE" ? spot - strike : strike - spot);

function d1d2({ spot, strike, t, vol, r, q = 0 }: BsInput) {
  const sq = vol * Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (r - q + (vol * vol) / 2) * t) / sq;
  return { d1, d2: d1 - sq };
}

export function bsPrice(o: BsInput): number {
  if (o.t <= 0 || o.vol <= 0) return intrinsic(o.type, o.spot, o.strike);
  const { d1, d2 } = d1d2(o);
  const q = o.q ?? 0;
  const df = Math.exp(-o.r * o.t);
  const dq = Math.exp(-q * o.t);
  return o.type === "CE" ? o.spot * dq * normCdf(d1) - o.strike * df * normCdf(d2) : o.strike * df * normCdf(-d2) - o.spot * dq * normCdf(-d1);
}

export function bsGreeks(o: BsInput): Greeks {
  if (o.t <= 0 || o.vol <= 0) {
    const itm = o.type === "CE" ? o.spot > o.strike : o.spot < o.strike;
    return { delta: itm ? (o.type === "CE" ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  const { d1, d2 } = d1d2(o);
  const q = o.q ?? 0;
  const sqrtT = Math.sqrt(o.t);
  const df = Math.exp(-o.r * o.t);
  const dq = Math.exp(-q * o.t);
  const pdf = normPdf(d1);
  const call = o.type === "CE";
  const delta = call ? dq * normCdf(d1) : dq * (normCdf(d1) - 1);
  const gamma = (dq * pdf) / (o.spot * o.vol * sqrtT);
  const vega = (o.spot * dq * pdf * sqrtT) / 100;
  const thetaYear = call
    ? (-o.spot * dq * pdf * o.vol) / (2 * sqrtT) - o.r * o.strike * df * normCdf(d2) + q * o.spot * dq * normCdf(d1)
    : (-o.spot * dq * pdf * o.vol) / (2 * sqrtT) + o.r * o.strike * df * normCdf(-d2) - q * o.spot * dq * normCdf(-d1);
  const rho = (call ? o.strike * o.t * df * normCdf(d2) : -o.strike * o.t * df * normCdf(-d2)) / 100;
  return { delta, gamma, theta: thetaYear / 365, vega, rho };
}

/**
 * Implied volatility: Newton-Raphson from a Brenner-Subrahmanyam seed, falling
 * back to bisection when vega is too small for Newton to be stable.
 * Returns null when the price is outside no-arbitrage bounds.
 */
export function impliedVol(price: number, o: Omit<BsInput, "vol">, tol = 1e-7): number | null {
  if (o.t <= 0 || price <= 0) return null;
  const lower = Math.max(0, o.type === "CE" ? o.spot - o.strike * Math.exp(-o.r * o.t) : o.strike * Math.exp(-o.r * o.t) - o.spot);
  const upper = o.type === "CE" ? o.spot : o.strike * Math.exp(-o.r * o.t);
  if (price < lower - tol || price > upper + tol) return null;

  let vol = Math.min(3, Math.max(0.01, Math.sqrt((2 * Math.PI) / o.t) * (price / o.spot)));
  for (let i = 0; i < 50; i++) {
    const diff = bsPrice({ ...o, vol }) - price;
    if (Math.abs(diff) < tol) return vol;
    const vega = bsGreeks({ ...o, vol }).vega * 100;
    if (vega < 1e-8) break;
    const next = vol - diff / vega;
    if (!(next > 0 && next < 5)) break;
    vol = next;
  }
  let lo = 1e-4;
  let hi = 5;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (bsPrice({ ...o, vol: mid }) > price) hi = mid;
    else lo = mid;
    if (hi - lo < tol) break;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------- strategies

export interface StrategyLeg {
  /** "FUT" legs pay spot - strike (strike = entry price). */
  type: OptionType | "FUT";
  side: LegSide;
  strike: number;
  /** Units, positive. */
  qty: number;
  /** Price paid or received per unit. */
  premium: number;
  /** Volatility used to value the leg before expiry. */
  vol: number;
  /** Days to this leg's expiry. */
  expiryDays: number;
}

export interface MarketAssumptions {
  spot: number;
  r: number;
  q?: number;
}

export interface PayoffPoint {
  spot: number;
  expiry: number;
  /** Mark-to-model P&L at the evaluation date (T+n), before expiry. */
  today: number;
}

export interface StrategyReport {
  netPremium: number; // positive = credit received
  maxProfit: number | null; // null = unlimited
  maxLoss: number | null; // null = unlimited (as a negative number otherwise)
  breakevens: number[];
  probabilityOfProfit: number;
  greeks: Greeks;
  riskReward: number | null;
  curve: PayoffPoint[];
}

const sign = (s: LegSide) => (s === "buy" ? 1 : -1);

/** A multi-leg position analysed as one unit (payoff, Greeks, risk metrics). */
export class OptionStrategyAnalyzer {
  constructor(
    readonly legs: readonly StrategyLeg[],
    readonly market: MarketAssumptions,
  ) {
    if (!legs.length) throw new Error("A strategy needs at least one leg.");
  }

  /** P&L at the nearest expiry, for an underlying price. */
  payoffAtExpiry(spot: number): number {
    const first = Math.min(...this.legs.map((l) => l.expiryDays));
    return this.valueAt(spot, first);
  }

  /** Mark-to-model P&L `daysForward` days from now. Legs that have expired pay intrinsic. */
  valueAt(spot: number, daysForward = 0): number {
    let pnl = 0;
    for (const l of this.legs) {
      const remaining = (l.expiryDays - daysForward) / 365;
      const value =
        l.type === "FUT"
          ? spot
          : bsPrice({ type: l.type, spot, strike: l.strike, t: Math.max(0, remaining), vol: l.vol, r: this.market.r, q: this.market.q });
      const entry = l.type === "FUT" ? l.strike : l.premium;
      pnl += sign(l.side) * (value - entry) * l.qty;
    }
    return pnl;
  }

  greeks(spot = this.market.spot, daysForward = 0): Greeks {
    const total: Greeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
    for (const l of this.legs) {
      const s = sign(l.side) * l.qty;
      if (l.type === "FUT") {
        total.delta += s;
        continue;
      }
      const g = bsGreeks({ type: l.type, spot, strike: l.strike, t: Math.max(0, (l.expiryDays - daysForward) / 365), vol: l.vol, r: this.market.r, q: this.market.q });
      total.delta += s * g.delta;
      total.gamma += s * g.gamma;
      total.theta += s * g.theta;
      total.vega += s * g.vega;
      total.rho += s * g.rho;
    }
    return total;
  }

  /** Premium received (positive) or paid (negative) to open. */
  get netPremium() {
    return this.legs.reduce((a, l) => a + (l.type === "FUT" ? 0 : -sign(l.side) * l.premium * l.qty), 0);
  }

  /** Price range for charts: ±`width` standard deviations at the nearest expiry, at least ±15%. */
  range(width = 3): [number, number] {
    const { spot } = this.market;
    const days = Math.min(...this.legs.map((l) => l.expiryDays));
    const vol = Math.max(...this.legs.map((l) => l.vol), 0.1);
    const move = Math.max(0.15, width * vol * Math.sqrt(Math.max(days, 1) / 365));
    const strikes = this.legs.map((l) => l.strike);
    return [Math.max(0.01, Math.min(spot * (1 - move), ...strikes.map((k) => k * 0.95))), Math.max(spot * (1 + move), ...strikes.map((k) => k * 1.05))];
  }

  curve(points = 201, daysForward = 0): PayoffPoint[] {
    const [lo, hi] = this.range();
    const step = (hi - lo) / (points - 1);
    return Array.from({ length: points }, (_, i) => {
      const s = lo + i * step;
      return { spot: s, expiry: this.payoffAtExpiry(s), today: this.valueAt(s, daysForward) };
    });
  }

  /** Prices where the expiry payoff crosses zero, by linear interpolation on a fine grid. */
  breakevens(points = 4001): number[] {
    const [lo, hi] = this.range(5);
    const step = (hi - lo) / (points - 1);
    const out: number[] = [];
    let prevS = lo;
    let prev = this.payoffAtExpiry(lo);
    for (let i = 1; i < points; i++) {
      const s = lo + i * step;
      const v = this.payoffAtExpiry(s);
      if ((prev < 0 && v >= 0) || (prev > 0 && v <= 0)) out.push(prevS + (s - prevS) * (Math.abs(prev) / (Math.abs(prev) + Math.abs(v))));
      prev = v;
      prevS = s;
    }
    return out.map((b) => Math.round(b * 100) / 100);
  }

  /**
   * Max profit and loss at expiry. The payoff is piecewise linear between
   * strikes, so extremes occur at a strike or at 0 / infinity; the slope beyond
   * the highest strike tells whether the far end is unbounded.
   */
  extremes(): { maxProfit: number | null; maxLoss: number | null } {
    const strikes = [...new Set(this.legs.map((l) => l.strike))].sort((a, b) => a - b);
    const candidates = [0, ...strikes].map((s) => this.payoffAtExpiry(s));
    const top = strikes.at(-1)! * 2 + 1;
    const slope = this.payoffAtExpiry(top + 1) - this.payoffAtExpiry(top);
    const farRight = this.payoffAtExpiry(top);
    const best = Math.max(...candidates, farRight);
    const worst = Math.min(...candidates, farRight);
    return {
      maxProfit: slope > 1e-9 ? null : best,
      maxLoss: slope < -1e-9 ? null : worst,
    };
  }

  /**
   * Probability the strategy is profitable at the nearest expiry, assuming the
   * underlying is lognormal with the average leg volatility (risk-neutral drift).
   */
  probabilityOfProfit(steps = 2000): number {
    const { spot, r } = this.market;
    const t = Math.max(1, Math.min(...this.legs.map((l) => l.expiryDays))) / 365;
    const vol = this.legs.reduce((a, l) => a + l.vol, 0) / this.legs.length || 0.15;
    const mu = Math.log(spot) + (r - (vol * vol) / 2) * t;
    const sd = vol * Math.sqrt(t);
    // Integrate the lognormal density over price buckets where the payoff is positive.
    let p = 0;
    const lo = mu - 6 * sd;
    const dz = (12 * sd) / steps;
    for (let i = 0; i < steps; i++) {
      const a = lo + i * dz;
      if (this.payoffAtExpiry(Math.exp(a + dz / 2)) > 0) p += normCdf((a + dz - mu) / sd) - normCdf((a - mu) / sd);
    }
    return Math.min(1, Math.max(0, p));
  }

  report(daysForward = 0): StrategyReport {
    const { maxProfit, maxLoss } = this.extremes();
    return {
      netPremium: this.netPremium,
      maxProfit,
      maxLoss,
      breakevens: this.breakevens(),
      probabilityOfProfit: this.probabilityOfProfit(),
      greeks: this.greeks(this.market.spot, daysForward),
      riskReward: maxProfit != null && maxLoss != null && maxLoss < 0 ? maxProfit / -maxLoss : null,
      curve: this.curve(201, daysForward),
    };
  }
}

// ---------------------------------------------------------------- presets

export interface PresetInput {
  spot: number;
  /** Distance between listed strikes (50 for Nifty). */
  strikeStep: number;
  vol: number;
  r: number;
  expiryDays: number;
  /** Units per lot (Nifty: 75). */
  lotSize: number;
  lots?: number;
}

type Leg = Omit<StrategyLeg, "premium" | "vol" | "expiryDays" | "qty"> & { lotsMultiplier?: number };

export const STRATEGY_PRESETS: Record<string, { name: string; view: "bullish" | "bearish" | "neutral" | "volatile"; legs: (atm: number, w: number) => Leg[] }> = {
  "long-call": { name: "Long call", view: "bullish", legs: (k) => [{ type: "CE", side: "buy", strike: k }] },
  "long-put": { name: "Long put", view: "bearish", legs: (k) => [{ type: "PE", side: "buy", strike: k }] },
  "bull-call-spread": { name: "Bull call spread", view: "bullish", legs: (k, w) => [{ type: "CE", side: "buy", strike: k }, { type: "CE", side: "sell", strike: k + 2 * w }] },
  "bear-put-spread": { name: "Bear put spread", view: "bearish", legs: (k, w) => [{ type: "PE", side: "buy", strike: k }, { type: "PE", side: "sell", strike: k - 2 * w }] },
  "long-straddle": { name: "Long straddle", view: "volatile", legs: (k) => [{ type: "CE", side: "buy", strike: k }, { type: "PE", side: "buy", strike: k }] },
  "short-strangle": { name: "Short strangle", view: "neutral", legs: (k, w) => [{ type: "CE", side: "sell", strike: k + 4 * w }, { type: "PE", side: "sell", strike: k - 4 * w }] },
  "iron-condor": {
    name: "Iron condor",
    view: "neutral",
    legs: (k, w) => [
      { type: "PE", side: "buy", strike: k - 6 * w },
      { type: "PE", side: "sell", strike: k - 3 * w },
      { type: "CE", side: "sell", strike: k + 3 * w },
      { type: "CE", side: "buy", strike: k + 6 * w },
    ],
  },
  "long-butterfly": {
    name: "Long call butterfly",
    view: "neutral",
    legs: (k, w) => [
      { type: "CE", side: "buy", strike: k - 2 * w },
      { type: "CE", side: "sell", strike: k, lotsMultiplier: 2 },
      { type: "CE", side: "buy", strike: k + 2 * w },
    ],
  },
};

/** Build a preset's legs around the at-the-money strike, priced with Black-Scholes. */
export function buildPreset(id: string, p: PresetInput): StrategyLeg[] {
  const preset = STRATEGY_PRESETS[id];
  if (!preset) throw new Error(`Unknown preset "${id}".`);
  const atm = Math.round(p.spot / p.strikeStep) * p.strikeStep;
  return preset.legs(atm, p.strikeStep).map((l) => {
    const t = p.expiryDays / 365;
    const premium = l.type === "FUT" ? l.strike : bsPrice({ type: l.type, spot: p.spot, strike: l.strike, t, vol: p.vol, r: p.r });
    return { type: l.type, side: l.side, strike: l.strike, qty: p.lotSize * (p.lots ?? 1) * (l.lotsMultiplier ?? 1), premium: Math.round(premium * 100) / 100, vol: p.vol, expiryDays: p.expiryDays };
  });
}
