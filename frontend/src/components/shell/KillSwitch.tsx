"use client";

import { useState } from "react";
import { OctagonPause, Play } from "lucide-react";

// UI only for now. Will call POST /api/risk/kill-switch once the backend exists.
export function KillSwitch() {
  const [paused, setPaused] = useState(false);
  const [confirming, setConfirming] = useState(false);

  if (confirming) {
    return (
      <div role="alertdialog" aria-label="Confirm pause" className="flex shrink-0 items-center gap-2 text-sm">
        <span className="hidden sm:inline">Pause every model?</span>
        <button
          className="rounded-md bg-loss px-3 py-1.5 font-semibold text-[#1a0506]"
          onClick={() => {
            setPaused(true);
            setConfirming(false);
          }}
        >
          Pause all trading
        </button>
        <button className="rounded-md px-2 py-1.5 text-slate hover:text-ink" onClick={() => setConfirming(false)}>
          Cancel
        </button>
      </div>
    );
  }

  return paused ? (
    <button
      onClick={() => setPaused(false)}
      className="flex shrink-0 items-center gap-2 rounded-md border border-loss bg-loss-soft px-3 py-1.5 text-sm font-semibold text-loss"
    >
      <Play size={15} aria-hidden />
      Trading paused. Resume
    </button>
  ) : (
    <button
      onClick={() => setConfirming(true)}
      className="flex shrink-0 items-center gap-2 rounded-md border border-hairline px-3 py-1.5 text-sm font-semibold text-ink hover:border-loss hover:text-loss"
    >
      <OctagonPause size={15} aria-hidden />
      <span className="hidden sm:inline">Pause all trading</span>
      <span className="sm:hidden">Pause</span>
    </button>
  );
}
