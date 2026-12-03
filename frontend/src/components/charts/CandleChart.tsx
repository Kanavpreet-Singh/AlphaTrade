"use client";

import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "@/lib/types";
import { ema, macd, rsi } from "@/lib/indicators";
import { price } from "@/lib/format";

export type ChartMarker = { time: number; side: "long" | "short"; action: "open" | "close"; color: string; label: string };

const GAIN = "#4fd69c";
const LOSS = "#ff7a7f";
const EMA_COLOR = "#8fc0ff";

export function CandleChart({ candles, markers }: { candles: Candle[]; markers: ChartMarker[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Candle | null>(null);
  const last = candles[candles.length - 1];
  const shown = hover ?? last;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0c1433" },
        textColor: "#8c96c4",
        fontFamily: "var(--font-schibsted), system-ui, sans-serif",
        fontSize: 12,
        attributionLogo: false,
        panes: { separatorColor: "#1c2650", enableResize: false },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: "#141d42" } },
      rightPriceScale: { borderColor: "#2c3666" },
      timeScale: { borderColor: "#2c3666" },
      crosshair: { mode: CrosshairMode.Magnet },
      localization: { priceFormatter: (p: number) => price(p) },
    });

    const t = (c: Candle) => c.time as UTCTimestamp;
    const closes = candles.map((c) => c.close);

    const candle = chart.addSeries(CandlestickSeries, {
      upColor: GAIN,
      downColor: LOSS,
      borderVisible: false,
      wickUpColor: GAIN,
      wickDownColor: LOSS,
    });
    candle.setData(candles.map((c) => ({ time: t(c), open: c.open, high: c.high, low: c.low, close: c.close })));

    const e20 = ema(closes, 20);
    chart
      .addSeries(LineSeries, { color: EMA_COLOR, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false })
      .setData(candles.flatMap((c, i) => (e20[i] === null ? [] : [{ time: t(c), value: e20[i] as number }])));

    const vol = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, lastValueVisible: false, priceLineVisible: false });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    vol.setData(candles.map((c) => ({ time: t(c), value: c.volume, color: c.close >= c.open ? "rgba(79,214,156,0.22)" : "rgba(255,122,127,0.22)" })));

    const m = macd(closes);
    const histS = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, 1);
    histS.setData(candles.flatMap((c, i) => (m.hist[i] === null ? [] : [{ time: t(c), value: m.hist[i] as number, color: (m.hist[i] as number) >= 0 ? "rgba(79,214,156,0.55)" : "rgba(255,122,127,0.55)" }])));
    chart
      .addSeries(LineSeries, { color: "#e8ecff", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, 1)
      .setData(candles.flatMap((c, i) => (m.line[i] === null ? [] : [{ time: t(c), value: m.line[i] as number }])));
    chart
      .addSeries(LineSeries, { color: "#f2b33d", lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, 1)
      .setData(candles.flatMap((c, i) => (m.signal[i] === null ? [] : [{ time: t(c), value: m.signal[i] as number }])));

    const r = rsi(closes);
    const rsiS = chart.addSeries(LineSeries, { color: "#9887ef", lineWidth: 1, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false }, 2);
    rsiS.setData(candles.flatMap((c, i) => (r[i] === null ? [] : [{ time: t(c), value: r[i] as number }])));
    rsiS.createPriceLine({ price: 70, color: "#2c3666", lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    rsiS.createPriceLine({ price: 30, color: "#2c3666", lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });

    const panes = chart.panes();
    panes[0]?.setHeight(300);
    panes[1]?.setHeight(90);
    panes[2]?.setHeight(90);

    // Snap each trade to the nearest daily candle so markers line up.
    const times = candles.map((c) => c.time);
    const snap = (ts: number) => times.reduce((best, x) => (Math.abs(x - ts) < Math.abs(best - ts) ? x : best), times[0]);
    const mk: SeriesMarker<Time>[] = markers
      .map((mm) => ({
        time: snap(mm.time) as UTCTimestamp,
        position: (mm.side === "long") === (mm.action === "open") ? ("belowBar" as const) : ("aboveBar" as const),
        shape: (mm.side === "long") === (mm.action === "open") ? ("arrowUp" as const) : ("arrowDown" as const),
        color: mm.color,
        text: mm.label,
        size: 1,
      }))
      .sort((a, b) => (a.time as number) - (b.time as number));
    createSeriesMarkers(candle, mk);

    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove((p) => {
      if (!p.time) return setHover(null);
      const c = candles.find((x) => x.time === p.time);
      setHover(c ?? null);
    });
    return () => chart.remove();
  }, [candles, markers]);

  const change = shown.close - shown.open;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm" aria-live="polite">
        <span className="num">
          <span className="text-slate">O</span> {price(shown.open)}
        </span>
        <span className="num">
          <span className="text-slate">H</span> {price(shown.high)}
        </span>
        <span className="num">
          <span className="text-slate">L</span> {price(shown.low)}
        </span>
        <span className="num">
          <span className="text-slate">C</span> <span className={change >= 0 ? "text-gain" : "text-loss"}>{price(shown.close)}</span>
        </span>
        <span className="ml-auto flex flex-wrap gap-4 text-slate">
          <Key color={EMA_COLOR} label="EMA 20" />
          <Key color="#e8ecff" label="MACD" />
          <Key color="#f2b33d" label="Signal" />
          <Key color="#9887ef" label="RSI 14" />
        </span>
      </div>
      <div ref={ref} className="h-[500px] w-full" role="img" aria-label="Daily price chart with EMA 20, volume, MACD and RSI panes, plus model trade markers" />
    </div>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <svg width="14" height="6" aria-hidden>
        <line x1="1" y1="3" x2="13" y2="3" stroke={color} strokeWidth="2" strokeLinecap="round" />
      </svg>
      {label}
    </span>
  );
}
