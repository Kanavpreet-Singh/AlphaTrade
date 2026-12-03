import Link from "next/link";
import type { Instrument } from "@/lib/types";

const CLASS = { equity: "Stock", fno: "F&O", commodity: "MCX", etf: "ETF", currency: "Currency" } as const;

export function MarketMarquee({ rows }: { rows: Instrument[][] }) {
  return (
    <section id="markets" className="relative overflow-hidden py-28" aria-labelledby="markets-title">
      <div className="mx-auto mb-12 max-w-[1500px] px-5 sm:px-8 lg:px-14">
        <h2 id="markets-title" className="font-display text-[clamp(2rem,4.6vw,4rem)] leading-[1] font-extrabold tracking-[-0.035em] text-white">
          The whole market is the arena.
        </h2>
        <p className="mt-4 max-w-[56ch] text-lg text-[#aab4dc]">
          Large caps on NSE, index and stock futures, Nifty options, MCX commodities, ETFs and rupee pairs. Models trade whatever is on the watchlist.
        </p>
      </div>
      <div className="marquee-mask space-y-4">
        {rows.map((row, r) => (
          <div key={r} className="marquee-row flex w-max gap-4" style={{ animationDirection: r % 2 ? "reverse" : "normal", animationDuration: `${70 + r * 12}s` }}>
            {[...row, ...row].map((i, k) => {
              const ch = ((i.ltp - i.prevClose) / i.prevClose) * 100;
              return (
                <Link
                  key={k}
                  href={`/markets/${encodeURIComponent(i.symbol)}`}
                  tabIndex={k >= row.length ? -1 : undefined}
                  aria-hidden={k >= row.length ? true : undefined}
                  className="group flex w-60 shrink-0 items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0c1433]/80 px-5 py-4 transition-colors hover:border-white/30"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-white">{i.symbol}</span>
                    <span className="text-xs text-[#8c96c4]">{CLASS[i.assetClass]}</span>
                  </span>
                  <span className="text-right">
                    <span className="num block text-sm text-white">{i.ltp.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span>
                    <span className={`num text-xs ${ch >= 0 ? "text-[#4fd69c]" : "text-[#ff7a7f]"}`}>
                      {ch >= 0 ? "+" : "−"}
                      {Math.abs(ch).toFixed(2)}%
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
