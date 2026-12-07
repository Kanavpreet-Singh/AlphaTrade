"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Play, TriangleAlert } from "lucide-react";
import { CompiledQuery, EXAMPLE_SCREENS, FIELDS, FUNCTIONS, QueryError, type ScreenerRow } from "@/lib/screener";
import { LIVE_BACKEND } from "@/lib/client-api";
import { Change, Panel, td, tdR, th, thR } from "@/components/ui";
import { price } from "@/lib/format";

interface Result {
  symbol: string;
  sector?: string;
  ltp: number;
  changePct: number;
  values: Record<string, number | null>;
}
interface Outcome {
  columns: string[];
  results: Result[];
  scanned: number;
  matched: number;
  tookMs: number;
}

const fmt = (v: number | null | undefined) =>
  v == null ? "–" : v.toLocaleString("en-IN", { minimumFractionDigits: Math.abs(v) >= 1e5 ? 0 : 2, maximumFractionDigits: Math.abs(v) >= 1e5 ? 0 : 2 });
const took = (ms: number) => (ms < 1 ? "under 1 ms" : `${ms} ms`);

/** Run against the API when connected; otherwise in the browser on the sample universe. */
async function execute(query: string, sample: ScreenerRow[]): Promise<Outcome> {
  if (LIVE_BACKEND) {
    const res = await fetch(`${LIVE_BACKEND}/api/screener`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? `Screener failed (${res.status})`);
    return body;
  }
  const compiled = CompiledQuery.compile(query);
  const t0 = performance.now();
  const matches = compiled.run(sample);
  const tookMs = +(performance.now() - t0).toFixed(2);
  return {
    columns: compiled.columns.map((c) => c.label),
    scanned: sample.length,
    matched: matches.length,
    tookMs,
    results: matches.map((m) => {
      const r = sample.find((s) => s.symbol === m.symbol)!;
      return { ...m, ltp: r.ltp, sector: r.sector ?? undefined, changePct: (r.ltp / r.prevClose - 1) * 100 };
    }),
  };
}

export function Screener({ sample }: { sample: ScreenerRow[] }) {
  const [query, setQuery] = useState(EXAMPLE_SCREENS[0].query);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Show results for the default screen on first load.
  useEffect(() => {
    let live = true;
    execute(EXAMPLE_SCREENS[0].query, sample)
      .then((o) => live && setOutcome(o))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sample]);

  // Compile on every keystroke: syntax and type errors show before running.
  const syntax = useMemo(() => {
    try {
      CompiledQuery.compile(query);
      return null;
    } catch (e) {
      return e instanceof QueryError ? e : null;
    }
  }, [query]);

  const run = async (q = query) => {
    setBusy(true);
    setRunError(null);
    try {
      setOutcome(await execute(q, sample));
    } catch (e) {
      setRunError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Panel title="Screen">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!syntax) void run();
          }}
          className="space-y-3"
        >
          <label htmlFor="screen-query" className="sr-only">Screen query</label>
          <textarea
            id="screen-query"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !syntax) void run();
            }}
            rows={2}
            spellCheck={false}
            aria-invalid={Boolean(syntax)}
            aria-describedby="screen-error"
            className="w-full resize-y rounded-lg border border-hairline bg-porcelain px-3 py-2 font-mono text-sm focus:border-peacock focus:outline-none"
          />
          {syntax && (
            <div id="screen-error" role="status" className="font-mono text-xs text-loss">
              <div className="whitespace-pre">{query.split("\n")[0]}</div>
              <div className="whitespace-pre">{" ".repeat(Math.min(syntax.pos, query.length))}^</div>
              <div className="mt-1 inline-flex items-center gap-1.5 font-sans"><TriangleAlert size={13} aria-hidden /> {syntax.message}</div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={Boolean(syntax) || busy} className="inline-flex items-center gap-2 rounded-lg bg-peacock px-4 py-2 text-sm font-semibold text-[#141005] disabled:opacity-50">
              <Play size={15} aria-hidden /> {busy ? "Scanning…" : "Run screen"}
            </button>
            <span className="text-xs text-slate">Ctrl+Enter to run</span>
          </div>
          <div className="flex flex-wrap gap-2 pt-1" role="group" aria-label="Example screens">
            {EXAMPLE_SCREENS.map((s) => (
              <button
                key={s.name}
                type="button"
                onClick={() => {
                  setQuery(s.query);
                  void run(s.query);
                }}
                className="rounded-full border border-hairline px-3 py-1 text-sm text-slate hover:border-peacock hover:text-ink"
                title={s.query}
              >
                {s.name}
              </button>
            ))}
          </div>
        </form>
      </Panel>

      {runError && <p role="alert" className="text-sm text-loss">{runError}</p>}

      {outcome && (
        <Panel
          title={`${outcome.matched} of ${outcome.scanned} instruments match`}
          action={<span className="num text-xs text-slate">evaluated in {took(outcome.tookMs)}{LIVE_BACKEND ? "" : " (sample data, in the browser)"}</span>}
          bodyClassName="overflow-x-auto"
        >
          {outcome.results.length === 0 ? (
            <p className="p-5 text-sm text-slate">Nothing matches this screen right now.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-hairline">
                <tr>
                  <th className={th}>Symbol</th>
                  <th className={th}>Sector</th>
                  <th className={thR}>Price</th>
                  <th className={thR}>Today</th>
                  {outcome.columns.filter((c) => c !== "close").map((c) => (
                    <th key={c} className={`${thR} font-mono`}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {outcome.results.map((r) => (
                  <tr key={r.symbol} className="hover:bg-porcelain/50">
                    <td className={td}>
                      <Link href={`/markets/${encodeURIComponent(r.symbol)}`} className="font-medium hover:text-peacock">{r.symbol}</Link>
                    </td>
                    <td className={`${td} text-slate`}>{r.sector ?? "–"}</td>
                    <td className={tdR}>{price(r.ltp)}</td>
                    <td className={tdR}><Change value={r.changePct} /></td>
                    {outcome.columns.filter((c) => c !== "close").map((c) => (
                      <td key={c} className={tdR}>{fmt(r.values[c])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}

      <Panel title="Language reference">
        <div className="grid gap-6 text-sm md:grid-cols-2">
          <div>
            <h3 className="mb-2 font-semibold">Fields</h3>
            <dl className="space-y-1">
              {Object.entries(FIELDS).map(([k, f]) => (
                <div key={k} className="flex gap-3"><dt className="w-28 shrink-0 font-mono text-peacock">{k}</dt><dd className="text-slate">{f.description}</dd></div>
              ))}
            </dl>
          </div>
          <div>
            <h3 className="mb-2 font-semibold">Functions (daily bars)</h3>
            <dl className="space-y-1">
              {Object.entries(FUNCTIONS).map(([k, f]) => (
                <div key={k} className="flex gap-3">
                  <dt className="w-36 shrink-0 font-mono text-peacock">{k}({f.params.map((p) => p.name + (p.default !== undefined ? `=${p.default}` : "")).join(", ")})</dt>
                  <dd className="text-slate">{f.description}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-slate">
              Combine with <code>and</code>, <code>or</code>, <code>not</code> and parentheses; compare with <code>&lt; &lt;= &gt; &gt;= = !=</code>; arithmetic with <code>+ - * /</code>. Text compares case-insensitively.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
