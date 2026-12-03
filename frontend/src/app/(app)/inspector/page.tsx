import Link from "next/link";
import type { Metadata } from "next";
import clsx from "clsx";
import { getInvocation, getInvocations, getModels } from "@/lib/api";
import { ModelChip, PageHeader, Panel, RiskTag } from "@/components/ui";
import { fmtDateTime, inr } from "@/lib/format";

export const metadata: Metadata = { title: "Inspector" };

export default async function InspectorPage({ searchParams }: PageProps<"/inspector">) {
  const sp = await searchParams;
  const modelFilter = typeof sp.model === "string" ? sp.model : "";
  const [models, list] = await Promise.all([getModels(), getInvocations(modelFilter || undefined)]);
  const selectedId = typeof sp.id === "string" ? sp.id : list[0]?.id;
  const selected = selectedId ? await getInvocation(selectedId) : undefined;
  const selModel = selected ? models.find((m) => m.id === selected.modelId)! : undefined;
  const qs = (id: string) => `/inspector?${new URLSearchParams({ ...(modelFilter ? { model: modelFilter } : {}), id })}`;

  return (
    <div>
      <PageHeader title="Inspector">
        <p className="max-w-md text-sm text-slate">Every model call: the exact prompt sent, the reply, and what the risk manager did with each tool call.</p>
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Panel
          title="Calls"
          bodyClassName="max-h-[70vh] overflow-y-auto"
          action={
            <form action="/inspector">
              <label className="sr-only" htmlFor="model">Model</label>
              <select id="model" name="model" defaultValue={modelFilter} className="rounded-md border border-hairline bg-surface px-2 py-1 text-sm">
                <option value="">All models</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
              <button className="ml-2 text-sm font-medium text-peacock">Apply</button>
            </form>
          }
        >
          <ul className="stagger divide-y divide-hairline">
            {list.slice(0, 120).map((inv) => {
              const m = models.find((x) => x.id === inv.modelId)!;
              const tool = inv.toolCalls[0];
              return (
                <li key={inv.id}>
                  <Link
                    href={qs(inv.id)}
                    aria-current={inv.id === selectedId ? "true" : undefined}
                    className={clsx("block px-4 py-3 text-sm", inv.id === selectedId ? "bg-peacock-soft" : "hover:bg-porcelain")}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <ModelChip model={m} link={false} size="sm" />
                      <span className="text-xs text-slate">{fmtDateTime(inv.at)}</span>
                    </div>
                    <div className="mt-1 flex items-center gap-2 pl-[18px] text-xs text-slate">
                      <code className="text-ink">{tool.name}</code>
                      {tool.args.symbol ? <span>{String(tool.args.symbol)}</span> : null}
                      {tool.risk === "rejected" && <span className="font-medium text-loss">Blocked</span>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Panel>

        {selected && selModel ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-hairline bg-surface px-5 py-4 text-sm">
              <ModelChip model={selModel} />
              <span className="text-slate">{fmtDateTime(selected.at)} IST</span>
              <span><span className="text-slate">Latency</span> <span className="num">{(selected.latencyMs / 1000).toFixed(1)} s</span></span>
              <span><span className="text-slate">Tokens</span> <span className="num">{selected.inputTokens.toLocaleString("en-IN")} in, {selected.outputTokens.toLocaleString("en-IN")} out</span></span>
              <span><span className="text-slate">Cost</span> <span className="num">{inr(selected.costInr)}</span></span>
            </div>
            <Panel title="Prompt">
              <pre className="max-h-96 overflow-auto rounded-lg bg-porcelain p-4 font-mono text-[0.8rem] leading-relaxed whitespace-pre-wrap">{selected.prompt}</pre>
            </Panel>
            <Panel title="Model reply">
              <p className="max-w-[75ch] leading-relaxed">{selected.response}</p>
            </Panel>
            <Panel title="Tool calls">
              <ul className="space-y-4">
                {selected.toolCalls.map((t, i) => (
                  <li key={i} className="rounded-lg border border-hairline">
                    <div className="flex items-center justify-between border-b border-hairline px-4 py-2">
                      <code className="font-semibold">{t.name}</code>
                      {t.name !== "hold" && <RiskTag risk={t.risk} />}
                    </div>
                    <pre className="overflow-auto px-4 py-3 font-mono text-[0.8rem]">{JSON.stringify(t.args, null, 2)}</pre>
                    <div className={clsx("border-t border-hairline px-4 py-2 text-sm", t.risk === "rejected" ? "text-loss" : "text-slate")}>{t.result}</div>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>
        ) : (
          <Panel>
            <p className="text-sm text-slate">Pick a call on the left to see its prompt and reply.</p>
          </Panel>
        )}
      </div>
    </div>
  );
}
