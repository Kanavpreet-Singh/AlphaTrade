import Link from "next/link";
import type { Metadata } from "next";
import { getBacktests, getInstruments, getStrategies } from "@/lib/api";
import { NewBacktestForm } from "@/components/backtests/NewBacktestForm";
import { AutoRefresh } from "@/components/backtests/AutoRefresh";
import { Change, PageHeader, Panel, td, tdR, th, thR } from "@/components/ui";
import { inr, pct } from "@/lib/format";

export const metadata: Metadata = { title: "Backtests" };

const STATUS: Record<string, string> = {
  queued: "bg-porcelain text-slate",
  running: "bg-peacock-soft text-peacock",
  done: "bg-gain-soft text-gain",
  failed: "bg-loss-soft text-loss",
};

export default async function BacktestsPage() {
  const [strategies, runs, instruments] = await Promise.all([getStrategies(), getBacktests(), getInstruments()]);
  const names = new Map(strategies.map((s) => [s.id, s.name]));
  const pending = runs.some((r) => r.status === "queued" || r.status === "running");

  return (
    <div className="space-y-6">
      <PageHeader title="Backtests" />
      <AutoRefresh active={pending} />
      <Panel title="New backtest">
        <NewBacktestForm strategies={strategies} symbols={instruments.filter((i) => i.assetClass === "equity" || i.assetClass === "etf").map((i) => i.symbol)} />
      </Panel>

      <Panel title="Runs" bodyClassName="overflow-x-auto">
        {runs.length === 0 ? (
          <p className="p-5 text-sm text-slate">No backtests yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-hairline">
              <tr>
                <th className={th}>Strategy</th>
                <th className={th}>Symbols</th>
                <th className={th}>Status</th>
                <th className={thR}>Return</th>
                <th className={thR}>Sharpe</th>
                <th className={thR}>Max drawdown</th>
                <th className={thR}>Trades</th>
                <th className={thR}>Final equity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {runs.map((r) => (
                <tr key={r.id} className="hover:bg-porcelain/50">
                  <td className={td}>
                    <Link href={`/backtests/${r.id}`} className="font-medium hover:text-peacock">
                      {names.get(r.strategy) ?? r.strategy}
                    </Link>
                    <div className="text-xs text-slate">{r.interval === "1d" ? "Daily" : "5-minute"} bars from {r.from.slice(0, 10)}</div>
                  </td>
                  <td className={`${td} max-w-56 truncate`} title={r.symbols.join(", ")}>{r.symbols.join(", ")}</td>
                  <td className={td}>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[r.status]}`}>{r.status}</span>
                  </td>
                  <td className={tdR}>{r.summary ? <Change value={r.summary.totalReturnPct} /> : "–"}</td>
                  <td className={tdR}>{r.summary?.sharpe != null ? r.summary.sharpe.toFixed(2) : "–"}</td>
                  <td className={tdR}>{r.summary ? pct(-r.summary.maxDrawdownPct) : "–"}</td>
                  <td className={tdR}>{r.summary?.trades ?? "–"}</td>
                  <td className={tdR}>{r.summary ? inr(r.summary.finalEquity, 0) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}
