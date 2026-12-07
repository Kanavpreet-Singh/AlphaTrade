import { db, getSettings } from "../db";
import { ema, last, macd, rsi } from "../indicators";
import { getCandles } from "../market/data";
import { istLabel } from "../market/hours";
import { accountState } from "../trading/portfolio";

// The system prompt is identical for every model and every cycle so it caches.
// Everything that changes lives in the user message.

export const SYSTEM_PROMPT = `You are one of several AI traders competing on AlphaTrade, a paper-trading arena on Indian markets (NSE equities and ETFs, and rupee FX). Each trader starts with ₹10,00,000 of paper money and sees the same data. Your goal is the highest risk-adjusted return over the season.

Each cycle you receive a market snapshot, your account, your open positions and your recent decisions. Decide what to do and act by calling a tool:
- openPosition to enter a long or short position now (include a stopLoss and takeProfit)
- placeOrder to wait for a price instead: a limit order enters at a better price, a stop order on a breakout
- closePosition to exit an open position
- cancelOrder to withdraw a pending order
- hold when nothing is worth doing

You may call at most two tools per cycle (for example, close one position and open another). Always call at least one; if you are unsure, call hold.

A risk manager checks every order in code before it reaches the market, and checks resting orders again when they trigger. It will block an order that breaks a limit and tell you why; you can then adjust and try again in the same cycle. Stop-losses and take-profits are enforced automatically between cycles.

How to read the snapshot:
- ltp is the last traded price (Yahoo Finance, about 15 minutes delayed).
- ema20, macdHist and rsi14 are computed on 5-minute bars; dTrend compares the price with its 20-day EMA on daily bars.
- Quantities are in shares (equities, ETFs) or units (FX, lot size shown).

Keep reasoning short and specific: cite the numbers that drove the decision. Prefer fewer, higher-quality trades. Never invent prices or symbols that are not in the snapshot.`;

const fmt = (n: number, d = 2) => n.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });

export async function buildUserPrompt(modelId: string) {
  const [settings, acct, watch] = await Promise.all([
    getSettings(),
    accountState(modelId),
    db.instrument.findMany({ where: { onWatchlist: true }, include: { quote: true }, orderBy: { symbol: "asc" } }),
  ]);

  const nifty = await db.quote.findUnique({ where: { symbol: "NIFTY 50" } });
  const vix = await db.quote.findUnique({ where: { symbol: "INDIA VIX" } });

  const rows: string[] = [];
  for (const inst of watch) {
    if (!inst.quote) continue;
    const intraday = (await getCandles(inst.symbol, "5m", 120)).map((c) => c.close);
    const daily = (await getCandles(inst.symbol, "1d", 60)).map((c) => c.close);
    const e20 = last(ema(intraday, 20));
    const mh = last(macd(intraday).hist);
    const r = last(rsi(intraday));
    const d20 = last(ema(daily, 20));
    const q = inst.quote;
    const chg = ((q.ltp - q.prevClose) / q.prevClose) * 100;
    rows.push(
      [
        inst.symbol.padEnd(11),
        `ltp=${fmt(q.ltp)}`,
        `chg=${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`,
        `ema20=${e20 != null ? fmt(e20) : "n/a"}`,
        `macdHist=${mh != null ? mh.toFixed(3) : "n/a"}`,
        `rsi14=${r != null ? r.toFixed(1) : "n/a"}`,
        `dTrend=${d20 != null ? (q.ltp > d20 ? "above" : "below") + " 20d EMA" : "n/a"}`,
        `lot=${inst.lotSize}`,
      ].join("  "),
    );
  }

  const positions = acct.positions.length
    ? acct.positions
        .map(
          (p) =>
            `${p.symbol} ${p.side} qty=${p.qty} entry=${fmt(p.entryPrice)} ltp=${fmt(p.ltp)} pnl=₹${fmt(p.unrealised)} stop=${fmt(p.stopLoss)} target=${fmt(p.takeProfit)}`,
        )
        .join("\n")
    : "none";

  const working = await db.order.findMany({ where: { modelId, status: "pending" }, orderBy: { createdAt: "asc" } });
  const workingText = working.length
    ? working.map((o) => `${o.symbol} ${o.type} ${o.side} qty=${o.quantity} trigger=${fmt(o.triggerPrice)} stop=${fmt(o.stopLoss)} target=${fmt(o.takeProfit)} until ${istLabel(o.expiresAt)}`).join("\n")
    : "none";

  const recent = await db.decision.findMany({ where: { modelId }, orderBy: { at: "desc" }, take: 5 });
  const recentText = recent.length
    ? recent
        .map((d) => `${istLabel(d.at)}: ${d.action}${d.symbol ? " " + d.symbol : ""}${d.risk === "rejected" ? ` (blocked: ${d.riskReason})` : ""}`)
        .join("\n")
    : "none yet";

  return `Time: ${istLabel()} IST
Market: Nifty 50 ${nifty ? fmt(nifty.ltp) : "n/a"}${nifty ? ` (${(((nifty.ltp - nifty.prevClose) / nifty.prevClose) * 100).toFixed(2)}%)` : ""}, India VIX ${vix ? vix.ltp.toFixed(2) : "n/a"}

## Watchlist
${rows.join("\n")}

## Account
equity=₹${fmt(acct.equity, 0)}  cash=₹${fmt(acct.cash, 0)}  today=${acct.todayPct >= 0 ? "+" : ""}${acct.todayPct.toFixed(2)}%  return=${(((acct.equity - acct.model.startingCapital) / acct.model.startingCapital) * 100).toFixed(2)}%

## Open positions
${positions}

## Pending orders
${workingText}

## Risk limits
max ${settings.maxPositionPct}% of equity per position, max ${settings.maxOpen} open positions, daily loss limit ${settings.dailyLossPct}%, FX leverage at most ${settings.maxLeverage}x${settings.requireStop ? ", stop-loss required" : ""}

## Your recent decisions
${recentText}

Decide now.`;
}
