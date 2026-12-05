import { describe, expect, it } from "vitest";
import { shadow1030, shadowNetScenarios, type ShadowBar } from "@/core/daytrade/shadow-1030";
import sample from "./fixtures/win-shadow-sample.json";

function day(signalClose: number, step: 1 | 5 = 1): ShadowBar[] {
  const bars: ShadowBar[] = [];
  for (let minute = 540; minute <= 1055 - step; minute += step)
    bars.push({ minute, open: 100000, high: 100100, low: 99900, close: 100000 });
  const signal = bars.find((bar) => bar.minute === 630 - step)!;
  signal.close = signalClose;
  signal.high = Math.max(signal.high, signalClose);
  signal.low = Math.min(signal.low, signalClose);
  return bars;
}

describe("continuação das 10:30, apenas pesquisa e simulação", () => {
  it("não opera quando o fechamento fica dentro da faixa inclusiva", () => {
    expect(shadow1030(day(100100), 1)).toBeNull();
  });
  it("compra na abertura 10:30 e sai no fechamento 17:34", () => {
    const trade = shadow1030(day(100200), 1)!;
    expect(trade).toMatchObject({ side: 1, entryMinute: 630, exitMinute: 1054, entry: 100005, reason: "TIME" });
  });
  it("vende na abertura seguinte e usa stop fixo de 250 pontos", () => {
    const bars = day(99800);
    bars.find((bar) => bar.minute === 631)!.high = 100300;
    expect(shadow1030(bars, 1)).toMatchObject({ side: -1, entryMinute: 630, exitMinute: 631, reason: "STOP" });
  });
  it("aplica stop na própria barra da entrada", () => {
    const bars = day(100200);
    bars.find((bar) => bar.minute === 630)!.low = 99700;
    expect(shadow1030(bars, 1)).toMatchObject({ reason: "STOP", exitMinute: 630 });
  });
  it("não inventa resultado quando falta uma barra", () => {
    expect(shadow1030(day(100200).filter((bar) => bar.minute !== 605), 1)).toBeNull();
    expect(shadow1030(day(100200).filter((bar) => bar.minute !== 1054), 1)).toBeNull();
  });
  it("repete a leitura sem criar outra operação", () => {
    const bars = day(100200);
    expect(shadow1030(bars, 1)).toEqual(shadow1030(bars, 1));
  });

  it("aceita abertura tardia até 09:05, mas não depois nem com lacuna", () => {
    const from = (first: number) => day(100200).filter((bar) => bar.minute >= first);
    expect(shadow1030(from(543), 1)).not.toBeNull();
    expect(shadow1030(from(545), 1)).not.toBeNull();
    expect(shadow1030(from(546), 1)).toBeNull();
    expect(shadow1030(from(543).filter((bar) => bar.minute !== 560), 1)).toBeNull();
  });
  it("M5 usa 10:25 e 17:30, com os mesmos instantes de fechamento", () => {
    expect(shadow1030(day(100200, 5), 5)).toMatchObject({ entryMinute: 630, exitMinute: 1050, reason: "TIME" });
  });
  it("mostra custos hipotéticos R$ 2 e R$ 4 sem marcá-los verificados", () => {
    expect(shadowNetScenarios(10)).toEqual([
      { roundTripCost: 2, verified: false, net: 8 },
      { roundTripCost: 4, verified: false, net: 6 },
    ]);
  });
  it("reproduz o gross de win_shadow.py nos mesmos três pregões M5 exportados do MT5", () => {
    for (const day of sample) {
      const bars = day.bars.map(([minute, open, high, low, close]) => ({ minute, open, high, low, close }));
      expect(shadow1030(bars, 5)?.gross, day.day).toBeCloseTo(day.gross);
    }
  });
});
