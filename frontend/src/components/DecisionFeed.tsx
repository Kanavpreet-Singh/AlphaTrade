import Link from "next/link";
import type { AgentModel, TradeDecision } from "@/lib/types";
import { fmtDateTime, price } from "@/lib/format";
import { Change, ModelChip, RiskTag, SideTag } from "./ui";

const ACTION_LABEL = { open: "Opened", close: "Closed", hold: "Held", order: "Placed order", cancel: "Cancelled order" } as const;
const BLOCKED_LABEL = { open: "Tried to open", close: "Tried to close", hold: "Held", order: "Tried to place order", cancel: "Tried to cancel" } as const;

export function DecisionFeed({
  decisions,
  models,
  showModel = true,
}: {
  decisions: TradeDecision[];
  models: AgentModel[];
  showModel?: boolean;
}) {
  if (decisions.length === 0) {
    return <p className="py-8 text-center text-sm text-slate">No decisions match these filters. Clear a filter to see more.</p>;
  }
  return (
    <ol className="stagger divide-y divide-hairline">
      {decisions.map((d) => {
        const model = models.find((m) => m.id === d.modelId)!;
        const blocked = d.risk === "rejected";
        return (
          <li key={d.id} className="py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {showModel && <ModelChip model={model} size="sm" />}
              <span className="font-semibold">
                {(blocked ? BLOCKED_LABEL : ACTION_LABEL)[d.action] ?? d.action}
                {d.symbol && (
                  <>
                    {" "}
                    <Link href={`/markets/${encodeURIComponent(d.symbol)}`} className="hover:underline">
                      {d.symbol}
                    </Link>
                  </>
                )}
              </span>
              {d.side && <SideTag side={d.side} />}
              {d.qty !== undefined && d.price !== undefined && (
                <span className="num text-slate">
                  {d.qty.toLocaleString("en-IN")} @ ₹{price(d.price)}
                </span>
              )}
              {d.pnl !== undefined && <Change value={d.pnl} kind="inr" className="font-semibold" />}
              <span className="ml-auto text-xs text-slate">{fmtDateTime(d.at)}</span>
            </div>
            <p className="mt-1.5 max-w-[75ch] text-sm leading-relaxed text-ink/85">{d.reasoning}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              {d.action !== "hold" && <RiskTag risk={d.risk} reason={d.riskReason} />}
              {blocked && <span className="text-xs text-loss">{d.riskReason}</span>}
              <Link href={`/inspector?id=${d.invocationId}`} className="text-xs font-medium text-peacock hover:underline">
                View prompt and response
              </Link>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
