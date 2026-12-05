/** Research only. Bar timestamps are the opening minute in the exchange clock. */
export type ShadowBar = { minute: number; open: number; high: number; low: number; close: number };
export type ShadowTrade = { side: 1 | -1; entryMinute: number; exitMinute: number; entry: number; exit: number; reason: "STOP" | "TIME"; gross: number };

export function shadow1030(bars: readonly ShadowBar[], barMinutes: 1 | 5, pointValue = 0.2, slip = 5): ShadowTrade | null {
  const byMinute = new Map(bars.map((bar) => [bar.minute, bar]));
  const range: ShadowBar[] = [];
  // M1 only: the first trade may come late (up to 09:05); after it no minute may be missing.
  let open = 540;
  while (barMinutes === 1 && open < 545 && !byMinute.has(open)) open++;
  for (let minute = open; minute < 600; minute += barMinutes) {
    const bar = byMinute.get(minute);
    if (!bar) return null;
    range.push(bar);
  }
  const signalMinute = 630 - barMinutes; // M1 10:29, M5 10:25: both close at 10:30.
  for (let minute = 600; minute < signalMinute; minute += barMinutes)
    if (!byMinute.has(minute)) return null;
  const signal = byMinute.get(signalMinute);
  const first = byMinute.get(630);
  if (!signal || !first) return null;
  const high = Math.max(...range.map((bar) => bar.high));
  const low = Math.min(...range.map((bar) => bar.low));
  const side: 1 | -1 | 0 = signal.close > high ? 1 : signal.close < low ? -1 : 0;
  if (!side) return null;
  const entry = first.open + side * slip;
  const stop = entry - side * 250;
  const exitMinute = 1050 + 5 - barMinutes; // M5 17:30, M1 17:34: close at 17:35.
  for (let minute = 630; minute <= exitMinute; minute += barMinutes) {
    const bar = byMinute.get(minute);
    if (!bar) return null; // A missing bar invalidates the sample; no inferred exit.
    if ((side === 1 && bar.low <= stop) || (side === -1 && bar.high >= stop)) {
      const exit = stop - side * slip;
      return { side, entryMinute: 630, exitMinute: minute, entry, exit, reason: "STOP", gross: side * (exit - entry) * pointValue };
    }
    if (minute === exitMinute) {
      const exit = bar.close - side * slip;
      return { side, entryMinute: 630, exitMinute: minute, entry, exit, reason: "TIME", gross: side * (exit - entry) * pointValue };
    }
  }
  return null;
}

export const shadowNetScenarios = (gross: number) => [2, 4].map((roundTripCost) => ({
  roundTripCost, verified: false as const, net: gross - roundTripCost,
}));
