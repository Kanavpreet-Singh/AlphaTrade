"use client";

import { useMemo, useState } from "react";
import clsx from "clsx";
import { Plus, Trash2 } from "lucide-react";
import { OptionStrategyAnalyzer, STRATEGY_PRESETS, bsGreeks, bsPrice, buildPreset, type StrategyLeg } from "@/lib/options";
import { Panel, Stat, td, tdR, th, thR } from "@/components/ui";
import { inr, price } from "@/lib/format";
import { PayoffChart } from "./PayoffChart";

const field = "w-full rounded-lg border border-hairline bg-porcelain px-2.5 py-1.5 text-sm num focus:border-peacock focus:outline-none";
const R = 0.065;

interface Market {
  spot: number;
  volPct: number;
  expiryDays: number;
  lotSize: number;
  strikeStep: number;
}

/** Re-price option premiums from the model (used when the market inputs change). */
const reprice = (legs: StrategyLeg[], m: Market): StrategyLeg[] =>
  legs.map((l) => ({
    ...l,
    vol: m.volPct / 100,
    expiryDays: m.expiryDays,
    premium: l.type === "FUT" ? l.premium : Math.round(bsPrice({ type: l.type, spot: m.spot, strike: l.strike, t: m.expiryDays / 365, vol: m.volPct / 100, r: R }) * 100) / 100,
  }));

export function StrategyBuilder({ spot: initialSpot, underlying }: { spot: number; underlying: string }) {
  const [m, setM] = useState<Market>({ spot: Math.round(initialSpot), volPct: 14, expiryDays: 14, lotSize: 75, strikeStep: 50 });
  const [preset, setPreset] = useState("iron-condor");
  const [legs, setLegs] = useState<StrategyLeg[]>(() => buildPreset("iron-condor", { ...m, vol: 0.14, r: R }));
  const [daysForward, setDaysForward] = useState(0);

  const report = useMemo(() => new OptionStrategyAnalyzer(legs, { spot: m.spot, r: R }).report(Math.min(daysForward, m.expiryDays)), [legs, m.spot, m.expiryDays, daysForward]);

  const setMarket = (patch: Partial<Market>) => {
    const next = { ...m, ...patch };
    setM(next);
    setLegs((ls) => reprice(ls, next));
  };
  const choosePreset = (id: string) => {
    setPreset(id);
    setLegs(buildPreset(id, { ...m, vol: m.volPct / 100, r: R }));
  };
  const updateLeg = (i: number, patch: Partial<StrategyLeg>) => {
    setPreset("custom");
    setLegs((ls) => ls.map((l, j) => (j === i ? (patch.strike != null || patch.type ? reprice([{ ...l, ...patch }], m)[0] : { ...l, ...patch }) : l)));
  };
  const addLeg = () => {
    setPreset("custom");
    const atm = Math.round(m.spot / m.strikeStep) * m.strikeStep;
    setLegs((ls) => [...ls, ...reprice([{ type: "CE", side: "buy", strike: atm, qty: m.lotSize, premium: 0, vol: m.volPct / 100, expiryDays: m.expiryDays }], m)]);
  };

  const unlimited = <span className="text-slate">Unlimited</span>;
  const g = report.greeks;

  return (
    <div className="space-y-6">
      <Panel title={`Market assumptions: ${underlying}`}>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {(
            [
              ["spot", "Spot", 1],
              ["volPct", "Implied vol %", 0.5],
              ["expiryDays", "Days to expiry", 1],
              ["lotSize", "Lot size", 1],
              ["strikeStep", "Strike step", 50],
            ] as const
          ).map(([k, label, step]) => (
            <label key={k} className="block">
              <span className="mb-1 block text-sm text-slate">{label}</span>
              <input type="number" step={step} min={0} className={field} value={m[k]} onChange={(e) => setMarket({ [k]: Math.max(k === "expiryDays" ? 1 : 0.01, Number(e.target.value)) })} />
            </label>
          ))}
          <label className="block">
            <span className="mb-1 block text-sm text-slate">Strategy</span>
            <select className={field} value={preset} onChange={(e) => choosePreset(e.target.value)}>
              {preset === "custom" && <option value="custom">Custom</option>}
              {Object.entries(STRATEGY_PRESETS).map(([id, p]) => (
                <option key={id} value={id}>{p.name} ({p.view})</option>
              ))}
            </select>
          </label>
        </div>
      </Panel>

      <Panel title="Payoff" action={<span className="text-xs text-slate">Solid: at expiry. Dashed: T+{daysForward} (Black-Scholes)</span>}>
        <PayoffChart curve={report.curve} spot={m.spot} breakevens={report.breakevens} daysForward={daysForward} />
        <label className="mt-4 flex items-center gap-3 text-sm text-slate">
          Days from today
          <input type="range" min={0} max={m.expiryDays} value={Math.min(daysForward, m.expiryDays)} onChange={(e) => setDaysForward(Number(e.target.value))} className="flex-1 accent-[var(--peacock)]" />
          <span className="num w-10 text-right text-ink">T+{Math.min(daysForward, m.expiryDays)}</span>
        </label>
      </Panel>

      <div className="stagger grid grid-cols-2 gap-x-6 gap-y-5 rounded-xl border border-hairline bg-surface/80 p-5 sm:grid-cols-4 xl:grid-cols-8">
        <Stat label={report.netPremium >= 0 ? "Net credit" : "Net debit"}><span className="num">{inr(Math.abs(report.netPremium), 0)}</span></Stat>
        <Stat label="Max profit">{report.maxProfit == null ? unlimited : <span className="num text-gain">{inr(report.maxProfit, 0)}</span>}</Stat>
        <Stat label="Max loss">{report.maxLoss == null ? unlimited : <span className="num text-loss">{inr(report.maxLoss, 0)}</span>}</Stat>
        <Stat label="Reward / risk"><span className="num">{report.riskReward == null ? "–" : report.riskReward.toFixed(2)}</span></Stat>
        <Stat label="Probability of profit"><span className="num">{(report.probabilityOfProfit * 100).toFixed(1)}%</span></Stat>
        <Stat label="Breakevens"><span className="num text-base">{report.breakevens.length ? report.breakevens.map((b) => Math.round(b).toLocaleString("en-IN")).join(" · ") : "None"}</span></Stat>
        <Stat label="Delta"><span className="num">{g.delta.toFixed(2)}</span></Stat>
        <Stat label="Theta / day"><span className={clsx("num", g.theta >= 0 ? "text-gain" : "text-loss")}>{inr(g.theta, 0)}</span></Stat>
      </div>

      <Panel title="Legs" action={<button type="button" onClick={addLeg} className="inline-flex items-center gap-1.5 text-sm font-medium text-peacock hover:underline"><Plus size={15} aria-hidden /> Add leg</button>} bodyClassName="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-hairline">
            <tr>
              <th className={th}>Side</th>
              <th className={th}>Type</th>
              <th className={th}>Strike</th>
              <th className={th}>Qty (units)</th>
              <th className={thR}>Premium</th>
              <th className={thR}>Delta</th>
              <th className={thR}>Gamma</th>
              <th className={thR}>Theta</th>
              <th className={thR}>Vega</th>
              <th className={th}><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {legs.map((l, i) => {
              const lg = l.type === "FUT" ? { delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0 } : bsGreeks({ type: l.type, spot: m.spot, strike: l.strike, t: l.expiryDays / 365, vol: l.vol, r: R });
              const s = (l.side === "buy" ? 1 : -1) * l.qty;
              return (
                <tr key={i}>
                  <td className={td}>
                    <button type="button" onClick={() => updateLeg(i, { side: l.side === "buy" ? "sell" : "buy" })} className={clsx("rounded-md px-2 py-0.5 text-xs font-semibold uppercase", l.side === "buy" ? "bg-gain-soft text-gain" : "bg-loss-soft text-loss")}>
                      {l.side}
                    </button>
                  </td>
                  <td className={td}>
                    <select className={`${field} w-20`} value={l.type} onChange={(e) => updateLeg(i, { type: e.target.value as StrategyLeg["type"] })}>
                      <option value="CE">CE</option>
                      <option value="PE">PE</option>
                    </select>
                  </td>
                  <td className={td}><input type="number" step={m.strikeStep} className={`${field} w-28`} value={l.strike} onChange={(e) => updateLeg(i, { strike: Number(e.target.value) })} /></td>
                  <td className={td}><input type="number" step={m.lotSize} min={1} className={`${field} w-24`} value={l.qty} onChange={(e) => updateLeg(i, { qty: Math.max(1, Number(e.target.value)) })} /></td>
                  <td className={tdR}><input type="number" step={0.05} min={0} className={`${field} ml-auto w-24 text-right`} value={l.premium} onChange={(e) => updateLeg(i, { premium: Math.max(0, Number(e.target.value)) })} /></td>
                  <td className={tdR}>{(s * lg.delta).toFixed(1)}</td>
                  <td className={tdR}>{(s * lg.gamma).toFixed(3)}</td>
                  <td className={tdR}>{price(s * lg.theta)}</td>
                  <td className={tdR}>{price(s * lg.vega)}</td>
                  <td className={td}>
                    <button type="button" aria-label={`Remove leg ${i + 1}`} disabled={legs.length === 1} onClick={() => { setPreset("custom"); setLegs((ls) => ls.filter((_, j) => j !== i)); }} className="text-slate hover:text-loss disabled:opacity-30">
                      <Trash2 size={15} aria-hidden />
                    </button>
                  </td>
                </tr>
              );
            })}
            <tr className="font-semibold">
              <td className={td} colSpan={5}>Position Greeks</td>
              <td className={tdR}>{g.delta.toFixed(1)}</td>
              <td className={tdR}>{g.gamma.toFixed(3)}</td>
              <td className={tdR}>{price(g.theta)}</td>
              <td className={tdR}>{price(g.vega)}</td>
              <td className={td} />
            </tr>
          </tbody>
        </table>
      </Panel>
      <p className="text-xs text-slate">
        Premiums are Black-Scholes values at the implied volatility above (risk-free rate 6.5%) and can be overwritten with market prices. Probability of profit assumes a lognormal underlying. For analysis only; AlphaTrade does not trade options.
      </p>
    </div>
  );
}
