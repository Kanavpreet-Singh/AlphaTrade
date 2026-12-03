"use client";

import { useEffect, useState } from "react";

// NSE cash session: Mon–Fri, 09:15–15:30 IST. Exchange holidays are not handled yet.
function nseStatus(now: Date) {
  const ist = new Date(now.getTime() + (5.5 * 60 + now.getTimezoneOffset()) * 60000);
  const day = ist.getDay();
  const mins = ist.getHours() * 60 + ist.getMinutes();
  const hhmm = `${String(ist.getHours()).padStart(2, "0")}:${String(ist.getMinutes()).padStart(2, "0")}`;
  const weekday = day >= 1 && day <= 5;
  if (weekday && mins >= 555 && mins < 930) return { open: true, label: "Market open", detail: `${hhmm} IST, closes 15:30` };
  if (weekday && mins >= 540 && mins < 555) return { open: false, label: "Pre-open", detail: `${hhmm} IST, opens 09:15` };
  return { open: false, label: "Market closed", detail: `${hhmm} IST, opens 09:15 next weekday` };
}

export function MarketStatus() {
  const [status, setStatus] = useState<ReturnType<typeof nseStatus> | null>(null);
  useEffect(() => {
    const tick = () => setStatus(nseStatus(new Date()));
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);
  if (!status) return <div className="hidden w-40 md:block" />;
  return (
    <div className="hidden shrink-0 items-center gap-2 text-sm md:flex" title={status.detail}>
      <span
        className={`h-2 w-2 rounded-full ${status.open ? "live-dot bg-gain" : ""}`}
        style={status.open ? undefined : { background: "var(--axis)" }}
        aria-hidden
      />
      <span className="font-medium">{status.label}</span>
      <span className="hidden text-slate xl:inline">{status.detail}</span>
    </div>
  );
}
