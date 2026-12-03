import type {
  AgentModel,
  EquityPoint,
  Invocation,
  ModelStats,
  Position,
  Side,
  ToolCall,
  TradeDecision,
} from "../types";
import { getInstrument, listIndices } from "./market";
import { gaussian, hashString, mulberry32, round2, roundTick, tradingDays } from "./rand";

export const STARTING_CAPITAL = 10_00_000;

// Categorical slots (dark steps) validated for CVD separation on the dark panel surface.
export const MODELS: AgentModel[] = [
  { id: "claude", name: "Claude Opus 5.5", provider: "Anthropic", modelId: "claude-opus-5-5", color: "#338ced", kind: "llm", startingCapital: STARTING_CAPITAL, cycleMinutes: 5, enabled: true },
  { id: "deepseek", name: "DeepSeek", provider: "DeepSeek", modelId: "deepseek-chat", color: "#e76624", kind: "llm", startingCapital: STARTING_CAPITAL, cycleMinutes: 5, enabled: true },
  { id: "qwen", name: "Qwen", provider: "Alibaba Cloud", modelId: "qwen-max", color: "#00a888", kind: "llm", startingCapital: STARTING_CAPITAL, cycleMinutes: 5, enabled: true },
  { id: "gemini", name: "Gemini", provider: "Google", modelId: "gemini-pro", color: "#9887ef", kind: "llm", startingCapital: STARTING_CAPITAL, cycleMinutes: 5, enabled: true },
  { id: "baseline", name: "EMA crossover", provider: "Rule-based", modelId: "ema-20-50", color: "#aab4c8", kind: "baseline", startingCapital: STARTING_CAPITAL, cycleMinutes: 15, enabled: true },
];

const TARGET_RETURN: Record<string, number> = {
  claude: 0.0842,
  deepseek: 0.0513,
  qwen: -0.0184,
  gemini: 0.0261,
  baseline: 0.0118,
  nifty: 0.0207,
};

const SESSION_OFFSETS = [0, 45, 105, 165, 225, 285, 345, 375].map((m) => m * 60); // 09:15 → 15:30
export const COMPETITION_DAYS = 22;

function curve(key: string, vol: number): EquityPoint[] {
  const rand = mulberry32(hashString("curve:" + key));
  const days = tradingDays(COMPETITION_DAYS);
  const times = days.flatMap((d) => SESSION_OFFSETS.map((o) => d + o));
  const walk = [0];
  for (let i = 1; i < times.length; i++) walk.push(walk[i - 1] + gaussian(rand) * vol);
  const n = times.length - 1;
  const target = TARGET_RETURN[key] ?? 0;
  // Brownian bridge: pin the walk to 0 at the start and the target at the end.
  return times.map((t, i) => {
    const r = walk[i] - (walk[n] * i) / n + (target * i) / n;
    return { t, equity: round2(STARTING_CAPITAL * (1 + r)) };
  });
}

const curveCache = new Map<string, EquityPoint[]>();
export function equityCurve(modelId: string): EquityPoint[] {
  if (!curveCache.has(modelId)) {
    const vol = modelId === "baseline" ? 0.0026 : modelId === "nifty" ? 0.003 : 0.0048;
    curveCache.set(modelId, curve(modelId, vol));
  }
  return curveCache.get(modelId)!;
}

const WATCH = [
  "RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "LT",
  "AXISBANK", "BAJFINANCE", "TATASTEEL", "SUNPHARMA", "NIFTY DEC FUT", "BANKNIFTY DEC FUT",
  "CRUDEOIL", "GOLD", "USDINR",
];

const OPEN_REASONS = [
  (s: string, side: Side) => `${s} closed above EMA-20 with the MACD histogram turning positive for a third bar. RSI at 58 leaves room before overbought. Going ${side} with a stop under the day's low.`,
  (s: string, side: Side) => `${s} broke the 20-day range on volume about 1.6x its average. Trend and momentum agree, so I'm taking a ${side} with a 1.5 ATR stop.`,
  (s: string, side: Side) => `${s} is ${side === "short" ? "rejecting" : "holding"} its EMA-20 while sector peers are ${side === "short" ? "weak" : "firm"}. MACD crossed ${side === "short" ? "down" : "up"} this bar. Small ${side} sized at 8% of equity.`,
  (s: string, side: Side) => `RSI on ${s} ${side === "long" ? "recovered from 32" : "rolled over from 71"}, and price is ${side === "long" ? "back above" : "back below"} the 20 EMA. Mean-reversion ${side} with a tight stop.`,
];
const CLOSE_REASONS = [
  (s: string) => `${s} hit the take-profit zone and the MACD histogram is shrinking. Booking the gain.`,
  (s: string) => `${s} lost EMA-20 on a closing basis. The setup is invalid, so I'm closing before the stop.`,
  (s: string) => `Momentum on ${s} has stalled for four bars and RSI is flattening. Freeing capital for better setups.`,
  (s: string) => `${s} reached the stop-loss level. Closing as planned.`,
];
const HOLD_REASONS = [
  "No new setups pass my filters. Existing positions are within their stop and target ranges.",
  "Nifty is chopping around the EMA-20 with low volume. Waiting for a cleaner signal.",
  "Open positions are working. Volatility is elevated before the RBI policy update, so I'm not adding risk.",
  "MACD signals are mixed across the watchlist. Holding cash.",
];
const REJECTIONS = [
  "Position would be 27% of equity. The limit is 20%.",
  "Stop-loss is missing. Every new position needs one.",
  "Daily loss limit of 2% already reached for this model.",
  "F&O exposure would exceed 2x leverage.",
  "Order arrived outside market hours (NSE closes at 15:30 IST).",
];

const decisionCache = new Map<string, { decisions: TradeDecision[]; invocations: Invocation[] }>();

function build(modelId: string) {
  const hit = decisionCache.get(modelId);
  if (hit) return hit;
  const model = MODELS.find((m) => m.id === modelId)!;
  const rand = mulberry32(hashString("decisions:" + modelId));
  const curvePts = equityCurve(modelId);
  const start = curvePts[0].t;
  const end = curvePts[curvePts.length - 1].t;
  const n = 70;
  const decisions: TradeDecision[] = [];
  const invocations: Invocation[] = [];
  const open: { symbol: string; side: Side; qty: number; price: number }[] = [];
  const skill = modelId === "claude" ? 0.64 : modelId === "deepseek" ? 0.58 : modelId === "gemini" ? 0.52 : modelId === "qwen" ? 0.44 : 0.5;

  for (let i = 0; i < n; i++) {
    // Pick a session timestamp so every decision falls inside NSE hours.
    const idx = Math.min(curvePts.length - 1, Math.floor(((i + rand() * 0.6) / n) * curvePts.length));
    const at = curvePts[idx].t + Math.floor(rand() * 30) * 60 * (idx % SESSION_OFFSETS.length === SESSION_OFFSETS.length - 1 ? 0 : 1);
    const invId = `${modelId}-inv-${String(i + 1).padStart(3, "0")}`;
    const roll = rand();
    let d: TradeDecision;
    if (open.length > 0 && roll < 0.3) {
      const p = open.splice(Math.floor(rand() * open.length), 1)[0];
      const win = rand() < skill;
      const move = (win ? 1 : -1) * (0.008 + rand() * 0.03);
      const exit = roundTick(p.price * (1 + (p.side === "long" ? move : -move)));
      d = {
        id: `${invId}-d`, modelId, invocationId: invId, at, action: "close",
        symbol: p.symbol, side: p.side, qty: p.qty, price: exit,
        pnl: round2((exit - p.price) * p.qty * (p.side === "long" ? 1 : -1)),
        reasoning: CLOSE_REASONS[Math.floor(rand() * CLOSE_REASONS.length)](p.symbol),
        risk: "approved",
      };
    } else if (roll < 0.62) {
      const symbol = WATCH[Math.floor(rand() * WATCH.length)];
      const inst = getInstrument(symbol)!;
      const side: Side = rand() < 0.72 ? "long" : "short";
      const px = roundTick(inst.ltp * (1 + (rand() - 0.5) * 0.06));
      const lot = inst.lotSize ?? 1;
      const qty = Math.max(lot, Math.round((STARTING_CAPITAL * (0.05 + rand() * 0.1)) / px / lot) * lot);
      const rejected = rand() < 0.14;
      d = {
        id: `${invId}-d`, modelId, invocationId: invId, at, action: "open",
        symbol, side, qty, price: px,
        reasoning: OPEN_REASONS[Math.floor(rand() * OPEN_REASONS.length)](symbol, side),
        risk: rejected ? "rejected" : "approved",
        riskReason: rejected ? REJECTIONS[Math.floor(rand() * REJECTIONS.length)] : undefined,
      };
      if (!rejected) open.push({ symbol, side, qty, price: px });
    } else {
      d = {
        id: `${invId}-d`, modelId, invocationId: invId, at, action: "hold",
        reasoning: HOLD_REASONS[Math.floor(rand() * HOLD_REASONS.length)],
        risk: "approved",
      };
    }
    decisions.push(d);
    invocations.push(makeInvocation(model, invId, at, d, rand));
  }
  const out = { decisions: decisions.reverse(), invocations: invocations.reverse() };
  decisionCache.set(modelId, out);
  return out;
}

function makeInvocation(model: AgentModel, id: string, at: number, d: TradeDecision, rand: () => number): Invocation {
  const nifty = listIndices()[0];
  const watch = WATCH.slice(0, 6).map((s) => {
    const i = getInstrument(s)!;
    return `${s.padEnd(12)} ltp=${i.ltp.toFixed(2)}  ema20=${(i.ltp * (0.985 + rand() * 0.03)).toFixed(2)}  macd_hist=${((rand() - 0.5) * 8).toFixed(2)}  rsi14=${(35 + rand() * 35).toFixed(1)}`;
  });
  const prompt = [
    `You are an autonomous trader on Indian markets (NSE, MCX). You manage a paper account.`,
    `Use the tools openPosition, closePosition or hold. Every new position needs a stopLoss and takeProfit.`,
    `Hard limits enforced by the risk manager: max 20% of equity per position, max 6 open positions, 2% daily loss limit, F&O leverage at most 2x.`,
    ``,
    `## Market snapshot (5-minute bars)`,
    `NIFTY 50 ${nifty.value.toFixed(2)}`,
    ...watch,
    ``,
    `## Account`,
    `equity=₹${(STARTING_CAPITAL * (1 + (rand() - 0.3) * 0.08)).toFixed(0)}  cash=₹${(STARTING_CAPITAL * (0.3 + rand() * 0.5)).toFixed(0)}  open_positions=${1 + Math.floor(rand() * 4)}`,
    ``,
    `Decide what to do now. Explain your reasoning briefly, then call exactly one tool.`,
  ].join("\n");

  const tool: ToolCall =
    d.action === "open"
      ? {
          name: "openPosition",
          args: {
            symbol: d.symbol, side: d.side, qty: d.qty,
            stopLoss: roundTick(d.price! * (d.side === "long" ? 0.975 : 1.025)),
            takeProfit: roundTick(d.price! * (d.side === "long" ? 1.05 : 0.95)),
          },
          result: d.risk === "approved" ? `Filled ${d.qty} @ ₹${d.price!.toFixed(2)} (paper)` : `Rejected by risk manager: ${d.riskReason}`,
          risk: d.risk,
        }
      : d.action === "close"
        ? { name: "closePosition", args: { symbol: d.symbol }, result: `Closed ${d.qty} @ ₹${d.price!.toFixed(2)}, P&L ₹${d.pnl!.toFixed(2)}`, risk: "approved" }
        : { name: "hold", args: {}, result: "No action taken", risk: "approved" };

  const inputTokens = 2600 + Math.floor(rand() * 900);
  const outputTokens = 180 + Math.floor(rand() * 420);
  const usdPerM = model.id === "claude" ? [4, 20] : model.kind === "baseline" ? [0, 0] : [0.6, 2.2];
  const costUsd = (inputTokens * usdPerM[0] + outputTokens * usdPerM[1]) / 1e6;
  return {
    id, modelId: model.id, at,
    latencyMs: model.kind === "baseline" ? 4 : 2200 + Math.floor(rand() * 7000),
    inputTokens: model.kind === "baseline" ? 0 : inputTokens,
    outputTokens: model.kind === "baseline" ? 0 : outputTokens,
    costInr: round2(costUsd * 88.4),
    prompt: model.kind === "baseline" ? "Rule: go long when EMA-20 crosses above EMA-50, exit on the reverse cross." : prompt,
    response: d.reasoning,
    toolCalls: [tool],
  };
}

export function decisionsFor(modelId: string): TradeDecision[] {
  return build(modelId).decisions;
}
export function invocationsFor(modelId: string): Invocation[] {
  return build(modelId).invocations;
}

export function positionsFor(modelId: string): Position[] {
  const rand = mulberry32(hashString("positions:" + modelId));
  const count = 2 + Math.floor(rand() * 3);
  const picks = [...WATCH].sort(() => rand() - 0.5).slice(0, count);
  return picks.map((symbol, i) => {
    const inst = getInstrument(symbol)!;
    const side: Side = rand() < 0.75 ? "long" : "short";
    const entry = roundTick(inst.ltp * (1 + (rand() - 0.5) * 0.05));
    const lot = inst.lotSize ?? 1;
    const qty = Math.max(lot, Math.round((STARTING_CAPITAL * (0.06 + rand() * 0.08)) / entry / lot) * lot);
    return {
      id: `${modelId}-pos-${i}`, modelId, symbol, assetClass: inst.assetClass, side, qty,
      entryPrice: entry, ltp: inst.ltp,
      stopLoss: roundTick(entry * (side === "long" ? 0.97 : 1.03)),
      takeProfit: roundTick(entry * (side === "long" ? 1.06 : 0.94)),
      openedAt: equityCurve(modelId).at(-1 - Math.floor(rand() * 30))!.t,
    };
  });
}

export function statsFor(modelId: string): ModelStats {
  const c = equityCurve(modelId);
  const last = c[c.length - 1].equity;
  const dayStart = c[c.length - SESSION_OFFSETS.length - 1]?.equity ?? c[0].equity;
  let peak = c[0].equity;
  let maxDd = 0;
  for (const p of c) {
    peak = Math.max(peak, p.equity);
    maxDd = Math.max(maxDd, (peak - p.equity) / peak);
  }
  const daily = c.filter((_, i) => i % SESSION_OFFSETS.length === SESSION_OFFSETS.length - 1).map((p) => p.equity);
  const rets = daily.slice(1).map((v, i) => v / daily[i] - 1);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length);
  const ds = decisionsFor(modelId);
  const closes = ds.filter((d) => d.action === "close");
  const pos = positionsFor(modelId);
  const unrealised = pos.reduce((a, p) => a + (p.ltp - p.entryPrice) * p.qty * (p.side === "long" ? 1 : -1), 0);
  const posValue = pos.reduce((a, p) => a + p.ltp * p.qty, 0);
  return {
    modelId,
    equity: last,
    cash: Math.max(0, last - posValue),
    returnPct: (last / STARTING_CAPITAL - 1) * 100,
    todayPct: (last / dayStart - 1) * 100,
    realisedPnl: round2(last - STARTING_CAPITAL - unrealised),
    unrealisedPnl: round2(unrealised),
    sharpe: sd === 0 ? 0 : (mean / sd) * Math.sqrt(252),
    maxDrawdownPct: maxDd * 100,
    winRate: closes.length ? (closes.filter((d) => (d.pnl ?? 0) > 0).length / closes.length) * 100 : 0,
    trades: ds.filter((d) => d.action !== "hold" && d.risk === "approved").length,
    openPositions: pos.length,
    llmCost: round2(invocationsFor(modelId).reduce((a, i) => a + i.costInr, 0)),
  };
}
