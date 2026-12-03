"use client";

import { useState } from "react";
import clsx from "clsx";
import { Check, TriangleAlert } from "lucide-react";
import type { AgentModel, AssetClass } from "@/lib/types";
import { Panel } from "@/components/ui";
import type { RiskSettings } from "@/lib/api";
import { canSave, send } from "@/lib/client-api";

const SAMPLE_WATCH = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "LT", "AXISBANK", "BAJFINANCE", "TATASTEEL", "SUNPHARMA", "NIFTY DEC FUT", "BANKNIFTY DEC FUT", "CRUDEOIL", "GOLD", "USDINR"];
const CLASS_LABEL: Record<AssetClass, string> = { equity: "Stocks", fno: "F&O", commodity: "Commodities", etf: "ETFs", currency: "Currency" };

export function SettingsForm({
  models,
  instruments,
  risk: initialRisk,
}: {
  models: (AgentModel & { available?: boolean })[];
  instruments: { symbol: string; assetClass: AssetClass; onWatchlist?: boolean }[];
  risk: RiskSettings;
}) {
  const [risk, setRisk] = useState({
    maxPositionPct: initialRisk.maxPositionPct,
    maxOpen: initialRisk.maxOpen,
    dailyLossPct: initialRisk.dailyLossPct,
    maxLeverage: initialRisk.maxLeverage,
    requireStop: initialRisk.requireStop,
  });
  const [modelState, setModelState] = useState(models.map((m) => ({ id: m.id, enabled: m.enabled, cycle: m.cycleMinutes })));
  const live = instruments.some((i) => i.onWatchlist !== undefined);
  const [watch, setWatch] = useState<Set<string>>(
    new Set(live ? instruments.filter((i) => i.onWatchlist).map((i) => i.symbol) : SAMPLE_WATCH),
  );
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const touch = () => {
    setSaved(false);
    setError(null);
  };
  const field = "w-24 rounded-md border border-hairline bg-surface px-2 py-1.5 text-right num";

  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setError(null);
        try {
          await send("/api/settings", "PUT", risk);
          await Promise.all(modelState.map((m) => send(`/api/models/${m.id}`, "PUT", { enabled: m.enabled, cycleMinutes: m.cycle })));
          await send("/api/watchlist", "PUT", { symbols: [...watch] });
          setSaved(true);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setSaving(false);
        }
      }}
    >
      <Panel title="Trading mode">
        <fieldset className="flex flex-wrap gap-3">
          <legend className="sr-only">Trading mode</legend>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border-2 border-peacock bg-peacock-soft px-4 py-3">
            <input type="radio" name="mode" defaultChecked className="accent-[var(--peacock)]" />
            <span>
              <span className="block font-semibold">Paper trading</span>
              <span className="text-sm text-slate">Simulated fills at live prices. No real money.</span>
            </span>
          </label>
          <label className="flex cursor-not-allowed items-center gap-3 rounded-lg border border-hairline px-4 py-3 opacity-60">
            <input type="radio" name="mode" disabled />
            <span>
              <span className="block font-semibold">Live trading</span>
              <span className="text-sm text-slate">Connect a broker account first.</span>
            </span>
          </label>
        </fieldset>
      </Panel>

      <Panel title="Risk limits">
        <p className="mb-5 max-w-[70ch] text-sm text-slate">
          The risk manager checks every order a model places against these limits. Orders that break a limit are blocked and the reason is sent back to the model.
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          <Row label="Largest single position" hint="Share of account value">
            <input type="number" min={1} max={100} className={field} value={risk.maxPositionPct} onChange={(e) => { setRisk({ ...risk, maxPositionPct: +e.target.value }); touch(); }} /> %
          </Row>
          <Row label="Open positions per model">
            <input type="number" min={1} max={20} className={field} value={risk.maxOpen} onChange={(e) => { setRisk({ ...risk, maxOpen: +e.target.value }); touch(); }} />
          </Row>
          <Row label="Daily loss limit" hint="Model stops trading for the day when hit">
            <input type="number" min={0.5} step={0.5} max={20} className={field} value={risk.dailyLossPct} onChange={(e) => { setRisk({ ...risk, dailyLossPct: +e.target.value }); touch(); }} /> %
          </Row>
          <Row label="F&O leverage cap">
            <input type="number" min={1} max={5} step={0.5} className={field} value={risk.maxLeverage} onChange={(e) => { setRisk({ ...risk, maxLeverage: +e.target.value }); touch(); }} /> x
          </Row>
          <label className="flex items-center gap-3 sm:col-span-2">
            <input type="checkbox" checked={risk.requireStop} onChange={(e) => { setRisk({ ...risk, requireStop: e.target.checked }); touch(); }} className="h-4 w-4 accent-[var(--peacock)]" />
            <span>Block any new position without a stop-loss</span>
          </label>
        </div>
      </Panel>

      <Panel title="Models" bodyClassName="">
        <ul className="divide-y divide-hairline">
          {models.map((m) => {
            const s = modelState.find((x) => x.id === m.id)!;
            const set = (patch: Partial<typeof s>) => {
              setModelState((all) => all.map((x) => (x.id === m.id ? { ...x, ...patch } : x)));
              touch();
            };
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-4 px-5 py-3">
                <label className="flex min-w-60 flex-1 items-center gap-3">
                  <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="h-4 w-4 accent-[var(--peacock)]" />
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} aria-hidden />
                  <span className="font-medium">{m.name}</span>
                  <code className="text-xs text-slate">{m.modelId}</code>
                  {m.available === false && <span className="rounded bg-loss-soft px-1.5 py-0.5 text-xs text-loss">No API key</span>}
                </label>
                <label className="flex items-center gap-2 text-sm text-slate">
                  Decide every
                  <select value={s.cycle} onChange={(e) => set({ cycle: +e.target.value })} className="rounded-md border border-hairline bg-surface px-2 py-1 text-ink">
                    {[3, 5, 10, 15, 30].map((n) => (
                      <option key={n} value={n}>{n} min</option>
                    ))}
                  </select>
                </label>
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title={`Watchlist, ${watch.size} instruments`}>
        <p className="mb-4 text-sm text-slate">Models only see and trade instruments on this list.</p>
        <div className="space-y-4">
          {(Object.keys(CLASS_LABEL) as AssetClass[]).map((cls) => (
            <fieldset key={cls}>
              <legend className="mb-2 text-sm font-semibold">{CLASS_LABEL[cls]}</legend>
              <div className="flex flex-wrap gap-2">
                {instruments.filter((i) => i.assetClass === cls).map((i) => {
                  const on = watch.has(i.symbol);
                  return (
                    <button
                      type="button"
                      key={i.symbol}
                      aria-pressed={on}
                      onClick={() => {
                        setWatch((w) => {
                          const n = new Set(w);
                          if (n.has(i.symbol)) n.delete(i.symbol);
                          else n.add(i.symbol);
                          return n;
                        });
                        touch();
                      }}
                      className={clsx(
                        "flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm",
                        on ? "border-peacock bg-peacock-soft text-peacock" : "border-hairline text-slate hover:text-ink",
                      )}
                    >
                      {on && <Check size={13} aria-hidden />}
                      {i.symbol}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      </Panel>

      <Panel title="Broker connection">
        <p className="text-sm text-slate">
          No broker connected. Live trading will use a broker API such as Zerodha Kite Connect, Upstox or Angel One SmartAPI, with order permissions only.
        </p>
      </Panel>

      <div className="sticky bottom-0 -mx-4 flex items-center justify-end gap-4 border-t border-hairline bg-porcelain/95 px-4 py-4 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {error && (
          <span role="alert" className="flex items-center gap-1.5 text-sm text-loss">
            <TriangleAlert size={15} aria-hidden /> Settings not saved: {error}
          </span>
        )}
        {saved && (
          <span role="status" className="flex items-center gap-1.5 text-sm text-gain">
            <Check size={15} aria-hidden /> {canSave ? "Settings saved" : "Saved for this session only (sample data)"}
          </span>
        )}
        <button type="submit" disabled={saving} className="rounded-lg bg-peacock px-5 py-2.5 font-semibold text-[#141005] hover:brightness-110 disabled:opacity-60">
          {saving ? "Saving…" : "Save settings"}
        </button>
      </div>
    </form>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex items-center justify-between gap-4 rounded-lg bg-porcelain px-4 py-3">
      <span>
        <span className="block font-medium">{label}</span>
        {hint && <span className="text-sm text-slate">{hint}</span>}
      </span>
      <span className="flex items-center gap-2 text-slate">{children}</span>
    </label>
  );
}
