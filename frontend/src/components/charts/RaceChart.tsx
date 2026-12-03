"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import clsx from "clsx";
import type { AgentModel, EquityPoint } from "@/lib/types";
import { fmtDate, fmtDateTime, pct } from "@/lib/format";

type Series = { id: string; name: string; color: string; dashed?: boolean; points: EquityPoint[] };

const HEIGHT = 380;
const MARGIN = { top: 14, right: 8, bottom: 0, left: 0 };
const X_AXIS_H = 28;
const LABEL_COL = 168;

// Calendar-day windows, so ranges work for any snapshot frequency.
const RANGES = [
  { key: "1w", label: "1W", days: 7 },
  { key: "2w", label: "2W", days: 14 },
  { key: "all", label: "Since start", days: Infinity },
] as const;
const istDay = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(t * 1000);

function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia("(prefers-reduced-motion: reduce)");
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => true,
  );
}

export function RaceChart({
  models,
  benchmark,
  startingCapital,
}: {
  models: { model: AgentModel; points: EquityPoint[] }[];
  benchmark: { name: string; points: EquityPoint[] };
  startingCapital: number;
}) {
  const [range, setRange] = useState<(typeof RANGES)[number]["key"]>("all");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const reduced = useReducedMotion();

  const series: Series[] = useMemo(
    () => [
      ...models.map(({ model, points }) => ({
        id: model.id,
        name: model.name,
        color: model.color,
        dashed: model.kind === "baseline",
        points,
      })),
      { id: "nifty", name: `${benchmark.name} (buy & hold)`, color: "#e8ecff", dashed: true, points: benchmark.points },
    ],
    [models, benchmark],
  );

  const days = RANGES.find((r) => r.key === range)!.days;
  const rows = useMemo(() => {
    const pts = series[0].points;
    const n = pts.length;
    const cutoff = n && Number.isFinite(days) ? pts[n - 1].t - days * 86_400 : -Infinity;
    const from = Math.max(0, pts.findIndex((p) => p.t >= cutoff));
    const out: Record<string, number>[] = [];
    for (let i = from; i < n; i++) {
      const row: Record<string, number> = { i, t: series[0].points[i].t };
      for (const s of series) row[s.id] = (s.points[i].equity / startingCapital - 1) * 100;
      out.push(row);
    }
    return out;
  }, [series, days, startingCapital]);

  const visible = series.filter((s) => !hidden.has(s.id));
  const [yMin, yMax] = useMemo(() => {
    let lo = 0;
    let hi = 0;
    for (const r of rows) for (const s of visible) {
      lo = Math.min(lo, r[s.id]);
      hi = Math.max(hi, r[s.id]);
    }
    return [Math.floor(lo - 0.5), Math.ceil(hi + 0.5)];
  }, [rows, visible]);

  // Direct labels at the right edge, nudged apart so they never overlap.
  const labels = useMemo(() => {
    const plotTop = MARGIN.top;
    const plotH = HEIGHT - MARGIN.top - MARGIN.bottom - X_AXIS_H;
    const last = rows[rows.length - 1];
    if (!last) return [];
    const items = visible
      .map((s) => ({ s, v: last[s.id], y: plotTop + ((yMax - last[s.id]) / (yMax - yMin)) * plotH }))
      .sort((a, b) => a.y - b.y);
    const GAP = 34;
    for (let i = 1; i < items.length; i++) items[i].y = Math.max(items[i].y, items[i - 1].y + GAP);
    const overflow = items.length ? items[items.length - 1].y - (HEIGHT - X_AXIS_H - 8) : 0;
    if (overflow > 0) items.forEach((it) => (it.y -= overflow));
    return items;
  }, [rows, visible, yMin, yMax]);

  const dayTicks = useMemo(() => {
    // First point of each IST trading day, thinned to about eight labels.
    const firsts: number[] = [];
    let prev = "";
    for (const r of rows) {
      const d = istDay(r.t);
      if (d !== prev) firsts.push(r.i);
      prev = d;
    }
    const step = Math.max(1, Math.ceil(firsts.length / 8));
    return firsts.filter((_, k) => k % step === 0);
  }, [rows]);

  const tByI = useMemo(() => new Map(rows.map((r) => [r.i, r.t])), [rows]);

  if (series[0].points.length < 2) {
    return (
      <div className="flex h-64 flex-col items-center justify-center text-center">
        <p className="font-semibold">The race starts with the first trading session</p>
        <p className="mt-1 max-w-md text-sm text-slate">Account values are recorded every five minutes while NSE is open. The chart appears once there are at least two snapshots.</p>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Legend. Select a series to show or hide it.">
          {series.map((s) => {
            const off = hidden.has(s.id);
            return (
              <li key={s.id}>
                <button
                  aria-pressed={!off}
                  onClick={() =>
                    setHidden((h) => {
                      const n = new Set(h);
                      if (n.has(s.id)) n.delete(s.id);
                      else n.add(s.id);
                      return n;
                    })
                  }
                  className={clsx("flex items-center gap-2 text-sm", off ? "text-slate line-through" : "text-ink")}
                >
                  <svg width="18" height="8" aria-hidden>
                    <line x1="1" y1="4" x2="17" y2="4" stroke={off ? "#2c3666" : s.color} strokeWidth="2.5" strokeDasharray={s.dashed ? "4 3" : undefined} strokeLinecap="round" />
                  </svg>
                  {s.name}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex gap-1 rounded-lg bg-porcelain p-1" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button
              key={r.key}
              aria-pressed={range === r.key}
              onClick={() => setRange(r.key)}
              className={clsx(
                "rounded-md px-2.5 py-1 text-sm font-medium",
                range === r.key ? "bg-surface text-ink shadow-[0_0_0_1px_var(--hairline)]" : "text-slate hover:text-ink",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative" style={{ height: HEIGHT }}>
        <div className="absolute inset-0" style={{ right: LABEL_COL }}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={MARGIN}>
              <CartesianGrid vertical={false} stroke="#1c2650" />
              <XAxis
                dataKey="i"
                type="number"
                domain={["dataMin", "dataMax"]}
                ticks={dayTicks}
                tickFormatter={(i) => fmtDate(tByI.get(i) ?? 0)}
                tick={{ fill: "#8c96c4", fontSize: 12 }}
                axisLine={{ stroke: "#2c3666" }}
                tickLine={false}
                height={X_AXIS_H}
              />
              <YAxis
                domain={[yMin, yMax]}
                tickFormatter={(v) => `${v > 0 ? "+" : ""}${v}%`}
                tick={{ fill: "#8c96c4", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={48}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ stroke: "#8c96c4", strokeWidth: 1, strokeDasharray: "3 3" }}
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const items = [...payload].sort((a, b) => Number(b.value) - Number(a.value));
                  return (
                    <div className="rounded-lg border border-hairline bg-surface px-3 py-2 text-sm shadow-lg">
                      <div className="mb-1.5 text-xs text-slate">{fmtDateTime(tByI.get(Number(label)) ?? 0)} IST</div>
                      {items.map((p) => {
                        const s = series.find((x) => x.id === p.dataKey)!;
                        const v = Number(p.value);
                        return (
                          <div key={s.id} className="flex items-center justify-between gap-6 py-0.5">
                            <span className="flex items-center gap-2">
                              <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                              {s.name}
                            </span>
                            <span className="num font-medium">{pct(v)}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }}
              />
              {visible.map((s) => (
                <Line
                  key={s.id}
                  dataKey={s.id}
                  stroke={s.color}
                  strokeWidth={s.id === labels[0]?.s.id ? 2.75 : 2}
                  strokeDasharray={s.dashed ? "5 4" : undefined}
                  dot={false}
                  activeDot={{ r: 4.5, stroke: "#0c1433", strokeWidth: 2 }}
                  isAnimationActive={!reduced}
                  animationDuration={1100}
                  animationEasing="ease-out"
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
        <ul className="pointer-events-none absolute top-0 right-0 h-full" style={{ width: LABEL_COL }} aria-hidden>
          {labels.map(({ s, v, y }) => (
            <li key={s.id} className="absolute left-3 -translate-y-1/2 leading-tight" style={{ top: y }}>
              <span className="flex items-center gap-1.5 text-[0.8rem] text-slate">
                <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                {s.name.replace(" (buy & hold)", "")}
              </span>
              <span className="num block pl-3.5 text-sm font-semibold text-ink">{pct(v)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
