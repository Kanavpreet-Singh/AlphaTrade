// Position arithmetic with no I/O, shared by the live portfolio and the backtester.

/** Unrealised P&L of a position at a price (positive is a gain for either side). */
export function unrealised(p: { side: string; qty: number; entryPrice: number }, ltp: number) {
  return (ltp - p.entryPrice) * p.qty * (p.side === "long" ? 1 : -1);
}
