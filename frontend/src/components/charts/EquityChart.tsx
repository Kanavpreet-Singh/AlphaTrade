"use client";

import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { EquityPoint } from "@/lib/types";
import { compactInr, fmtDate, fmtDateTime, inr } from "@/lib/format";

// Single-series account value for one model. Title names the series, so no legend.
export function EquityChart({ points, color, startingCapital }: { points: EquityPoint[]; color: string; startingCapital: number }) {
  const data = points.map((p, i) => ({ i, t: p.t, v: p.equity }));
  const vals = data.map((d) => d.v);
  const lo = Math.min(startingCapital, ...vals);
  const hi = Math.max(startingCapital, ...vals);
  const pad = (hi - lo) * 0.1;
  const tickStep = Math.max(1, Math.ceil(data.length / 6));
  const ticks = data.filter((_, i) => i % tickStep === 0).map((d) => d.i);
  if (data.length < 2) {
    return <p className="flex h-64 items-center justify-center text-sm text-slate">The chart appears after the first few snapshots during market hours.</p>;
  }
  const gid = `eq-${color.slice(1)}`;
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.18} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="#1c2650" />
          <XAxis dataKey="i" type="number" domain={["dataMin", "dataMax"]} ticks={ticks} tickFormatter={(i) => fmtDate(data[i]?.t ?? 0)} tick={{ fill: "#8c96c4", fontSize: 12 }} axisLine={{ stroke: "#2c3666" }} tickLine={false} />
          <YAxis domain={[lo - pad, hi + pad]} tickFormatter={(v) => compactInr(v)} tick={{ fill: "#8c96c4", fontSize: 12 }} axisLine={false} tickLine={false} width={78} />
          <ReferenceLine y={startingCapital} stroke="#8c96c4" strokeDasharray="3 3" label={{ value: "Starting capital", position: "insideBottomLeft", fill: "#8c96c4", fontSize: 11 }} />
          <Tooltip
            cursor={{ stroke: "#8c96c4", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload as (typeof data)[number];
              return (
                <div className="rounded-lg border border-hairline bg-surface px-3 py-2 text-sm shadow-lg">
                  <div className="text-xs text-slate">{fmtDateTime(d.t)} IST</div>
                  <div className="num font-semibold">{inr(d.v, 0)}</div>
                </div>
              );
            }}
          />
          <Area dataKey="v" stroke={color} strokeWidth={2} fill={`url(#${gid})`} isAnimationActive={false} activeDot={{ r: 4.5, stroke: "#0c1433", strokeWidth: 2 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
