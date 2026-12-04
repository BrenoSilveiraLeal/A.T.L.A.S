import { describe, expect, it } from "vitest";
import { compareWithCdi } from "@/core/live-compare";

const cdi = [{ date: "2026-11-05", pct: 1 }, { date: "2026-11-06", pct: 1 }, { date: "2026-11-09", pct: 1 }];

describe("carteira real contra o CDI", () => {
  it("usa os mesmos valores nas mesmas datas", () => {
    const r = compareWithCdi([{ date: "2026-11-05", amount: 100 }, { date: "2026-11-09", amount: 100 }], 210, cdi)!;
    expect(r).toMatchObject({ from: "2026-11-05", invested: 200, atlasGain: 10 });
    expect(r.cdiGain).toBe(4.03); // 100 × (1,01³ − 1) + 100 × 0,01
  });

  it("venda e provento contam como dinheiro que voltou e deixam de render no CDI", () => {
    const r = compareWithCdi([{ date: "2026-11-05", amount: 100 }, { date: "2026-11-09", amount: -50 }], 60, cdi)!;
    expect(r).toMatchObject({ invested: 100, returned: 50, atlasGain: 10 });
    expect(r.cdiGain).toBe(2.53); // 3,0301 − 0,50
  });

  it("sem operações não há comparação", () => {
    expect(compareWithCdi([], 0, cdi)).toBeNull();
  });
});
