import { config } from "../config";

// NSE cash session: Monday–Friday, 09:15–15:30 IST. Exchange holidays are not
// modelled yet; Yahoo simply returns no new bars on those days.

function istParts(d: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: get("weekday"), minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

export function isMarketOpen(d = new Date()) {
  const { weekday, minutes } = istParts(d);
  return !["Sat", "Sun"].includes(weekday) && minutes >= 9 * 60 + 15 && minutes < 15 * 60 + 30;
}

/** Whether models may trade right now (honours IGNORE_MARKET_HOURS for testing). */
export function canTrade(d = new Date()) {
  return config.ignoreMarketHours || isMarketOpen(d);
}

/** Start of the current IST trading day (09:15 IST) as a Date. */
export function sessionStart(d = new Date()) {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d); // YYYY-MM-DD
  return new Date(`${ymd}T09:15:00+05:30`);
}

export function istLabel(d = new Date()) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}
