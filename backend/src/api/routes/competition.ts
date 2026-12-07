import type { FastifyInstance } from "fastify";
import { getSettings } from "../../db";
import { cached } from "../../lib/cache";
import { ApiRouter } from "../router";
import { DecisionsQuery, InvocationsQuery, OrdersQuery, PositionsQuery } from "../schemas";
import * as v from "../views";

/** Leaderboard, models, positions, decisions and model calls (public, read-only). */
export async function competitionRoutes(app: FastifyInstance) {
  const r = new ApiRouter(app);
  const tag = "Competition";

  r.get({ url: "/api/models", tag, summary: "Competitors, with whether their API key is configured", publicCache: true }, () => v.modelsView());
  r.get({ url: "/api/leaderboard", tag, summary: "Models with statistics, ranked by return", publicCache: true }, () => cached("leaderboard", 15, v.leaderboardView));
  r.get({ url: "/api/equity-curves", tag, summary: "Aligned account-value curves plus Nifty 50 buy-and-hold", publicCache: true }, () => cached("equity-curves", 30, () => v.equityCurvesView()));
  r.get(
    { url: "/api/models/:id/analytics", tag, summary: "Full performance report for one model", description: "Sharpe, Sortino, Calmar, VaR/CVaR, alpha and beta against Nifty 50, drawdowns, trade statistics and daily returns.", publicCache: true, responses: { 404: "Unknown model" } },
    async ({ params, reply }) => (await cached(`analytics:${params.id}`, 60, () => v.analyticsView(params.id))) ?? reply.status(404).send({ error: `No model ${params.id}` }),
  );
  r.get({ url: "/api/positions", tag, summary: "Open positions marked to market", query: PositionsQuery, publicCache: true }, ({ query }) => v.positionsView(query.modelId));
  r.get({ url: "/api/orders", tag, summary: "Resting limit and stop orders, newest first", query: OrdersQuery, publicCache: true }, ({ query }) => v.ordersView(query));
  r.get({ url: "/api/decisions", tag, summary: "Decisions, newest first, cursor-paginated", query: DecisionsQuery, publicCache: true }, ({ query }) => v.decisionsView(query));
  r.get({ url: "/api/invocations", tag, summary: "Model calls with their tool calls", query: InvocationsQuery, publicCache: true }, ({ query }) => v.invocationsView(query));
  r.get({ url: "/api/invocations/:id", tag, summary: "One model call: prompt, reply, tool calls", publicCache: true, responses: { 404: "Unknown call" } }, async ({ params, reply }) => (await v.invocationByIdView(params.id)) ?? reply.status(404).send({ error: "No such call" }));
  r.get({ url: "/api/settings", tag, summary: "Risk limits and kill-switch state" }, () => getSettings());
}
