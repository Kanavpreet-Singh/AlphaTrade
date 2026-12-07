import type { Metadata } from "next";
import { USING_SAMPLE_DATA, getInstruments, sampleCandles } from "@/lib/api";
import type { ScreenerRow } from "@/lib/screener";
import { Screener } from "@/components/screener/Screener";
import { PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Screener" };

/** Without a backend, the screener runs in the browser on the sample instruments. */
async function sampleUniverse(): Promise<ScreenerRow[]> {
  if (!USING_SAMPLE_DATA) return [];
  const insts = await getInstruments();
  return insts.map((i) => {
    const bars = sampleCandles(i.symbol).slice(0, -1);
    return {
      symbol: i.symbol,
      sector: i.sector ?? null,
      assetClass: i.assetClass,
      ltp: i.ltp,
      open: i.open,
      high: i.high,
      low: i.low,
      prevClose: i.prevClose,
      volume: i.volume,
      bars: bars.map((b) => ({ high: b.high, low: b.low, close: b.close, volume: b.volume })),
    };
  });
}

export default async function ScreenerPage() {
  return (
    <div>
      <PageHeader title="Screener" />
      <Screener sample={await sampleUniverse()} />
    </div>
  );
}
