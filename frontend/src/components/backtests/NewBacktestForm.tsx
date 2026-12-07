"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, TriangleAlert } from "lucide-react";
import type { StrategyInfo } from "@/lib/types";
import { canSave, send } from "@/lib/client-api";

const label = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).replace("Pct", "%");
const field = "w-full rounded-lg border border-hairline bg-porcelain px-3 py-2 text-sm focus:border-peacock focus:outline-none";

export function NewBacktestForm({ strategies, symbols }: { strategies: StrategyInfo[]; symbols: string[] }) {
  const router = useRouter();
  const [strategyId, setStrategyId] = useState(strategies[0]?.id ?? "");
  const strategy = strategies.find((s) => s.id === strategyId);
  const [params, setParams] = useState<Record<string, number | boolean>>(strategy?.defaults ?? {});
  const [picked, setPicked] = useState(symbols.slice(0, 5).join(", "));
  // Empty means "one year ago"; the date is resolved on submit so render never reads the clock.
  const [from, setFrom] = useState("");
  const [interval, setBarInterval] = useState<"1d" | "5m">("1d");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = (id: string) => {
    setStrategyId(id);
    setParams(strategies.find((s) => s.id === id)?.defaults ?? {});
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const run = (await send("/backtests", "POST", {
        strategy: strategyId,
        params,
        symbols: picked.split(/[\s,]+/).filter(Boolean),
        from: from || new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10),
        interval,
      })) as { id: string } | undefined;
      if (run) router.push(`/backtests/${run.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 md:grid-cols-4">
        <label className="block md:col-span-2">
          <span className="mb-1 block text-sm text-slate">Strategy</span>
          <select className={field} value={strategyId} onChange={(e) => choose(e.target.value)}>
            {strategies.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-slate">From (default: a year ago)</span>
          <input type="date" className={field} value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block">
          <span className="mb-1 block text-sm text-slate">Bars</span>
          <select className={field} value={interval} onChange={(e) => setBarInterval(e.target.value as "1d" | "5m")}>
            <option value="1d">Daily (about a year)</option>
            <option value="5m">5-minute (last 10 days)</option>
          </select>
        </label>
      </div>
      {strategy && <p className="text-sm text-slate">{strategy.description}</p>}
      <label className="block">
        <span className="mb-1 block text-sm text-slate">Symbols (comma separated)</span>
        <input className={field} value={picked} onChange={(e) => setPicked(e.target.value)} list="bt-symbols" />
      </label>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {Object.entries(params).map(([k, v]) => (
          <label key={k} className="block">
            <span className="mb-1 block text-sm text-slate">{label(k)}</span>
            {typeof v === "boolean" ? (
              <input type="checkbox" className="h-5 w-5 accent-[var(--peacock)]" checked={v} onChange={(e) => setParams({ ...params, [k]: e.target.checked })} />
            ) : (
              <input type="number" step="any" className={`${field} num`} value={v} onChange={(e) => setParams({ ...params, [k]: Number(e.target.value) })} />
            )}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={!canSave || busy}
          className="inline-flex items-center gap-2 rounded-lg bg-peacock px-4 py-2 text-sm font-semibold text-[#141005] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FlaskConical size={16} aria-hidden /> {busy ? "Queuing…" : "Run backtest"}
        </button>
        {!canSave && <span className="text-sm text-slate">Connect the backend to run backtests. The run below uses sample data.</span>}
        {error && (
          <span role="alert" className="inline-flex items-center gap-1.5 text-sm text-loss">
            <TriangleAlert size={15} aria-hidden /> {error}
          </span>
        )}
      </div>
    </form>
  );
}
