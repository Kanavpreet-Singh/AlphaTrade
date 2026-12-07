"use client";

import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PayoffPoint } from "@/lib/options";
import { compactInr, inr, price } from "@/lib/format";

const GAIN = "#4fd69c";
const LOSS = "#ff7a7f";
const TODAY = "#f2b33d";
const AXIS = "#8c96c4";

/** Expiry payoff (green above zero, red below) with the T+N mark-to-model curve on top. */
export function PayoffChart({ curve, spot, breakevens, daysForward }: { curve: PayoffPoint[]; spot: number; breakevens: number[]; daysForward: number }) {
  const ys = curve.flatMap((p) => [p.expiry, p.today]);
  const max = Math.max(...ys, 0);
  const min = Math.min(...ys, 0);
  // Where zero sits in the gradient, from the top of the plot.
  const zero = max === min ? 0.5 : max / (max - min);
  return (
    <div className="h-80">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={curve} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="payoff-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset={0} stopColor={GAIN} stopOpacity={0.35} />
              <stop offset={zero} stopColor={GAIN} stopOpacity={0.08} />
              <stop offset={zero} stopColor={LOSS} stopOpacity={0.08} />
              <stop offset={1} stopColor={LOSS} stopOpacity={0.35} />
            </linearGradient>
            <linearGradient id="payoff-stroke" x1="0" y1="0" x2="0" y2="1">
              <stop offset={zero} stopColor={GAIN} />
              <stop offset={zero} stopColor={LOSS} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="#1c2650" />
          <XAxis dataKey="spot" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v) => Math.round(v).toLocaleString("en-IN")} tick={{ fill: AXIS, fontSize: 12 }} axisLine={{ stroke: "#2c3666" }} tickLine={false} minTickGap={30} />
          <YAxis tickFormatter={(v) => compactInr(v)} tick={{ fill: AXIS, fontSize: 12 }} axisLine={false} tickLine={false} width={78} />
          <ReferenceLine y={0} stroke={AXIS} />
          <ReferenceLine x={spot} stroke={AXIS} strokeDasharray="3 3" label={{ value: `Spot ${price(spot)}`, position: "insideTopRight", fill: AXIS, fontSize: 11 }} />
          {breakevens.map((b) => (
            <ReferenceLine key={b} x={b} stroke={TODAY} strokeOpacity={0.5} strokeDasharray="2 4" />
          ))}
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload as PayoffPoint;
              return (
                <div className="rounded-lg border border-hairline bg-surface px-3 py-2 text-sm shadow-lg">
                  <div className="text-xs text-slate">Underlying at {price(d.spot)}</div>
                  <div className="num font-semibold" style={{ color: d.expiry >= 0 ? GAIN : LOSS }}>At expiry {inr(d.expiry, 0)}</div>
                  <div className="num" style={{ color: TODAY }}>T+{daysForward} {inr(d.today, 0)}</div>
                </div>
              );
            }}
          />
          <Area dataKey="expiry" type="linear" stroke="url(#payoff-stroke)" strokeWidth={2} fill="url(#payoff-fill)" baseValue={0} isAnimationActive={false} />
          <Line dataKey="today" type="monotone" stroke={TODAY} strokeWidth={1.5} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
