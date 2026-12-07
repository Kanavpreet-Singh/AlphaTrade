import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getCandles, getDecisions, getInstrument, getModels, getPositions } from "@/lib/api";
import { CandleChart, type ChartMarker } from "@/components/charts/CandleChart";
import { DecisionFeed } from "@/components/DecisionFeed";
import { CountUp } from "@/components/CountUp";
import { PositionsTable } from "@/components/PositionsTable";
import { Change, Panel, Stat } from "@/components/ui";
import { ema, last, macd, rsi } from "@/lib/indicators";
import { changePct, compactNum, fmtDate, price } from "@/lib/format";

const CLASS_LABEL = { equity: "Stock", fno: "Futures", commodity: "Commodity", etf: "ETF", currency: "Currency" };

export async function generateMetadata({ params }: PageProps<"/markets/[symbol]">) {
  return { title: decodeURIComponent((await params).symbol) };
}

export default async function InstrumentPage({ params }: PageProps<"/markets/[symbol]">) {
  const symbol = decodeURIComponent((await params).symbol);
  const inst = await getInstrument(symbol);
  if (!inst) notFound();
  const [candles, decisions, positions, models] = await Promise.all([
    getCandles(symbol),
    getDecisions({ symbol }),
    getPositions(),
    getModels(),
  ]);

  const closes = candles.map((c) => c.close);
  const e20 = last(ema(closes, 20))!;
  const m = macd(closes);
  const mHist = last(m.hist)!;
  const r = last(rsi(closes))!;
  const held = positions.filter((p) => p.symbol === symbol);

  const markers: ChartMarker[] = decisions
    // Only fills move a position; order placements and cancels are not trades.
    .filter((d) => (d.action === "open" || d.action === "close") && d.risk === "approved")
    .map((d) => {
      const model = models.find((x) => x.id === d.modelId)!;
      return { time: d.at, side: d.side!, action: d.action as "open" | "close", color: model.color, label: model.name.split(" ")[0] };
    });

  const read = [
    inst.ltp > e20 ? `Price is ${(((inst.ltp - e20) / e20) * 100).toFixed(1)}% above EMA 20.` : `Price is ${(((e20 - inst.ltp) / e20) * 100).toFixed(1)}% below EMA 20.`,
    mHist >= 0 ? "MACD is above its signal line." : "MACD is below its signal line.",
    r >= 70 ? "RSI is overbought." : r <= 30 ? "RSI is oversold." : `RSI is neutral at ${r.toFixed(0)}.`,
  ];

  return (
    <div className="space-y-6">
      <Link href={`/markets?type=${inst.assetClass}`} className="inline-flex items-center gap-1.5 text-sm text-slate hover:text-ink">
        <ArrowLeft size={15} aria-hidden /> Markets
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-sm text-slate">
            {CLASS_LABEL[inst.assetClass]} on {inst.exchange}
            {inst.sector ? `, ${inst.sector}` : ""}
            {inst.expiry ? `, expires ${fmtDate(Date.parse(inst.expiry) / 1000)}` : ""}
          </p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">{inst.symbol}</h1>
          <p className="text-slate">{inst.name}</p>
        </div>
        <div className="text-right">
          <div className="text-4xl font-bold tracking-tight">₹<CountUp value={inst.ltp} format="price" from={inst.prevClose} tabular={false} /></div>
          <div className="text-base">
            <Change value={inst.ltp - inst.prevClose} kind="inr" /> (<Change value={changePct(inst.ltp, inst.prevClose)} />) today
          </div>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel>
          <CandleChart candles={candles} markers={markers} />
        </Panel>
        <div className="space-y-6">
          <Panel title="Today">
            <div className="grid grid-cols-2 gap-4">
              <Stat label="Open"><span className="num">{price(inst.open)}</span></Stat>
              <Stat label="Prev close"><span className="num">{price(inst.prevClose)}</span></Stat>
              <Stat label="High"><span className="num">{price(inst.high)}</span></Stat>
              <Stat label="Low"><span className="num">{price(inst.low)}</span></Stat>
              <Stat label="Volume"><span className="num">{compactNum(inst.volume)}</span></Stat>
              {inst.lotSize && <Stat label="Lot size"><span className="num">{inst.lotSize.toLocaleString("en-IN")}</span></Stat>}
              {inst.oi && <Stat label="Open interest"><span className="num">{compactNum(inst.oi)}</span></Stat>}
            </div>
          </Panel>
          <Panel title="What the models see">
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <div><dt className="text-slate">EMA 20</dt><dd className="num font-semibold">{price(e20)}</dd></div>
              <div><dt className="text-slate">MACD hist</dt><dd className="num font-semibold">{mHist.toFixed(2)}</dd></div>
              <div><dt className="text-slate">RSI 14</dt><dd className="num font-semibold">{r.toFixed(1)}</dd></div>
            </dl>
            <ul className="mt-4 space-y-1.5 text-sm">
              {read.map((s) => <li key={s}>{s}</li>)}
            </ul>
          </Panel>
        </div>
      </div>

      {held.length > 0 && (
        <Panel title="Models holding this" bodyClassName="">
          <PositionsTable positions={held} models={models} />
        </Panel>
      )}

      <Panel title={`Model decisions on ${inst.symbol}`}>
        {decisions.length ? (
          <DecisionFeed decisions={decisions.slice(0, 20)} models={models} />
        ) : (
          <p className="text-sm text-slate">No model has traded {inst.symbol} yet. Add it to the watchlist in Settings to include it in their prompts.</p>
        )}
      </Panel>
    </div>
  );
}
