import Link from "next/link";
import type { AgentModel, Position } from "@/lib/types";
import { price } from "@/lib/format";
import { Change, ModelChip, SideTag, td, tdR, th, thR } from "./ui";

export function PositionsTable({
  positions,
  models,
  showModel = true,
}: {
  positions: Position[];
  models: AgentModel[];
  showModel?: boolean;
}) {
  if (positions.length === 0) {
    return <p className="p-6 text-center text-sm text-slate">No open positions. The model is holding cash.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-hairline">
          <tr>
            {showModel && <th className={th}>Model</th>}
            <th className={th}>Instrument</th>
            <th className={th}>Side</th>
            <th className={thR}>Qty</th>
            <th className={thR}>Avg price</th>
            <th className={thR}>LTP</th>
            <th className={thR}>Stop / target</th>
            <th className={thR}>P&amp;L</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-hairline">
          {positions.map((p) => {
            const pnl = (p.ltp - p.entryPrice) * p.qty * (p.side === "long" ? 1 : -1);
            const pnlPct = ((p.ltp - p.entryPrice) / p.entryPrice) * 100 * (p.side === "long" ? 1 : -1);
            return (
              <tr key={p.id} className="hover:bg-porcelain/60">
                {showModel && (
                  <td className={td}>
                    <ModelChip model={models.find((m) => m.id === p.modelId)!} size="sm" />
                  </td>
                )}
                <td className={td}>
                  <Link href={`/markets/${encodeURIComponent(p.symbol)}`} className="font-semibold hover:underline">
                    {p.symbol}
                  </Link>
                </td>
                <td className={td}>
                  <SideTag side={p.side} />
                </td>
                <td className={tdR}>{p.qty.toLocaleString("en-IN")}</td>
                <td className={tdR}>{price(p.entryPrice)}</td>
                <td className={tdR}>{price(p.ltp)}</td>
                <td className={`${tdR} text-slate`}>
                  {price(p.stopLoss)} / {price(p.takeProfit)}
                </td>
                <td className={tdR}>
                  <Change value={pnl} kind="inr" className="font-semibold" />
                  <div className="text-xs">
                    <Change value={pnlPct} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
