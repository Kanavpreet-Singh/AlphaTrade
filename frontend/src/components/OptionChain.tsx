import clsx from "clsx";
import type { OptionRow } from "@/lib/types";
import { compactNum, price } from "@/lib/format";
import { Change } from "./ui";

// Calls on the left, puts on the right, strike in the middle. In-the-money
// cells get a faint tint; the bar behind OI shows relative open interest.
export function OptionChain({ spot, rows }: { spot: number; rows: OptionRow[] }) {
  const maxOi = Math.max(...rows.flatMap((r) => [r.call.oi, r.put.oi]));
  const atmStrike = rows.reduce((best, r) => (Math.abs(r.strike - spot) < Math.abs(best - spot) ? r.strike : best), rows[0].strike);
  const cell = "px-3 py-2 text-right num whitespace-nowrap";
  const head = "px-3 py-2 text-right text-xs font-medium text-slate whitespace-nowrap";

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-hairline">
            <th colSpan={5} className="px-3 pt-3 pb-1 text-center text-sm font-semibold">
              Calls
            </th>
            <th className="px-3 pt-3 pb-1" />
            <th colSpan={5} className="px-3 pt-3 pb-1 text-center text-sm font-semibold">
              Puts
            </th>
          </tr>
          <tr className="border-b border-hairline">
            <th className={head}>OI</th>
            <th className={head}>OI chg</th>
            <th className={head}>Volume</th>
            <th className={head}>IV</th>
            <th className={head}>LTP</th>
            <th className="bg-porcelain px-3 py-2 text-center text-xs font-semibold">Strike</th>
            <th className={head}>LTP</th>
            <th className={head}>IV</th>
            <th className={head}>Volume</th>
            <th className={head}>OI chg</th>
            <th className={head}>OI</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const callItm = r.strike < spot;
            const putItm = r.strike > spot;
            const atm = r.strike === atmStrike;
            return (
              <tr key={r.strike} className={clsx("border-b border-hairline last:border-0", atm && "border-y-2 border-y-marigold")}>
                <td className={clsx(cell, "relative", callItm && "bg-marigold-soft/50")}>
                  <OiBar value={r.call.oi} max={maxOi} side="call" />
                  <span className="relative">{compactNum(r.call.oi)}</span>
                </td>
                <td className={clsx(cell, callItm && "bg-marigold-soft/50")}>
                  <Change value={r.call.oiChange / 1e5} className="text-xs" />
                </td>
                <td className={clsx(cell, "text-slate", callItm && "bg-marigold-soft/50")}>{compactNum(r.call.volume)}</td>
                <td className={clsx(cell, "text-slate", callItm && "bg-marigold-soft/50")}>{r.call.iv.toFixed(1)}</td>
                <td className={clsx(cell, "font-semibold", callItm && "bg-marigold-soft/50")}>{price(r.call.ltp)}</td>
                <td className="bg-porcelain px-3 py-2 text-center font-semibold num">{r.strike.toLocaleString("en-IN")}</td>
                <td className={clsx(cell, "font-semibold", putItm && "bg-marigold-soft/50")}>{price(r.put.ltp)}</td>
                <td className={clsx(cell, "text-slate", putItm && "bg-marigold-soft/50")}>{r.put.iv.toFixed(1)}</td>
                <td className={clsx(cell, "text-slate", putItm && "bg-marigold-soft/50")}>{compactNum(r.put.volume)}</td>
                <td className={clsx(cell, putItm && "bg-marigold-soft/50")}>
                  <Change value={r.put.oiChange / 1e5} className="text-xs" />
                </td>
                <td className={clsx(cell, "relative", putItm && "bg-marigold-soft/50")}>
                  <OiBar value={r.put.oi} max={maxOi} side="put" />
                  <span className="relative">{compactNum(r.put.oi)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="border-t border-hairline px-4 py-3 text-xs text-slate">
        OI change is in lakh contracts. Shaded cells are in the money. The outlined row is the strike nearest spot.
      </p>
    </div>
  );
}

function OiBar({ value, max, side }: { value: number; max: number; side: "call" | "put" }) {
  return (
    <span
      aria-hidden
      className={clsx("absolute top-1.5 bottom-1.5 rounded-sm bg-peacock-soft", side === "call" ? "right-0" : "left-0")}
      style={{ width: `${(value / max) * 100}%` }}
    />
  );
}
