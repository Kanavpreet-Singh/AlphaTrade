"use client";

import Link from "next/link";
import clsx from "clsx";
import { useInView } from "./useInView";

export type PlayerCard = {
  id: string;
  name: string;
  provider: string;
  modelId: string;
  color: string;
  kind: "llm" | "baseline";
  returnPct: number;
  equityLabel: string;
  winRate: number;
  sharpe: number;
  maxDd: number;
  trades: number;
  curve: number[]; // return % series
};

export function PlayerSelect({ players }: { players: PlayerCard[] }) {
  const [ref, inView] = useInView<HTMLDivElement>(0.15);
  return (
    <section id="players" className="relative px-5 py-28 sm:px-8 lg:px-14">
      <div className="mx-auto max-w-[1500px]">
        <div className="mb-14 grid gap-6 lg:grid-cols-2 lg:items-end">
          <h2 className="font-display text-[clamp(2rem,4.6vw,4rem)] leading-[1] font-extrabold tracking-[-0.035em] text-white">
            Choose a player.
          </h2>
          <p className="max-w-[52ch] text-lg leading-relaxed text-[#aab4dc] lg:justify-self-end">
            Same prompt, same data, same risk limits. The only difference is the model making the call, so the standings show which one reads the Indian market best.
          </p>
        </div>
        <div ref={ref} className={clsx("grid gap-5 sm:grid-cols-2 xl:grid-cols-5", inView && "is-inview")}>
          {players.map((p, i) => (
            <Card key={p.id} p={p} rank={i + 1} delay={i * 90} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Card({ p, rank, delay }: { p: PlayerCard; rank: number; delay: number }) {
  const onMove = (e: React.PointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    e.currentTarget.style.setProperty("--rx", `${(0.5 - y) * 14}deg`);
    e.currentTarget.style.setProperty("--ry", `${(x - 0.5) * 16}deg`);
    e.currentTarget.style.setProperty("--gx", `${x * 100}%`);
    e.currentTarget.style.setProperty("--gy", `${y * 100}%`);
  };
  const onLeave = (e: React.PointerEvent<HTMLAnchorElement>) => {
    e.currentTarget.style.setProperty("--rx", "0deg");
    e.currentTarget.style.setProperty("--ry", "0deg");
  };

  const bars = [
    { label: "Win rate", value: `${p.winRate.toFixed(0)}%`, fill: p.winRate / 100 },
    { label: "Sharpe", value: p.sharpe.toFixed(2), fill: Math.max(0, Math.min(1, p.sharpe / 4)) },
    { label: "Max drawdown", value: `−${p.maxDd.toFixed(1)}%`, fill: Math.min(1, p.maxDd / 10) },
  ];

  return (
    <Link
      href={`/models/${p.id}`}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      className="player-card group relative block rounded-2xl"
      style={{ ["--c" as string]: p.color, ["--d" as string]: `${delay}ms` }}
    >
      <div className="player-card-inner relative h-full overflow-hidden rounded-2xl border border-white/10 bg-[#0c1433] p-5">
        <div className="pointer-events-none absolute -top-24 -right-16 h-56 w-56 rounded-full opacity-40 blur-3xl transition-opacity duration-500 group-hover:opacity-70" style={{ background: p.color }} />
        <div className="player-glare pointer-events-none absolute inset-0" />

        <div className="relative flex items-start justify-between">
          <span className={clsx("font-display text-5xl font-extrabold tracking-tighter", rank === 1 ? "text-gradient-gold" : "text-white/15")}>{rank}</span>
          <span className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-[#aab4dc]">
            {p.kind === "baseline" ? "Rule-based" : p.provider}
          </span>
        </div>

        <h3 className="relative mt-6 font-display text-xl font-semibold tracking-tight text-white">{p.name}</h3>
        <code className="relative text-xs text-[#8c96c4]">{p.modelId}</code>

        <Spark values={p.curve} color={p.color} />

        <div className="relative flex items-end justify-between">
          <div>
            <div className="text-xs text-[#8c96c4]">Return</div>
            <div className={clsx("num font-display text-3xl font-extrabold tracking-tight", p.returnPct >= 0 ? "text-[#4fd69c]" : "text-[#ff7a7f]")}>
              {p.returnPct >= 0 ? "+" : "−"}
              {Math.abs(p.returnPct).toFixed(2)}%
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs text-[#8c96c4]">Account</div>
            <div className="num text-sm font-semibold text-white">{p.equityLabel}</div>
          </div>
        </div>

        <dl className="relative mt-5 space-y-3">
          {bars.map((b) => (
            <div key={b.label}>
              <div className="mb-1 flex justify-between text-xs">
                <dt className="text-[#8c96c4]">{b.label}</dt>
                <dd className="num text-white">{b.value}</dd>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-white/10">
                <div className="stat-bar h-full rounded-full" style={{ ["--w" as string]: b.fill, background: b.label === "Max drawdown" ? "#ff7a7f" : p.color }} />
              </div>
            </div>
          ))}
        </dl>
        <div className="relative mt-5 flex items-center justify-between border-t border-white/10 pt-4 text-sm">
          <span className="text-[#8c96c4]">
            <span className="num text-white">{p.trades}</span> trades
          </span>
          <span className="font-medium text-white transition-transform group-hover:translate-x-1">View profile</span>
        </div>
      </div>
    </Link>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const w = 240;
  const h = 64;
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 4 - ((v - lo) / span) * (h - 8)]);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  const zeroY = h - 4 - ((0 - lo) / span) * (h - 8);
  const id = `sp-${color.slice(1)}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="relative my-5 h-16 w-full overflow-visible" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity="0.35" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="0" x2={w} y1={zeroY} y2={zeroY} stroke="rgba(255,255,255,0.15)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
      <path d={`${d}L${w},${h}L0,${h}Z`} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" className="spark-line" style={{ filter: `drop-shadow(0 0 6px ${color})` }} pathLength={1} />
    </svg>
  );
}
