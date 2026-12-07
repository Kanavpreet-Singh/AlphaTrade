import type { FastifyInstance } from "fastify";
import { backtests } from "../../backtest/service";
import { describeStrategies } from "../../backtest/strategies";
import { cached } from "../../lib/cache";
import { OptionStrategyAnalyzer, STRATEGY_PRESETS, bsGreeks, buildPreset, impliedVol } from "../../options/analytics";
import { CompiledQuery, EXAMPLE_SCREENS, FIELDS, FUNCTIONS } from "../../screener";
import { ApiRouter } from "../router";
import { AnalyzeOptionsBody, ImpliedVolBody, ListQuery, PresetQuery, ScreenBody } from "../schemas";
import * as v from "../views";

/** Research tools: options analytics, the screener and backtest results (public). */
export async function researchRoutes(app: FastifyInstance) {
  const r = new ApiRouter(app);

  // -------------------------------------------------------------- options
  r.post({ url: "/api/options/analyze", tag: "Options", summary: "Analyse a multi-leg options position", description: "Payoff at expiry and at T+N, Greeks, max profit and loss, breakevens and probability of profit.", body: AnalyzeOptionsBody }, ({ body }) =>
    new OptionStrategyAnalyzer(body.legs, { spot: body.spot, r: body.r }).report(body.daysForward),
  );
  r.get({ url: "/api/options/presets", tag: "Options", summary: "Strategy presets", publicCache: true }, () => Object.entries(STRATEGY_PRESETS).map(([id, p]) => ({ id, name: p.name, view: p.view })));
  r.get({ url: "/api/options/presets/:id", tag: "Options", summary: "A preset's legs, priced with Black-Scholes around the spot", query: PresetQuery, responses: { 400: "Unknown preset" } }, ({ params, query }) => buildPreset(params.id, query));
  r.post({ url: "/api/options/implied-vol", tag: "Options", summary: "Implied volatility and Greeks from an option price", body: ImpliedVolBody }, ({ body: b }) => {
    const o = { type: b.type, spot: b.spot, strike: b.strike, t: b.expiryDays / 365, r: b.r };
    const vol = impliedVol(b.price, o);
    return { impliedVol: vol, greeks: vol == null ? null : bsGreeks({ ...o, vol }) };
  });

  // -------------------------------------------------------------- screener
  r.get({ url: "/api/screener/fields", tag: "Screener", summary: "Fields, functions and example screens of the query language", publicCache: true }, () => ({ fields: FIELDS, functions: FUNCTIONS, examples: EXAMPLE_SCREENS }));
  r.post({ url: "/api/screener", tag: "Screener", summary: "Run a screen", description: "Compiles the query (a 400 names the column of any error), then evaluates it on every instrument.", body: ScreenBody }, async ({ body }) => {
    const compiled = CompiledQuery.compile(body.query);
    const universe = await cached("screener:universe", 60, v.screenerUniverse);
    const t0 = performance.now();
    const matches = compiled.run(universe);
    const bySymbol = new Map(universe.map((u) => [u.symbol, u]));
    return {
      query: body.query,
      columns: compiled.columns.map((c) => c.label),
      scanned: universe.length,
      matched: matches.length,
      tookMs: +(performance.now() - t0).toFixed(2),
      results: matches.slice(0, body.limit).map((m) => {
        const u = bySymbol.get(m.symbol)!;
        return { ...m, ltp: u.ltp, changePct: u.prevClose ? (u.ltp / u.prevClose - 1) * 100 : 0, sector: u.sector ?? undefined };
      }),
    };
  });

  // -------------------------------------------------------------- backtests (reads; runs are queued via the admin API)
  r.get({ url: "/api/strategies", tag: "Backtests", summary: "Backtestable strategies with descriptions and default parameters", publicCache: true }, () => describeStrategies());
  r.get({ url: "/api/backtests", tag: "Backtests", summary: "Backtest runs, newest first", query: ListQuery }, ({ query }) => backtests.list(query.limit));
  r.get({ url: "/api/backtests/:id", tag: "Backtests", summary: "One run with its report, curves and trades", responses: { 404: "Unknown run" } }, async ({ params, reply }) => (await backtests.get(params.id)) ?? reply.status(404).send({ error: "No such backtest" }));
}
