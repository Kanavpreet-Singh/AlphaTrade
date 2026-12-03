import Link from "next/link";
import type { Metadata } from "next";
import { Search } from "lucide-react";
import type { AssetClass } from "@/lib/types";
import { getCandles, getIndices, getInstruments, getModels, getOptionChain, getPositions } from "@/lib/api";
import { Change, PageHeader, Panel, Tabs, td, tdR, th, thR } from "@/components/ui";
import { Sparkline } from "@/components/charts/Sparkline";
import { OptionChain } from "@/components/OptionChain";
import { CountUp } from "@/components/CountUp";
import { changePct, compactNum, fmtDate, price } from "@/lib/format";

export const metadata: Metadata = { title: "Markets" };

const TYPES: { key: AssetClass; label: string }[] = [
  { key: "equity", label: "Stocks" },
  { key: "fno", label: "F&O" },
  { key: "commodity", label: "Commodities" },
  { key: "etf", label: "ETFs" },
  { key: "currency", label: "Currency" },
];

export default async function MarketsPage({ searchParams }: PageProps<"/markets">) {
  const sp = await searchParams;
  const type = (TYPES.find((t) => t.key === sp.type)?.key ?? "equity") as AssetClass;
  const view = sp.view === "chain" ? "chain" : "futures";
  const q = typeof sp.q === "string" ? sp.q.trim().toUpperCase() : "";

  const [indices, all, positions, models] = await Promise.all([
    getIndices(),
    getInstruments(type),
    getPositions(),
    getModels(),
  ]);
  const instruments = q ? all.filter((i) => i.symbol.includes(q) || i.name.toUpperCase().includes(q)) : all;
  const sparks = Object.fromEntries(
    await Promise.all(instruments.map(async (i) => [i.symbol, (await getCandles(i.symbol)).slice(-30).map((c) => c.close)] as const)),
  );
  const wantsChain = type === "fno" && view === "chain";
  const chain = wantsChain ? await getOptionChain() : null;
  const needsBrokerFeed = (wantsChain && !chain) || ((type === "fno" || type === "commodity") && all.length === 0);
  const derivative = type !== "equity" && type !== "etf";

  return (
    <div>
      <PageHeader title="Markets">
        <form className="relative" action="/markets">
          <input type="hidden" name="type" value={type} />
          <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate" aria-hidden />
          <input
            name="q"
            defaultValue={q}
            placeholder="Search symbol or name"
            aria-label="Search instruments"
            className="w-64 rounded-lg border border-hairline bg-surface py-2 pr-3 pl-9 text-sm placeholder:text-slate"
          />
        </form>
      </PageHeader>

      <div className="stagger mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {indices.map((ix) => {
          const ch = changePct(ix.value, ix.prevClose);
          return (
            <div key={ix.symbol} className="panel rounded-xl border border-hairline bg-surface/80 px-4 py-3">
              <div className="text-sm text-slate">{ix.name}</div>
              <div className="mt-1 text-lg font-semibold"><CountUp value={ix.value} format="price" /></div>
              <div className="text-sm">
                <Change value={ix.value - ix.prevClose} kind="inr" /> <Change value={ch} className="text-xs" />
              </div>
            </div>
          );
        })}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs
          label="Asset class"
          active={type}
          items={TYPES.map((t) => ({ key: t.key, label: t.label, href: `/markets?type=${t.key}` }))}
        />
        {type === "fno" && (
          <Tabs
            label="F&O view"
            active={view}
            items={[
              { key: "futures", label: "Futures", href: "/markets?type=fno" },
              { key: "chain", label: "Nifty option chain", href: "/markets?type=fno&view=chain" },
            ]}
          />
        )}
      </div>

      {needsBrokerFeed ? (
        <Panel>
          <div className="mx-auto max-w-lg py-10 text-center">
            <p className="text-lg font-semibold">{type === "commodity" ? "MCX prices need a broker data feed" : "F&O prices need a broker data feed"}</p>
            <p className="mt-2 text-sm text-slate">
              The current source covers NSE stocks, ETFs, indices and rupee FX. Futures, options and MCX contracts will appear here once a broker feed such as Kite Connect is connected.
            </p>
          </div>
        </Panel>
      ) : chain ? (
        <Panel
          title={`Nifty 50 options, expiry ${fmtDate(Date.parse(chain.expiry) / 1000)}`}
          action={<span className="num text-sm text-slate">Spot {price(chain.spot)}</span>}
          bodyClassName=""
        >
          <OptionChain spot={chain.spot} rows={chain.rows} />
        </Panel>
      ) : (
        <Panel bodyClassName="overflow-x-auto">
          {instruments.length === 0 ? (
            <p className="p-8 text-center text-sm text-slate">
              Nothing matches “{q}”. Try a symbol like RELIANCE or a name like Infosys.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b border-hairline">
                <tr>
                  <th className={th}>Instrument</th>
                  {type === "equity" && <th className={th}>Sector</th>}
                  {derivative && <th className={th}>Expiry</th>}
                  {derivative && <th className={thR}>Lot</th>}
                  <th className={thR}>LTP</th>
                  <th className={thR}>Change</th>
                  <th className={thR}>Day range</th>
                  <th className={thR}>Volume</th>
                  {derivative && <th className={thR}>Open interest</th>}
                  <th className={th}>30 days</th>
                  <th className={th}>Held by</th>
                </tr>
              </thead>
              <tbody className="stagger divide-y divide-hairline">
                {instruments.map((i) => {
                  const holders = models.filter((m) => positions.some((p) => p.modelId === m.id && p.symbol === i.symbol));
                  return (
                    <tr key={i.symbol} className="row-hover">
                      <td className={td}>
                        <Link href={`/markets/${encodeURIComponent(i.symbol)}`} className="font-semibold hover:underline">
                          {i.symbol}
                        </Link>
                        <div className="text-xs text-slate">
                          {i.name}, {i.exchange}
                        </div>
                      </td>
                      {type === "equity" && <td className={`${td} text-slate`}>{i.sector}</td>}
                      {derivative && <td className={`${td} text-slate`}>{i.expiry ? fmtDate(Date.parse(i.expiry) / 1000) : ""}</td>}
                      {derivative && <td className={tdR}>{i.lotSize?.toLocaleString("en-IN")}</td>}
                      <td className={`${tdR} font-semibold`}>{price(i.ltp)}</td>
                      <td className={tdR}>
                        <Change value={i.ltp - i.prevClose} kind="inr" />
                        <div className="text-xs">
                          <Change value={changePct(i.ltp, i.prevClose)} />
                        </div>
                      </td>
                      <td className={`${tdR} text-slate`}>
                        {price(i.low)} – {price(i.high)}
                      </td>
                      <td className={tdR}>{compactNum(i.volume)}</td>
                      {derivative && <td className={tdR}>{i.oi ? compactNum(i.oi) : ""}</td>}
                      <td className="px-4 py-2">
                        <Sparkline values={sparks[i.symbol]} />
                      </td>
                      <td className={td}>
                        <span className="flex gap-1">
                          {holders.map((m) => (
                            <span key={m.id} title={m.name} className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }}>
                              <span className="sr-only">{m.name}</span>
                            </span>
                          ))}
                          {holders.length === 0 && <span className="text-slate">None</span>}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>
      )}
    </div>
  );
}
