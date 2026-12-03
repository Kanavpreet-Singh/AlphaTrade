import Link from "next/link";
import type { Metadata } from "next";
import clsx from "clsx";
import type { TradeDecision } from "@/lib/types";
import { getDecisions, getModels } from "@/lib/api";
import { DecisionFeed } from "@/components/DecisionFeed";
import { PageHeader, Panel } from "@/components/ui";

export const metadata: Metadata = { title: "Trades" };

const ACTIONS = [
  { key: "", label: "All" },
  { key: "open", label: "Opens" },
  { key: "close", label: "Closes" },
  { key: "hold", label: "Holds" },
  { key: "blocked", label: "Blocked by risk" },
];

export default async function TradesPage({ searchParams }: PageProps<"/trades">) {
  const sp = await searchParams;
  const model = typeof sp.model === "string" ? sp.model : "";
  const action = typeof sp.action === "string" ? sp.action : "";
  const models = await getModels();
  const decisions = await getDecisions({
    modelId: model || undefined,
    action: action && action !== "blocked" ? (action as TradeDecision["action"]) : undefined,
    risk: action === "blocked" ? "rejected" : undefined,
  });

  const href = (next: { model?: string; action?: string }) => {
    const p = new URLSearchParams();
    const m = next.model ?? model;
    const a = next.action ?? action;
    if (m) p.set("model", m);
    if (a) p.set("action", a);
    const s = p.toString();
    return s ? `/trades?${s}` : "/trades";
  };

  const chip = (active: boolean) =>
    clsx(
      "flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium",
      active ? "border-peacock bg-peacock-soft text-peacock" : "border-hairline bg-surface text-slate hover:text-ink",
    );

  return (
    <div>
      <PageHeader title="Trades" />
      <div className="mb-5 space-y-3">
        <div className="stagger flex flex-wrap gap-2" role="group" aria-label="Filter by model">
          <Link href={href({ model: "" })} className={chip(!model)} aria-current={!model ? "true" : undefined}>
            All models
          </Link>
          {models.map((m) => (
            <Link key={m.id} href={href({ model: m.id })} className={chip(model === m.id)} aria-current={model === m.id ? "true" : undefined}>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: m.color }} aria-hidden />
              {m.name}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by action">
          {ACTIONS.map((a) => (
            <Link key={a.key} href={href({ action: a.key })} className={chip(action === a.key)} aria-current={action === a.key ? "true" : undefined}>
              {a.label}
            </Link>
          ))}
        </div>
      </div>
      <Panel title={`${decisions.length} decisions`}>
        <DecisionFeed decisions={decisions.slice(0, 80)} models={models} showModel={!model} />
      </Panel>
    </div>
  );
}
