import { describe, expect, it } from "vitest";
import { graveCompanyDanger, isRiskExit, RISK_EXIT_TAG, riskExitMode } from "@/core/risk-exit";

describe("saída por risco grave", () => {
  it("is off unless the owner sets paper or live", () => {
    expect(riskExitMode(undefined)).toBe("off");
    expect(riskExitMode("")).toBe("off");
    expect(riskExitMode("true")).toBe("off");
    expect(riskExitMode(" Paper ")).toBe("paper");
    expect(riskExitMode("live")).toBe("live");
  });

  it("recognises only the tagged reason", () => {
    expect(isRiskExit(`PETR4: venda automática (contexto: x; ${RISK_EXIT_TAG}).`)).toBe(true);
    expect(isRiskExit("PETR4: venda automática (perto da máxima).")).toBe(false);
    expect(isRiskExit(null)).toBe(false);
  });

  it("forces a sale only for court protection, bankruptcy or negative equity", () => {
    expect(graveCompanyDanger({ level: "PERIGO", reasons: ["Está em recuperação judicial ou falência (nome oficial na CVM: X S.A. - EM RECUPERAÇÃO JUDICIAL)."] })).toContain("recuperação judicial");
    expect(graveCompanyDanger({ level: "PERIGO", reasons: ["Patrimônio negativo em 2025 (R$ -1 bi): deve mais do que tem."] })).toContain("Patrimônio negativo");
    expect(graveCompanyDanger({ level: "PERIGO", reasons: ["Dívida líquida de 4.5× o patrimônio: endividamento muito alto."] })).toBeNull();
    expect(graveCompanyDanger({ level: "PERIGO", reasons: ["Prejuízo em 2024 e 2025, dois anos seguidos."] })).toBeNull();
    expect(graveCompanyDanger({ level: "ATENCAO", reasons: ["Patrimônio negativo"] })).toBeNull();
    expect(graveCompanyDanger(null)).toBeNull();
  });
});
