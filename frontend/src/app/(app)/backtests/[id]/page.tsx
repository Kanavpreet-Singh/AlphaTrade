import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getBacktest, getStrategies } from "@/lib/api";
import { BacktestChart } from "@/components/backtests/BacktestChart";
import { AutoRefresh } from "@/components/backtests/AutoRefresh";
import { Change, Panel, SideTag, Stat, td, tdR, th, thR } from "@/components/ui";
import { fmtDate, inr, pct, price } from "@/lib/format";

export async function generateMetadata({ params }: PageProps<"/backtests/[id]">) {
  const { id } = await params;
  const run = await getBacktest(id);
  return { title: run ? `Backtest: ${run.strategy}` : "Backtest" };
}

const num = (n: number | null | undefined, d = 2) => (n == null || !Number.isFinite(n) ? "–" : n.toFixed(d));
const pctOrDash = (n: number | null | undefined) => (n == null ? "–" : `${n.toFixed(2)}%`);

export default async function BacktestPage({ params }: PageProps<"/backtests/[id]">) {
  const { id } = await params;
  const [run, strategies] = await Promise.all([getBacktest(id), getStrategies()]);
  if (!run) notFound();
  const name = strategies.find((s) => s.id === run.strategy)?.name ?? run.strategy;
  const s = run.summary;
  const pending = run.status === "queued" || run.status === "running";

  return (
    <div className="space-y-6">
      <AutoRefresh active={pending} />
      <Link href="/backtests" className="inline-flex items-center gap-1.5 text-sm text-slate hover:text-ink">
        <ArrowLeft size={15} aria-hidden /> Backtests
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm text-slate">
            {run.interval === "1d" ? "Daily" : "5-minute"} bars, {run.from.slice(0, 10)} to {run.to.slice(0, 10)}, {run.symbols.join(", ")}
          </p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">{name}</h1>
          <p className="mt-1 text-sm text-slate">{s?.description ?? Object.entries(run.params).map(([k, v]) => `${k}=${v}`).join(", ")}</p>
        </div>
        {s && (
          <div className="text-right">
            <div className="num text-4xl font-bold tracking-tight">{inr(s.finalEquity, 0)}</div>
            <div>
              <Change value={s.totalReturnPct} className="font-semibold" /> on {inr(run.initialCapital, 0)}
            </div>
          </div>
        )}
      </div>

      {pending && <Panel><p className="text-sm text-slate">This backtest is {run.status}. The page updates when it finishes.</p></Panel>}
      {run.status === "failed" && <Panel><p role="alert" className="text-sm text-loss">The backtest failed: {run.error}</p></Panel>}

      {s && (
        <>
          <Panel title="Equity against Nifty 50">
            <BacktestChart curve={run.equityCurve ?? []} benchmark={run.benchmarkCurve ?? []} capital={run.initialCapital} />
          </Panel>

          <div className="stagger grid grid-cols-2 gap-x-6 gap-y-5 rounded-xl border border-hairline bg-surface/80 p-5 sm:grid-cols-4 xl:grid-cols-6">
            <Stat label="CAGR"><span className="num">{pctOrDash(s.cagrPct)}</span></Stat>
            <Stat label="Sharpe"><span className="num">{num(s.sharpe)}</span></Stat>
            <Stat label="Sortino"><span className="num">{num(s.sortino)}</span></Stat>
            <Stat label="Calmar"><span className="num">{num(s.calmar)}</span></Stat>
            <Stat label="Volatility"><span className="num">{pctOrDash(s.volatilityPct)}</span></Stat>
            <Stat label="Max drawdown"><span className="num text-loss">{pct(-s.maxDrawdownPct)}</span></Stat>
            <Stat label="VaR 95% (1 day)"><span className="num">{pctOrDash(s.var95Pct)}</span></Stat>
            <Stat label="CVaR 95%"><span className="num">{pctOrDash(s.cvar95Pct)}</span></Stat>
            <Stat label="Beta vs Nifty"><span className="num">{num(s.beta)}</span></Stat>
            <Stat label="Alpha vs Nifty"><span className="num">{pctOrDash(s.alphaPct)}</span></Stat>
            <Stat label="Win rate"><span className="num">{s.winRate.toFixed(0)}%</span></Stat>
            <Stat label="Profit factor"><span className="num">{num(s.profitFactor)}</span></Stat>
            <Stat label="Trades"><span className="num">{s.trades}</span></Stat>
            <Stat label="Expectancy"><Change value={s.expectancy} kind="inr" /></Stat>
            <Stat label="Charges paid"><span className="num">{inr(s.totalCharges, 0)}</span></Stat>
            <Stat label="Slippage"><span className="num">{inr(s.totalSlippage, 0)}</span></Stat>
            <Stat label="Blocked by risk"><span className="num">{Object.values(s.rejections).reduce((a, b) => a + b, 0)}</span></Stat>
            <Stat label="Run time"><span className="num">{run.durationMs != null ? `${run.durationMs} ms` : "–"}</span></Stat>
          </div>

          {Object.keys(s.rejections).length > 0 && (
            <Panel title="Orders blocked by the risk engine">
              <ul className="flex flex-wrap gap-2 text-sm">
                {Object.entries(s.rejections).map(([rule, n]) => (
                  <li key={rule} className="rounded-full border border-hairline px-3 py-1">
                    <code>{rule}</code> <span className="num text-slate">× {n}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title={`Trades (${run.trades?.length ?? 0})`} bodyClassName="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-hairline">
                <tr>
                  <th className={th}>Symbol</th>
                  <th className={th}>Side</th>
                  <th className={thR}>Qty</th>
                  <th className={th}>Entry</th>
                  <th className={th}>Exit</th>
                  <th className={thR}>Charges</th>
                  <th className={thR}>Net P&L</th>
                  <th className={th}>Exit reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {(run.trades ?? []).slice().reverse().slice(0, 200).map((t, i) => (
                  <tr key={i}>
                    <td className={`${td} font-medium`}>{t.symbol}</td>
                    <td className={td}><SideTag side={t.side} /></td>
                    <td className={tdR}>{t.qty}</td>
                    <td className={td}><span className="num">{price(t.entryPrice)}</span> <span className="text-xs text-slate">{fmtDate(t.entryAt)}</span></td>
                    <td className={td}><span className="num">{price(t.exitPrice)}</span> <span className="text-xs text-slate">{fmtDate(t.exitAt)}</span></td>
                    <td className={tdR}>{inr(t.charges, 0)}</td>
                    <td className={tdR}><Change value={t.pnl} kind="inr" /></td>
                    <td className={`${td} text-slate`}>{t.exitReason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        </>
      )}
    </div>
  );
}
