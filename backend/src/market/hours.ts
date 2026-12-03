import { config } from "../config";
import { db } from "../db";

// NSE cash session: Monday–Friday, 09:15–15:30 IST, except exchange holidays
// (MarketHoliday table). Holidays are cached in memory and reloaded hourly.

const TZ = "Asia/Kolkata";
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;

export function istDate(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d); // YYYY-MM-DD
}

function istParts(d: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: get("weekday"), minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

let holidays = new Set<string>();
let loadedAt = 0;

export async function loadHolidays(force = false) {
  if (!force && Date.now() - loadedAt < 3600_000) return;
  const rows = await db.marketHoliday.findMany({ select: { date: true } });
  holidays = new Set(rows.map((r) => r.date.toISOString().slice(0, 10)));
  loadedAt = Date.now();
}

/** Pure session check against a given holiday set (unit-tested). */
export function isSessionOpen(d: Date, holidaySet: Set<string>) {
  const { weekday, minutes } = istParts(d);
  if (weekday === "Sat" || weekday === "Sun") return false;
  if (holidaySet.has(istDate(d))) return false;
  return minutes >= OPEN_MIN && minutes < CLOSE_MIN;
}

/** Uses the cached holiday list; call loadHolidays() periodically (the scheduler does). */
export function isMarketOpen(d = new Date()) {
  return isSessionOpen(d, holidays);
}

export function isHoliday(d = new Date()) {
  return holidays.has(istDate(d));
}

/** Whether models may trade right now (honours IGNORE_MARKET_HOURS for testing). */
export function canTrade(d = new Date()) {
  return config.ignoreMarketHours || isMarketOpen(d);
}

/** Start of the current IST trading day (09:15 IST). */
export function sessionStart(d = new Date()) {
  return new Date(`${istDate(d)}T09:15:00+05:30`);
}

export function istLabel(d = new Date()) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
}
