import { Sidebar } from "@/components/shell/Sidebar";
import { Topbar } from "@/components/shell/Topbar";
import { getIndices, USING_SAMPLE_DATA } from "@/lib/api";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const indices = await getIndices();
  return (
    <div className="app-bg flex min-h-screen flex-col lg:flex-row">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar indices={indices} />
        {USING_SAMPLE_DATA && (
          <p className="border-b border-hairline bg-marigold-soft px-6 py-2 text-sm text-ink">
            Showing sample data. Prices and trades will go live once the backend is connected.
          </p>
        )}
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
