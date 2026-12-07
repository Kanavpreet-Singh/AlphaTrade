"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import { LIVE_BACKEND } from "@/lib/client-api";

// Listens to the backend's event stream (SSE) and re-renders the current page
// when something changes: a decision, a fill, a snapshot or the kill switch.
// Refreshes are debounced so a burst of events triggers one re-render.

const REFRESH_ON = new Set(["decision", "position", "snapshot", "settings", "backtest"]);

export function LiveUpdates() {
  const router = useRouter();
  const [state, setState] = useState<"connecting" | "live" | "offline">("connecting");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!LIVE_BACKEND) return;
    const es = new EventSource(`${LIVE_BACKEND}/api/events`);
    es.onopen = () => setState("live");
    es.onerror = () => setState("offline"); // EventSource reconnects by itself
    es.onmessage = (msg) => {
      let type = "";
      try {
        type = JSON.parse(msg.data).type;
      } catch {
        return;
      }
      if (!REFRESH_ON.has(type)) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => router.refresh(), 1500);
    };
    return () => {
      es.close();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [router]);

  if (!LIVE_BACKEND) return null;
  return (
    <div
      role="status"
      className="fixed right-4 bottom-4 z-30 flex items-center gap-2 rounded-full border border-hairline bg-surface/90 px-3 py-1.5 text-xs backdrop-blur"
    >
      <span className={clsx("h-2 w-2 rounded-full", state === "live" ? "live-dot bg-gain" : state === "offline" ? "bg-loss" : "bg-slate")} />
      {state === "live" ? "Live" : state === "offline" ? "Reconnecting…" : "Connecting…"}
    </div>
  );
}
