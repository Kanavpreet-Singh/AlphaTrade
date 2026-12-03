"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Check } from "lucide-react";

export type AnatomyData = {
  modelName: string;
  modelColor: string;
  symbol: string;
  side: "long" | "short";
  qty: number;
  price: number;
  stopLoss: number;
  takeProfit: number;
  positionPct: number;
  candles: { o: number; h: number; l: number; c: number }[];
  ema20: number;
  macdHist: number;
  rsi: number;
  prompt: string;
  reasoning: string;
  time: string;
};

const STAGES = [
  { title: "Market data arrives", body: "Every five minutes the worker pulls fresh candles for the watchlist from the exchange feed." },
  { title: "Indicators are computed", body: "Code, not the model, does the arithmetic: EMA 20, MACD and RSI for each instrument." },
  { title: "The model reads the prompt", body: "Prices, indicators, open positions and account value go to each model in the same prompt." },
  { title: "It calls a tool", body: "The model answers with a reason and one tool call: open a position, close one, or hold." },
  { title: "The risk manager checks it", body: "Hard limits run in code. An order that breaks one is blocked and the model is told why." },
  { title: "Filled and logged", body: "Approved orders fill at market price on the paper account. The prompt, reply and fill are stored for the Inspector." },
];

export function TradeAnatomy({ d }: { d: AnatomyData }) {
  const ref = useRef<HTMLElement>(null);
  const [p, setP] = useState(0);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const total = r.height - window.innerHeight;
      setP(Math.min(1, Math.max(0, -r.top / total)));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, []);

  const scaled = p * STAGES.length;
  const stage = Math.min(STAGES.length - 1, Math.floor(scaled));
  const local = Math.min(1, scaled - stage); // 0..1 inside the current stage

  return (
    <section id="anatomy" ref={ref} className="relative" style={{ height: `${STAGES.length * 90 + 100}svh` }} aria-label="How a trade happens">
      <div className="sticky top-0 flex h-[100svh] items-center overflow-hidden px-5 sm:px-8 lg:px-14">
        <div className="mx-auto grid w-full max-w-[1500px] gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
          <div>
            <h2 className="font-display text-[clamp(1.8rem,4vw,3.4rem)] leading-[1.02] font-extrabold tracking-[-0.035em] text-white">
              Anatomy of a trade
            </h2>
            <p className="mt-3 max-w-[48ch] text-[#aab4dc]">
              One real decision from the sample run: {d.modelName} on {d.symbol}, {d.time}.
            </p>

            {/* stage list with a travelling packet on the rail */}
            <ol className="relative mt-8 hidden space-y-1 lg:block">
              <span className="absolute top-3 bottom-3 left-[11px] w-px bg-white/10" aria-hidden />
              <span
                className="absolute left-[11px] w-px bg-gradient-to-b from-transparent to-[#f2b33d] transition-[height] duration-150"
                style={{ top: 12, height: `calc((100% - 24px) * ${p.toFixed(4)})` }}
                aria-hidden
              />
              {STAGES.map((s, i) => (
                <li key={s.title} className="relative flex gap-5 py-2.5 pl-0">
                  <span
                    className={clsx(
                      "relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold transition-all duration-500",
                      i < stage && "border-[#f2b33d] bg-[#f2b33d] text-[#141005]",
                      i === stage && "border-[#f2b33d] bg-[#070b1a] text-[#f2b33d] shadow-[0_0_18px_#f2b33d]",
                      i > stage && "border-white/15 bg-[#070b1a] text-white/40",
                    )}
                  >
                    {i < stage ? <Check size={12} strokeWidth={3} aria-hidden /> : i + 1}
                  </span>
                  <div className={clsx("transition-opacity duration-500", i === stage ? "opacity-100" : "opacity-45")}>
                    <div className="font-semibold text-white">{s.title}</div>
                    <div className={clsx("grid transition-all duration-500", i === stage ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
                      <p className="overflow-hidden text-sm leading-relaxed text-[#aab4dc]">{s.body}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>

            {/* compact progress for small screens */}
            <div className="mt-6 lg:hidden">
              <div className="flex gap-1.5">
                {STAGES.map((s, i) => (
                  <span key={s.title} className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
                    <span className="block h-full bg-[#f2b33d]" style={{ width: i < stage ? "100%" : i === stage ? `${local * 100}%` : "0%" }} />
                  </span>
                ))}
              </div>
              <div className="mt-4 font-semibold text-white">
                <span className="num text-[#f2b33d]">{stage + 1}.</span> {STAGES[stage].title}
              </div>
              <p className="mt-1 text-sm text-[#aab4dc]">{STAGES[stage].body}</p>
            </div>
          </div>

          <div className="relative min-h-[380px] sm:min-h-[460px]">
            <div className="absolute inset-0 rounded-3xl border border-white/10 bg-[#0b1230]/70 shadow-[0_40px_120px_-40px_rgba(37,125,224,0.45)] backdrop-blur" />
            <div className="absolute inset-0 overflow-hidden rounded-3xl p-5 sm:p-8">
              <Stage show={stage === 0}><MarketStage d={d} local={local} /></Stage>
              <Stage show={stage === 1}><IndicatorStage d={d} local={local} /></Stage>
              <Stage show={stage === 2}><PromptStage d={d} local={local} /></Stage>
              <Stage show={stage === 3}><ToolStage d={d} local={local} /></Stage>
              <Stage show={stage === 4}><RiskStage d={d} local={local} /></Stage>
              <Stage show={stage === 5}><FillStage d={d} local={local} /></Stage>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Stage({ show, children }: { show: boolean; children: React.ReactNode }) {
  return (
    <div
      aria-hidden={!show}
      className={clsx(
        "absolute inset-5 transition-all duration-500 ease-out sm:inset-8",
        show ? "translate-y-0 scale-100 opacity-100 blur-0" : "pointer-events-none translate-y-4 scale-[0.98] opacity-0 blur-sm",
      )}
    >
      {children}
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Caption({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 flex items-center justify-between text-sm text-[#8c96c4]">{children}</div>;
}

function MarketStage({ d, local }: { d: AnatomyData; local: number }) {
  const shown = Math.max(3, Math.round(d.candles.length * Math.min(1, 0.25 + local * 1.2)));
  const cs = d.candles.slice(0, shown);
  const lo = Math.min(...d.candles.map((c) => c.l));
  const hi = Math.max(...d.candles.map((c) => c.h));
  const W = 600;
  const H = 300;
  const y = (v: number) => H - ((v - lo) / (hi - lo)) * (H - 20) - 10;
  const cw = W / d.candles.length;
  const lastC = cs[cs.length - 1];
  return (
    <div className="flex h-full flex-col">
      <Caption>
        <span className="font-display font-semibold text-white">{d.symbol}</span>
        <span className="num text-white">₹{fmt(lastC.c)}</span>
      </Caption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full flex-1" preserveAspectRatio="none" aria-label={`${d.symbol} recent candles`}>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1="0" x2={W} y1={H * g} y2={H * g} stroke="rgba(255,255,255,0.06)" />
        ))}
        {cs.map((c, i) => {
          const up = c.c >= c.o;
          const col = up ? "#22b07d" : "#e5484d";
          const x = i * cw + cw / 2;
          return (
            <g key={i} className="candle-in" style={{ animationDelay: `${(i % 6) * 20}ms` }}>
              <line x1={x} x2={x} y1={y(c.h)} y2={y(c.l)} stroke={col} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
              <rect x={x - cw * 0.32} width={cw * 0.64} y={y(Math.max(c.o, c.c))} height={Math.max(2, Math.abs(y(c.o) - y(c.c)))} fill={col} rx="1" />
            </g>
          );
        })}
      </svg>
      <div className="mt-3 flex items-center gap-2 text-xs text-[#8c96c4]">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#4fd69c]" /> Receiving {shown} of {d.candles.length} bars
      </div>
    </div>
  );
}

function IndicatorStage({ d, local }: { d: AnatomyData; local: number }) {
  const k = Math.min(1, local * 1.6);
  const items = [
    { label: "EMA 20", value: `₹${fmt(d.ema20 * k)}`, note: d.price > d.ema20 ? "Price above trend line" : "Price below trend line", meter: Math.min(1, Math.abs(d.price - d.ema20) / d.ema20 / 0.04) },
    { label: "MACD histogram", value: (d.macdHist * k).toFixed(2), note: d.macdHist >= 0 ? "Momentum turning up" : "Momentum fading", meter: Math.min(1, Math.abs(d.macdHist) / 12) },
    { label: "RSI 14", value: (d.rsi * k).toFixed(1), note: d.rsi > 70 ? "Overbought" : d.rsi < 30 ? "Oversold" : "Room to run", meter: d.rsi / 100 },
  ];
  return (
    <div className="flex h-full flex-col justify-center gap-4">
      {items.map((it, i) => (
        <div key={it.label} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5" style={{ opacity: Math.min(1, local * 3 - i * 0.4 + 0.4) }}>
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-[#8c96c4]">{it.label}</span>
            <span className="num font-display text-2xl font-semibold text-white">{it.value}</span>
          </div>
          <div className="mt-3 h-1 rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#257de0] transition-[width] duration-300" style={{ width: `${it.meter * k * 100}%` }} />
          </div>
          <div className="mt-2 text-xs text-[#aab4dc]">{it.note}</div>
        </div>
      ))}
    </div>
  );
}

function PromptStage({ d, local }: { d: AnatomyData; local: number }) {
  const chars = Math.floor(d.prompt.length * Math.min(1, local * 1.25));
  return (
    <div className="flex h-full flex-col">
      <Caption>
        <span>Prompt to {d.modelName}</span>
        <span className="num">{chars.toLocaleString("en-IN")} characters</span>
      </Caption>
      <pre className="flex-1 overflow-hidden rounded-2xl border border-white/10 bg-black/30 p-4 font-mono text-[0.72rem] leading-relaxed whitespace-pre-wrap text-[#c9d2f5] sm:text-[0.8rem]">
        {d.prompt.slice(0, chars)}
        <span className="caret" aria-hidden />
      </pre>
    </div>
  );
}

function ToolStage({ d, local }: { d: AnatomyData; local: number }) {
  const json = JSON.stringify({ symbol: d.symbol, side: d.side, qty: d.qty, stopLoss: d.stopLoss, takeProfit: d.takeProfit }, null, 2);
  return (
    <div className="flex h-full flex-col gap-4">
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5" style={{ opacity: Math.min(1, local * 3) }}>
        <div className="mb-2 flex items-center gap-2 text-sm text-[#8c96c4]">
          <span className="h-2 w-2 rounded-full" style={{ background: d.modelColor, boxShadow: `0 0 10px ${d.modelColor}` }} />
          {d.modelName}
        </div>
        <p className="leading-relaxed text-white">{d.reasoning}</p>
      </div>
      <div
        className="rounded-2xl border border-[#257de0]/40 bg-[#257de0]/10 p-5 transition-all duration-500"
        style={{ opacity: local > 0.35 ? 1 : 0, transform: `translateY(${local > 0.35 ? 0 : 12}px)` }}
      >
        <div className="mb-2 font-mono text-sm text-[#8fc0ff]">openPosition(</div>
        <pre className="font-mono text-[0.8rem] leading-relaxed text-white">{json}</pre>
        <div className="font-mono text-sm text-[#8fc0ff]">)</div>
      </div>
    </div>
  );
}

function RiskStage({ d, local }: { d: AnatomyData; local: number }) {
  const checks = [
    { label: "Position size", detail: `${d.positionPct.toFixed(1)}% of equity, limit 20%` },
    { label: "Stop-loss set", detail: `₹${fmt(d.stopLoss)}` },
    { label: "Daily loss limit", detail: "Down 0.3% today, limit 2%" },
    { label: "Open positions", detail: "3 of 6 allowed" },
    { label: "Market hours", detail: "NSE open" },
  ];
  const passed = Math.floor(local * (checks.length + 1.5));
  const approved = passed > checks.length;
  return (
    <div className="flex h-full flex-col justify-center">
      <ul className="space-y-2.5">
        {checks.map((c, i) => (
          <li key={c.label} className={clsx("flex items-center gap-4 rounded-xl border px-4 py-3 transition-all duration-300", i < passed ? "border-[#4fd69c]/30 bg-[#4fd69c]/[0.06]" : "border-white/10 bg-white/[0.02]")}>
            <span className={clsx("flex h-6 w-6 items-center justify-center rounded-full transition-all duration-300", i < passed ? "scale-100 bg-[#4fd69c] text-[#06210f]" : "scale-90 bg-white/10 text-transparent")}>
              <Check size={14} strokeWidth={3} aria-hidden />
            </span>
            <span className="flex-1 font-medium text-white">{c.label}</span>
            <span className="text-right text-sm text-[#aab4dc]">{c.detail}</span>
          </li>
        ))}
      </ul>
      <div className={clsx("mt-6 self-center rounded-xl border-2 px-6 py-2 font-display text-xl font-extrabold tracking-tight transition-all duration-500", approved ? "stamp border-[#4fd69c] text-[#4fd69c] opacity-100" : "scale-150 border-transparent text-transparent opacity-0")}>
        Approved
      </div>
    </div>
  );
}

function FillStage({ d, local }: { d: AnatomyData; local: number }) {
  const rows = [
    ["Instrument", d.symbol],
    ["Side", d.side === "long" ? "Buy (long)" : "Sell (short)"],
    ["Quantity", d.qty.toLocaleString("en-IN")],
    ["Fill price", `₹${fmt(d.price)}`],
    ["Order value", `₹${fmt(d.price * d.qty)}`],
    ["Stop / target", `₹${fmt(d.stopLoss)} / ₹${fmt(d.takeProfit)}`],
  ];
  return (
    <div className="flex h-full flex-col items-center justify-center">
      <div className="ticket w-full max-w-md rounded-2xl bg-[#f4f6fb] p-6 text-[#14202b]" style={{ transform: `translateY(${(1 - Math.min(1, local * 2.5)) * 40}px) rotate(${(1 - Math.min(1, local * 2.5)) * -3}deg)`, opacity: Math.min(1, local * 3) }}>
        <div className="flex items-center justify-between border-b border-dashed border-[#14202b]/20 pb-3">
          <span className="font-display font-extrabold tracking-tight">Order filled</span>
          <span className="text-xs text-[#5b6b78]">Paper account, {d.modelName}</span>
        </div>
        <dl className="mt-3 space-y-1.5 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-[#5b6b78]">{k}</dt>
              <dd className="num font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="mt-6 text-center text-sm text-[#aab4dc]" style={{ opacity: local > 0.5 ? 1 : 0, transition: "opacity .5s" }}>
        Saved with its prompt and reply. Open it any time in the Inspector.
      </p>
    </div>
  );
}
