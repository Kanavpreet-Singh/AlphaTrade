import clsx from "clsx";
import type { RestingOrder } from "@/lib/types";
import { fmtDateTime, price } from "@/lib/format";
import { SideTag, td, tdR, th, thR } from "./ui";

const STATUS_STYLE: Record<RestingOrder["status"], string> = {
  pending: "bg-peacock-soft text-peacock",
  triggered: "bg-peacock-soft text-peacock",
  filled: "bg-gain-soft text-gain",
  rejected: "bg-loss-soft text-loss",
  cancelled: "bg-porcelain text-slate",
  expired: "bg-porcelain text-slate",
};

/** Limit and stop entry orders with their lifecycle status. */
export function OrdersTable({ orders }: { orders: RestingOrder[] }) {
  if (!orders.length) return <p className="p-5 text-sm text-slate">No limit or stop orders yet. Models place them with the placeOrder tool to wait for a price.</p>;
  return (
    <table className="w-full text-sm">
      <thead className="border-b border-hairline">
        <tr>
          <th className={th}>Symbol</th>
          <th className={th}>Order</th>
          <th className={thR}>Qty</th>
          <th className={thR}>Trigger</th>
          <th className={thR}>Stop / target</th>
          <th className={th}>Status</th>
          <th className={th}>Placed</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-hairline">
        {orders.map((o) => (
          <tr key={o.id} title={o.reasoning}>
            <td className={`${td} font-medium`}>{o.symbol}</td>
            <td className={td}>
              <span className="mr-2 text-xs font-semibold uppercase text-slate">{o.type}</span>
              <SideTag side={o.side} />
            </td>
            <td className={tdR}>{o.quantity.toLocaleString("en-IN")}</td>
            <td className={tdR}>{price(o.triggerPrice)}</td>
            <td className={tdR}>{price(o.stopLoss)} / {price(o.takeProfit)}</td>
            <td className={td}>
              <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[o.status])}>{o.status}</span>
              {o.fillPrice != null && <span className="num ml-2 text-xs text-slate">@ {price(o.fillPrice)}</span>}
              {o.statusReason && o.status !== "filled" && <div className="mt-0.5 max-w-72 truncate text-xs text-slate" title={o.statusReason}>{o.statusReason}</div>}
            </td>
            <td className={`${td} text-xs text-slate`}>{fmtDateTime(o.createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
