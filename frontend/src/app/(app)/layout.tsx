import { Suspense } from "react";
import { Sidebar } from "@/components/shell/Sidebar";
import { Topbar } from "@/components/shell/Topbar";
import { LiveUpdates } from "@/components/shell/LiveUpdates";
import { getIndices, getRiskSettings, USING_SAMPLE_DATA } from "@/lib/api";

// The shell renders immediately; the top bar's live data streams in.
async function LiveTopbar() {
  const [indices, risk] = await Promise.all([getIndices(), getRiskSettings()]);
  return <Topbar indices={indices} paused={risk.tradingPaused} />;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-bg flex min-h-screen flex-col lg:flex-row">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={<div className="h-[49px] border-b border-hairline bg-surface/70" />}>
          <LiveTopbar />
        </Suspense>
        {USING_SAMPLE_DATA && (
          <p className="border-b border-hairline bg-marigold-soft px-6 py-2 text-sm text-ink">
            Showing sample data. Prices and trades will go live once the backend is connected.
          </p>
        )}
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
        <LiveUpdates />
      </div>
    </div>
  );
}
