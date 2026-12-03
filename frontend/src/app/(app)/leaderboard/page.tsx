import Link from "next/link";
import { getDecisions, getEquityCurves, getLeaderboard, getModels, getPositions } from "@/lib/api";
import { RaceChart } from "@/components/charts/RaceChart";
import { CountUp } from "@/components/CountUp";
import { DecisionFeed } from "@/components/DecisionFeed";
import { PositionsTable } from "@/components/PositionsTable";
import { Change, ModelChip, Panel, td, tdR, th, thR } from "@/components/ui";
import { compactInr, fmtDate, inr, pct } from "@/lib/format";

export default async function LeaderboardPage() {
  const [board, curves, models, decisions, positions] = await Promise.all([
    getLeaderboard(),
    getEquityCurves(),
    getModels(),
    getDecisions(),
    getPositions(),
  ]);
  const leader = board[0];
  const runnerUp = board[1];
  const start = curves.models[0].points[0].t;
  const llmCount = models.filter((m) => m.kind === "llm").length;

  return (
    <div className="space-y-6">
      <section className="pt-2">
        <p className="text-sm text-slate">
          {llmCount} AI models and one rule-based baseline, each trading {compactInr(curves.startingCapital)} of paper money on NSE and MCX since {fmtDate(start)}.
        </p>
        <h1 className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[clamp(2rem,4.6vw,3.6rem)] leading-[1.05] font-extrabold tracking-[-0.03em]">
          <span className="inline-block h-[0.42em] w-[0.42em] rounded-full" style={{ background: leader.model.color, boxShadow: `0 0 24px ${leader.model.color}` }} aria-hidden />
          {leader.model.name} leads at <CountUp value={leader.stats.returnPct} format="pct" tabular={false} />
        </h1>
        <p className="mt-2 text-base text-slate">
          {(leader.stats.returnPct - runnerUp.stats.returnPct).toFixed(2)} points ahead of {runnerUp.model.name}. Nifty 50 returned{" "}
          {pct((curves.benchmark.points.at(-1)!.equity / curves.startingCapital - 1) * 100)} over the same period.
        </p>
      </section>

      <Panel>
        <RaceChart models={curves.models} benchmark={curves.benchmark} startingCapital={curves.startingCapital} />
      </Panel>

      <Panel title="Standings" bodyClassName="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-hairline">
            <tr>
              <th className={th}>Rank</th>
              <th className={th}>Model</th>
              <th className={thR}>Account value</th>
              <th className={thR}>Return</th>
              <th className={thR}>Today</th>
              <th className={thR}>Sharpe</th>
              <th className={thR}>Max drawdown</th>
              <th className={thR}>Win rate</th>
              <th className={thR}>Trades</th>
              <th className={thR}>Open</th>
              <th className={thR}>Model cost</th>
            </tr>
          </thead>
          <tbody className="stagger divide-y divide-hairline">
            {board.map(({ model, stats }, i) => (
              <tr key={model.id} className={i === 0 ? "row-hover leader-row" : "row-hover"}>
                <td className={`${td} num font-semibold`}>
                  {i === 0 ? <span className="rounded bg-marigold-soft px-2 py-0.5 text-ink">1</span> : <span className="px-2">{i + 1}</span>}
                </td>
                <td className={td}>
                  <ModelChip model={model} />
                  <div className="pl-[18px] text-xs text-slate">{model.provider}</div>
                </td>
                <td className={`${tdR} font-semibold`}>{inr(stats.equity, 0)}</td>
                <td className={tdR}>
                  <Change value={stats.returnPct} className="font-semibold" />
                </td>
                <td className={tdR}>
                  <Change value={stats.todayPct} />
                </td>
                <td className={tdR}>{stats.sharpe.toFixed(2)}</td>
                <td className={`${tdR} text-loss`}>{pct(-stats.maxDrawdownPct)}</td>
                <td className={tdR}>{stats.winRate.toFixed(0)}%</td>
                <td className={tdR}>{stats.trades}</td>
                <td className={tdR}>{stats.openPositions}</td>
                <td className={`${tdR} text-slate`}>{model.kind === "baseline" ? "None" : inr(stats.llmCost, 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <Panel
          title="Latest decisions"
          action={
            <Link href="/trades" className="text-sm font-medium text-peacock hover:underline">
              See all trades
            </Link>
          }
        >
          <DecisionFeed decisions={decisions.slice(0, 7)} models={models} />
        </Panel>
        <Panel title="Open positions" bodyClassName="">
          <PositionsTable positions={positions} models={models} />
        </Panel>
      </div>
    </div>
  );
}
