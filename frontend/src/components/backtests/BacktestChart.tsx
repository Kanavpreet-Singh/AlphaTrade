"use client";

import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EquityPoint } from "@/lib/types";
import { compactInr, fmtDate, inr } from "@/lib/format";

const STRATEGY = "#f2b33d";
const BENCH = "#8c96c4";

/** Forward-fill the benchmark onto the strategy's timestamps. */
function align(curve: EquityPoint[], benchmark: EquityPoint[]) {
  const out: { t: number; strategy: number; nifty?: number }[] = [];
  let j = 0;
  let last: number | undefined;
  for (const p of curve) {
    while (j < benchmark.length && benchmark[j].t <= p.t) last = benchmark[j++].equity;
    out.push({ t: p.t, strategy: p.equity, nifty: last });
  }
  return out;
}

/** Strategy equity against Nifty 50 buy-and-hold, on the strategy's time grid. */
export function BacktestChart({ curve, benchmark, capital }: { curve: EquityPoint[]; benchmark: EquityPoint[]; capital: number }) {
  if (curve.length < 2) return <p className="flex h-72 items-center justify-center text-sm text-slate">No equity curve for this run.</p>;
  const data = align(curve, benchmark);
  const values = data.flatMap((d) => [d.strategy, d.nifty ?? d.strategy]);
  const lo = Math.min(capital, ...values);
  const hi = Math.max(capital, ...values);
  const pad = (hi - lo) * 0.08 || capital * 0.01;
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#1c2650" />
          <XAxis dataKey="t" type="number" domain={["dataMin", "dataMax"]} tickFormatter={fmtDate} tick={{ fill: BENCH, fontSize: 12 }} axisLine={{ stroke: "#2c3666" }} tickLine={false} minTickGap={40} />
          <YAxis domain={[lo - pad, hi + pad]} tickFormatter={(v) => compactInr(v)} tick={{ fill: BENCH, fontSize: 12 }} axisLine={false} tickLine={false} width={78} />
          <ReferenceLine y={capital} stroke={BENCH} strokeDasharray="3 3" />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload as (typeof data)[number];
              return (
                <div className="rounded-lg border border-hairline bg-surface px-3 py-2 text-sm shadow-lg">
                  <div className="text-xs text-slate">{fmtDate(d.t)}</div>
                  <div className="num font-semibold" style={{ color: STRATEGY }}>Strategy {inr(d.strategy, 0)}</div>
                  {d.nifty != null && <div className="num text-slate">Nifty 50 {inr(d.nifty, 0)}</div>}
                </div>
              );
            }}
          />
          <Legend wrapperStyle={{ fontSize: 12, color: BENCH }} />
          <Line name="Strategy" dataKey="strategy" stroke={STRATEGY} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line name="Nifty 50 buy and hold" dataKey="nifty" stroke={BENCH} strokeWidth={1.5} strokeDasharray="4 3" dot={false} isAnimationActive={false} connectNulls />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
