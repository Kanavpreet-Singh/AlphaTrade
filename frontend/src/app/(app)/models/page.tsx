import Link from "next/link";
import type { Metadata } from "next";
import { getLeaderboard } from "@/lib/api";
import { Change, PageHeader } from "@/components/ui";
import { inr } from "@/lib/format";

export const metadata: Metadata = { title: "Models" };

export default async function ModelsPage() {
  const board = await getLeaderboard();
  return (
    <div>
      <PageHeader title="Models" />
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {board.map(({ model, stats }, i) => (
          <li key={model.id}>
            <Link
              href={`/models/${model.id}`}
              className="block rounded-xl border border-hairline bg-surface p-5 transition-colors hover:border-peacock"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-lg font-bold">
                    <span className="h-3 w-3 rounded-full" style={{ background: model.color }} aria-hidden />
                    {model.name}
                  </div>
                  <div className="mt-0.5 text-sm text-slate">
                    {model.provider}, <code className="text-[0.8rem]">{model.modelId}</code>
                  </div>
                </div>
                <span className="num rounded-md bg-porcelain px-2 py-1 text-sm font-semibold">Rank {i + 1}</span>
              </div>
              <div className="mt-5 flex items-end justify-between">
                <div>
                  <div className="text-sm text-slate">Account value</div>
                  <div className="num text-xl font-semibold">{inr(stats.equity, 0)}</div>
                </div>
                <Change value={stats.returnPct} className="text-xl font-bold" />
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-hairline pt-4 text-sm">
                <div>
                  <div className="text-slate">Win rate</div>
                  <div className="num font-medium">{stats.winRate.toFixed(0)}%</div>
                </div>
                <div>
                  <div className="text-slate">Trades</div>
                  <div className="num font-medium">{stats.trades}</div>
                </div>
                <div>
                  <div className="text-slate">Runs every</div>
                  <div className="num font-medium">{model.cycleMinutes} min</div>
                </div>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
