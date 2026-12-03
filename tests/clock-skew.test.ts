import { describe, expect, it } from "vitest";
import { clampClockSkew } from "@/core/autopilot";

describe("terminal quotes ahead of a slow computer clock", () => {
  const now = Date.parse("2026-12-03T17:50:00.000Z");
  it("stamps a few seconds ahead with the local time", () => {
    expect(clampClockSkew("2026-12-03T17:50:03.600Z", now)).toBe("2026-12-03T17:50:00.000Z");
  });
  it("leaves past quotes and far-future ones untouched", () => {
    expect(clampClockSkew("2026-12-03T17:49:00.000Z", now)).toBe("2026-12-03T17:49:00.000Z");
    expect(clampClockSkew("2026-12-03T17:50:30.000Z", now)).toBe("2026-12-03T17:50:30.000Z");
  });
});
