// Seeded PRNG so mock data is identical on server and client renders.
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function gaussian(rand: () => number) {
  const u = Math.max(rand(), 1e-9);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const roundTick = (n: number, tick = 0.05) => Math.round(n / tick) * tick;

/** Sample data is anchored to a fixed close: 3 Dec 2026, 15:30 IST. */
export const MOCK_NOW = Date.UTC(2026, 11, 3, 10, 0) / 1000;

/** Trading-day session starts (09:15 IST) for the last `n` weekdays up to MOCK_NOW. */
export function tradingDays(n: number): number[] {
  const days: number[] = [];
  const d = new Date(MOCK_NOW * 1000);
  while (days.length < n) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      days.unshift(
        Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 3, 45) / 1000,
      );
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return days;
}
