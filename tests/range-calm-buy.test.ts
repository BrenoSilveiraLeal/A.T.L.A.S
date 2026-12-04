import { describe, expect, it } from "vitest";
import { entryCheck, rangeDecision, RANGE_DEFAULTS } from "@/core/range";

// 6-month low R$ 10, long stretch near R$ 11,40, then a slow slide (under 8% in 20 sessions).
const closes = [10, ...Array<number>(100).fill(11.4), 11.3, 11.2, 11.1, 11.0];
const decide = (price: number, series: number[] = closes) =>
  rangeDecision({ closes: series, price, quantity: 0, cost: 0, cash: 500, minOrder: 40 }, RANGE_DEFAULTS);

describe("compra sem queda grande (regra em uso)", () => {
  it("não compra ainda caindo e longe da mínima, mesmo dentro da faixa de 15%", () => {
    const d = decide(10.9);
    expect(d.action).toBe("HOLD");
    expect(d.reason).toContain("oscilação normal");
  });

  it("compra encostado na mínima: até 2% acima dela", () => {
    const near = [10, ...Array<number>(100).fill(10.5), 10.4, 10.3, 10.25];
    expect(decide(10.2, near).action).toBe("BUY");
    expect(decide(10.21, near).action).toBe("HOLD");
  });

  it("depois de queda grande que virou, continua valendo a faixa de 15%", () => {
    const fell = [10, ...Array<number>(100).fill(12.5), 12, 11.5, 11, 10.8];
    expect(entryCheck(fell, 11.1, 10, RANGE_DEFAULTS).big).toBe(true);
    expect(decide(11.1, fell).action).toBe("BUY");
  });
});
