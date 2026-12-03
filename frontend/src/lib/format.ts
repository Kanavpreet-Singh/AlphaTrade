const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₹12,34,567.89 — Indian digit grouping. */
export function inr(value: number, decimals: 0 | 2 = 2): string {
  const f = decimals === 0 ? inr0 : inr2;
  return `${value < 0 ? "−" : ""}₹${f.format(Math.abs(value))}`;
}

/** Price without the currency sign. */
export function price(value: number): string {
  return inr2.format(value);
}

/** Compact Indian units: 1.2 L, 3.4 Cr. */
export function compactInr(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return `${sign}₹${inr0.format(abs)}`;
}

export function compactNum(value: number): string {
  if (value >= 1e7) return `${(value / 1e7).toFixed(2)} Cr`;
  if (value >= 1e5) return `${(value / 1e5).toFixed(2)} L`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)} K`;
  return inr0.format(value);
}

export function pct(value: number, withSign = true): string {
  const s = Math.abs(value).toFixed(2) + "%";
  if (!withSign) return s;
  if (value > 0) return "+" + s;
  if (value < 0) return "−" + s;
  return s;
}

export function signed(value: number): string {
  const s = inr2.format(Math.abs(value));
  return value > 0 ? `+${s}` : value < 0 ? `−${s}` : s;
}

const timeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const dateFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
});
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export const fmtTime = (t: number) => timeFmt.format(t * 1000);
export const fmtDate = (t: number) => dateFmt.format(t * 1000);
export const fmtDateTime = (t: number) => dateTimeFmt.format(t * 1000);

export function changePct(ltp: number, prev: number) {
  return ((ltp - prev) / prev) * 100;
}
