import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getDecisions, getEquityCurves, getLeaderboard, getModels, getOrders, getPositions } from "@/lib/api";
import { EquityChart } from "@/components/charts/EquityChart";
import { CountUp } from "@/components/CountUp";
import { DecisionFeed } from "@/components/DecisionFeed";
import { PositionsTable } from "@/components/PositionsTable";
import { OrdersTable } from "@/components/OrdersTable";
import { Change, Panel, Stat } from "@/components/ui";
import { inr, pct } from "@/lib/format";

export async function generateMetadata({ params }: PageProps<"/models/[id]">) {
  const { id } = await params;
  const m = (await getModels()).find((x) => x.id === id);
  return { title: m?.name ?? "Model" };
}

export default async function ModelPage({ params }: PageProps<"/models/[id]">) {
  const { id } = await params;
  const [board, curves, models, positions, decisions, orders] = await Promise.all([
    getLeaderboard(),
    getEquityCurves(),
    getModels(),
    getPositions(id),
    getDecisions({ modelId: id }),
    getOrders({ modelId: id }),
  ]);
  const rank = board.findIndex((b) => b.model.id === id);
  if (rank < 0) notFound();
  const { model, stats } = board[rank];
  const points = curves.models.find((c) => c.model.id === id)!.points;
  const blocked = decisions.filter((d) => d.risk === "rejected").length;

  return (
    <div className="space-y-6">
      <Link href="/models" className="inline-flex items-center gap-1.5 text-sm text-slate hover:text-ink">
        <ArrowLeft size={15} aria-hidden /> Models
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm text-slate">
            Rank {rank + 1} of {board.length}, {model.provider}
          </p>
          <h1 className="mt-1 flex items-center gap-3 text-3xl font-extrabold tracking-tight">
            <span className="h-4 w-4 rounded-full" style={{ background: model.color, boxShadow: `0 0 18px ${model.color}` }} aria-hidden />
            {model.name}
          </h1>
          <p className="mt-1 text-sm text-slate">
            <code>{model.modelId}</code>, decides every {model.cycleMinutes} minutes during market hours
          </p>
        </div>
        <div className="text-right">
          <div className="text-4xl font-bold tracking-tight"><CountUp value={stats.equity} format="inr0" tabular={false} /></div>
          <div>
            <Change value={stats.returnPct} className="font-semibold" /> since start, <Change value={stats.todayPct} /> today
          </div>
        </div>
      </div>

      <Panel title="Account value">
        <EquityChart points={points} color={model.color} startingCapital={curves.startingCapital} />
      </Panel>

      <div className="stagger grid grid-cols-2 gap-x-6 gap-y-5 rounded-xl border border-hairline bg-surface/80 p-5 sm:grid-cols-4 xl:grid-cols-6">
        <Stat label="Cash"><span className="num">{inr(stats.cash, 0)}</span></Stat>
        <Stat label="Realised P&L"><Change value={stats.realisedPnl} kind="inr" /></Stat>
        <Stat label="Unrealised P&L"><Change value={stats.unrealisedPnl} kind="inr" /></Stat>
        <Stat label="Sharpe"><span className="num">{stats.sharpe.toFixed(2)}</span></Stat>
        {stats.sortino != null && <Stat label="Sortino"><span className="num">{stats.sortino.toFixed(2)}</span></Stat>}
        {stats.profitFactor !== undefined && <Stat label="Profit factor"><span className="num">{stats.profitFactor == null ? "–" : stats.profitFactor.toFixed(2)}</span></Stat>}
        <Stat label="Max drawdown"><span className="num text-loss">{pct(-stats.maxDrawdownPct)}</span></Stat>
        <Stat label="Win rate"><span className="num">{stats.winRate.toFixed(0)}%</span></Stat>
        <Stat label="Blocked by risk"><span className="num">{blocked}</span></Stat>
        {stats.chargesPaid != null && <Stat label="Charges paid"><span className="num">{inr(stats.chargesPaid, 0)}</span></Stat>}
        <Stat label="Model cost"><span className="num">{model.kind === "baseline" ? "None" : inr(stats.llmCost, 0)}</span></Stat>
      </div>

      <Panel title="Open positions" bodyClassName="">
        <PositionsTable positions={positions} models={models} showModel={false} />
      </Panel>

      <Panel title="Limit and stop orders" bodyClassName="overflow-x-auto">
        <OrdersTable orders={orders.slice(0, 20)} />
      </Panel>

      <Panel
        title="Decisions and reasoning"
        action={
          <Link href={`/trades?model=${model.id}`} className="text-sm font-medium text-peacock hover:underline">
            Filter in Trades
          </Link>
        }
      >
        <DecisionFeed decisions={decisions.slice(0, 25)} models={models} showModel={false} />
      </Panel>
    </div>
  );
}
