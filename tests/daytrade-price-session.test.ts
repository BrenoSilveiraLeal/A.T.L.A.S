import { describe, expect, it } from "vitest";
import { priceWorker, type Candle, type FeedSnapshot } from "@/core/daytrade/agents";
import { INITIAL_STATUS } from "@/core/daytrade/desks";

const now = "2026-12-03T13:00:00.000Z";
const source = { source: "PROFITDLL_DAYTRADE", receivedAt: now, delayMs: 0, simulated: false };
const bar = (at: string, instrument = "WINZ26"): Candle => ({
  instrument, start: at, open: 100, high: 100, low: 100, close: 100, volume: 1, turnover: 100,
  provenance: { source: "PROFITDLL_HISTORY", receivedAt: now, delayMs: null, simulated: false, persisted: true },
});
const current = Array.from({ length: 30 }, (_, i) => bar(new Date(Date.parse("2026-12-03T12:00:00Z") + i * 60_000).toISOString()));
const check = (candles: Candle[]) => priceWorker.step(
  { provenance: [source], candles, book: [] } satisfies FeedSnapshot,
  { status: INITIAL_STATUS, now, limits: null, instrumentTickSize: 5 },
);

describe("DASH price session continuity", () => {
  it("ignores a previous session gap when evaluating today's continuous candles", () => {
    expect(check([bar("2026-12-02T12:00:00Z"), bar("2026-12-02T12:10:00Z"), ...current]).state).toBe("WORKING");
  });
  it("still blocks a gap in the evaluated session or a mixed instrument", () => {
    expect(check([...current.slice(0, 10), ...current.slice(11), bar("2026-12-03T12:30:00Z")]).state).toBe("BLOCKED");
    expect(check([...current.slice(0, 29), bar(current[29].start, "WING27")]).state).toBe("BLOCKED");
  });
});
