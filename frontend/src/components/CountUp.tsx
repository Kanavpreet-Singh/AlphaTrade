"use client";

import { useEffect, useRef, useState } from "react";
import { inr, pct, price } from "@/lib/format";

const FORMATS = {
  inr0: (v: number) => inr(v, 0),
  inr2: (v: number) => inr(v, 2),
  price: (v: number) => price(v),
  pct: (v: number) => pct(v),
} as const;

/** Counts from a nearby value up to `value` once, on mount. */
/** `tabular` aligns digits in tables; turn it off for large display numbers. */
export function CountUp({ value, format, from, duration = 1100, tabular = true }: { value: number; format: keyof typeof FORMATS; from?: number; duration?: number; tabular?: boolean }) {
  const start = from ?? (format === "pct" ? 0 : value * 0.96);
  const [v, setV] = useState(value);
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    ran.current = true;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / duration);
      const e = 1 - Math.pow(1 - k, 4);
      setV(start + (value - start) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    setV(start);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, start, duration]);
  return <span className={tabular ? "num" : undefined}>{FORMATS[format](v)}</span>;
}
