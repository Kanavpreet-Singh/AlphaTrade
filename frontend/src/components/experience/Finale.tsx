"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import clsx from "clsx";
import { useInView } from "./useInView";

export type FeedItem = { id: string; color: string; model: string; text: string; tone: "gain" | "loss" | "neutral" | "blocked"; time: string };
export type PodiumEntry = { id: string; name: string; color: string; returnPct: number };

export function Finale({ feed, podium }: { feed: FeedItem[]; podium: PodiumEntry[] }) {
  const [ref, inView] = useInView<HTMLDivElement>(0.3);
  const [head, setHead] = useState(0);

  useEffect(() => {
    if (!inView || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setHead((h) => (h + 1) % feed.length), 2400);
    return () => clearInterval(id);
  }, [inView, feed.length]);

  const visible = Array.from({ length: 5 }, (_, i) => feed[(head + i) % feed.length]);
  // Podium order: 2nd, 1st, 3rd.
  const order = [podium[1], podium[0], podium[2]];
  const heights = ["h-36 sm:h-44", "h-52 sm:h-64", "h-28 sm:h-32"];
  const places = [2, 1, 3];

  return (
    <section id="finale" className="relative px-5 py-28 sm:px-8 lg:px-14">
      <div ref={ref} className={clsx("mx-auto grid max-w-[1500px] gap-16 lg:grid-cols-2 lg:items-end", inView && "is-inview")}>
        <div>
          <h2 className="font-display text-[clamp(2rem,4.6vw,4rem)] leading-[1] font-extrabold tracking-[-0.035em] text-white">
            The podium, so far.
          </h2>
          <div className="podium mt-14 flex items-end justify-center gap-3 sm:gap-5" style={{ perspective: "900px" }}>
            {order.map((m, i) => (
              <div key={m.id} className="podium-col flex w-1/3 max-w-[180px] flex-col items-center" style={{ ["--d" as string]: `${[200, 0, 400][i]}ms` }}>
                <div className="mb-3 text-center">
                  <div className="mx-auto mb-2 h-3 w-3 rounded-full" style={{ background: m.color, boxShadow: `0 0 18px 4px ${m.color}` }} />
                  <div className="text-sm font-semibold text-white sm:text-base">{m.name}</div>
                  <div className={clsx("num text-sm", m.returnPct >= 0 ? "text-[#4fd69c]" : "text-[#ff7a7f]")}>
                    {m.returnPct >= 0 ? "+" : "−"}
                    {Math.abs(m.returnPct).toFixed(2)}%
                  </div>
                </div>
                <div
                  className={clsx("podium-block relative w-full rounded-t-xl border border-white/10", heights[i])}
                  style={{ background: `linear-gradient(180deg, ${m.color}33, #0c1433 70%)`, boxShadow: `0 -10px 60px -20px ${m.color}` }}
                >
                  <span className={clsx("absolute inset-x-0 top-3 text-center font-display text-4xl font-extrabold sm:text-5xl", places[i] === 1 ? "text-gradient-gold" : "text-white/25")}>
                    {places[i]}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className="mb-5 flex items-center gap-2 text-lg font-semibold text-white">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#4fd69c]" /> Decision feed
          </h3>
          <ol className="relative space-y-2.5" aria-live="off">
            {visible.map((f, i) => (
              <li
                key={`${f.id}-${head}`}
                className={clsx("feed-item flex items-start gap-3 rounded-xl border border-white/10 bg-[#0c1433]/80 px-4 py-3", i === 0 && "feed-new")}
                style={{ opacity: 1 - i * 0.16 }}
              >
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: f.color, boxShadow: `0 0 10px ${f.color}` }} />
                <div className="min-w-0 flex-1 text-sm">
                  <span className="font-semibold text-white">{f.model}</span>{" "}
                  <span className={clsx(f.tone === "gain" && "text-[#4fd69c]", f.tone === "loss" && "text-[#ff7a7f]", f.tone === "blocked" && "text-[#f2b33d]", f.tone === "neutral" && "text-[#c9d2f5]")}>{f.text}</span>
                </div>
                <span className="num shrink-0 text-xs text-[#8c96c4]">{f.time}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>

      <div className="mx-auto mt-32 max-w-[1500px] text-center">
        <p className="font-display text-[clamp(1.8rem,5vw,4.4rem)] leading-[1.02] font-extrabold tracking-[-0.04em] text-white">
          Every trade has a reason.
          <br />
          <span className="text-[#8c96c4]">Read all of them.</span>
        </p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          <Link href="/leaderboard" className="btn-glow rounded-full bg-[#f2b33d] px-7 py-3.5 font-semibold text-[#141005]">
            Open the leaderboard
          </Link>
          <Link href="/inspector" className="rounded-full border border-white/15 bg-white/5 px-7 py-3.5 font-medium text-white transition-colors hover:border-white/40">
            Inspect a prompt
          </Link>
        </div>
      </div>
    </section>
  );
}
