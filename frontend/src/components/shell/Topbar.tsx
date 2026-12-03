import type { IndexQuote } from "@/lib/types";
import { changePct, pct, price } from "@/lib/format";
import { MarketStatus } from "./MarketStatus";
import { KillSwitch } from "./KillSwitch";

export function Topbar({ indices, paused }: { indices: IndexQuote[]; paused?: boolean }) {
  return (
    <header className="flex items-center gap-4 border-b border-hairline bg-surface/70 px-4 backdrop-blur-md sm:px-6">
      <div className="relative min-w-0 flex-1 overflow-hidden py-3" aria-label="Index prices">
        <div className="ticker-track flex w-max gap-8">
          {[...indices, ...indices].map((q, i) => {
            const ch = changePct(q.value, q.prevClose);
            return (
              <span key={i} aria-hidden={i >= indices.length} className="flex items-baseline gap-2 text-sm whitespace-nowrap">
                <span className="font-semibold">{q.symbol}</span>
                <span className="num">{price(q.value)}</span>
                <span className={`num ${ch >= 0 ? "text-gain" : "text-loss"}`}>{pct(ch)}</span>
              </span>
            );
          })}
        </div>
      </div>
      <MarketStatus />
      <KillSwitch initialPaused={paused} />
    </header>
  );
}
