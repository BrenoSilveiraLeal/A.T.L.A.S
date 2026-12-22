/**
 * Saída por risco grave (revisão de 11/12/2026). Hoje toda venda respeita o piso "nunca vender com
 * prejuízo" (core/live minimumSellPrice), inclusive quando a empresa entra em recuperação judicial:
 * o caixa fica preso numa empresa que piorou. Este interruptor deixa só a venda por risco grave
 * passar abaixo do piso. Vendas comuns (perto da máxima, stop móvel) continuam com o piso.
 *
 * ATLAS_RISK_EXIT:
 * - "off" (padrão): nada muda;
 * - "paper": a simulação vende por risco grave mesmo abaixo do custo; o dinheiro real continua com o piso;
 * - "live": a simulação e o dinheiro real vendem por risco grave mesmo abaixo do custo.
 * Recomendação: deixar em "paper" por algumas semanas e só depois decidir por "live".
 */
export type RiskExitMode = "off" | "paper" | "live";

export function riskExitMode(value: string | undefined): RiskExitMode {
  const mode = (value ?? "").trim().toLowerCase();
  return mode === "paper" || mode === "live" ? mode : "off";
}

/** Marca o motivo da venda: o executor real reconhece a saída por risco grave por este texto. */
export const RISK_EXIT_TAG = "saída por risco grave";

export const isRiskExit = (reason: string | null | undefined) => typeof reason === "string" && reason.includes(RISK_EXIT_TAG);

/**
 * Só os sinais mais fortes de que a empresa está quebrando contam como risco grave para vender:
 * recuperação judicial, falência, liquidação ou patrimônio negativo (core/company-health).
 * Prejuízo de dois anos ou dívida alta bloqueiam compras, mas não forçam venda.
 */
export function graveCompanyDanger(health: { level: string; reasons: readonly string[] } | null | undefined): string | null {
  if (!health || health.level !== "PERIGO") return null;
  return health.reasons.find((r) => /recupera[çc][ãa]o (judicial|extrajudicial)|fal[êe]ncia|liquida[çc][ãa]o|patrim[ôo]nio negativo/i.test(r)) ?? null;
}
