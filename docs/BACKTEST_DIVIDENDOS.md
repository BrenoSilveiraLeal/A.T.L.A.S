# Viver de dividendos (Barsi) contra a regra em uso

> **Revalidação pendente:** os números desta página continuam anteriores à correção de 04/12/2026. Os quatro arquivos oficiais `COTAHIST_A2023.ZIP`, `COTAHIST_A2024.ZIP`, `COTAHIST_A2025.ZIP` e `COTAHIST_A2026.ZIP` precisam ser baixados manualmente na [página de Cotações Históricas da B3](https://www.b3.com.br/pt_br/market-data-e-indices/servicos-de-dados/market-data/historico/mercado-a-vista/cotacoes-historicas/) e colocados em `artifacts/cotahist/`. A B3 veda coleta automatizada em sua página. Depois, `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/retestar-dividendos.ps1` usa `scripts/cotahist_extract.py` para gerar `artifacts/cotahist/dividendos-2023-2026.csv` com as 58 ações listadas abaixo, define `ATLAS_BACKTEST_CSV` para a execução e roda `tests/research-dividends.test.ts`. Nenhum número novo foi publicado sem esses dados e os eventos de proventos correspondentes.

> **Atenção (04/12/2026):** os números abaixo foram medidos antes da correção da compra sem queda grande (`calmNearPct: 2`, versão 5.0.1). Rode `tests/research-dividends.test.ts` de novo para comparar.

Gerado em 2026-10-29 por `tests/research-dividends.test.ts` (execução manual). Histórico oficial da B3 de 58 ações (ABCB4, ABEV3, ASAI3, AXIA3, B3SA3, BBAS3, BBDC4, BBSE3, BPAC11, BRAP4, BRKM5, CMIG4, CMIN3, CPFE3, CPLE6, CSAN3, CSNA3, CXSE3, CYRE3, EGIE3, EMBJ3, ENEV3, EQTL3, GGBR4, GOAU4, HYPE3, ITSA4, ITUB4, JBSS3, KLBN11, KLBN4, LREN3, MGLU3, MULT3, PETR3, PETR4, PRIO3, PSSA3, RADL3, RAIL3, RDOR3, RENT3, SANB11, SAPR4, SBSP3, SLCE3, SMTO3, SUZB3, TAEE11, TAEE4, TIMS3, TOTS3, UGPA3, USIM5, VALE3, VBBR3, VIVT3, WEGE3).

**Plano:** R$ 100 por mês em cada ação, separadamente. Corretagem Genial R$ 0,99, taxas B3, spread e slippage, dividendos e JCP líquidos. Dividendos e JCP líquidos ficam no caixa e são reinvestidos nas compras seguintes. "Nunca vende" = segura tudo até o fim e é avaliado pelo valor de mercado. Dinheiro parado não rende.

## 2023-01 a 2026-10

| Regra | Valor final | Ganho sobre o depositado | Ações com lucro | Pior queda de uma posição (mediana) | Operações |
| --- | --- | --- | --- | --- | --- |
| EM USO: compra na baixa, vende perto da máxima de 6 meses | R$ 310198.77 | +20.7% | 52/58 | -17.9% | 690 |
| Barsi: compra na baixa depois da virada e nunca vende (dividendos no caixa) | R$ 294095.69 | +14.4% | 50/58 | -13.5% | 338 |
| Barsi sem esperar a baixa: compra todo mês e nunca vende | R$ 351445.67 | +36.7% | 50/58 | -20.4% | 2762 |
| Barsi: até 15% acima da mínima, esperando a virada, compra mais só 3% abaixo do preço médio, nunca vende | R$ 286500.83 | +11.4% | 49/58 | -13.4% | 310 |
| Barsi: até 15% acima da mínima, esperando a virada, compra mais sempre que estiver na faixa, nunca vende | R$ 325854.46 | +26.7% | 45/58 | -20.4% | 1026 |
| Barsi: compra até 15% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 325897.18 | +26.8% | 45/58 | -19.8% | 1065 |
| Barsi: compra até 25% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 321257.92 | +25.0% | 43/58 | -21.6% | 1217 |
| Barsi: compra até 40% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 324695.75 | +26.3% | 43/58 | -21.5% | 1391 |

Depositado: R$ 257100.00

## 2023–2024

| Regra | Valor final | Ganho sobre o depositado | Ações com lucro | Pior queda de uma posição (mediana) | Operações |
| --- | --- | --- | --- | --- | --- |
| EM USO: compra na baixa, vende perto da máxima de 6 meses | R$ 134245.27 | -0.1% | 32/58 | -12.6% | 426 |
| Barsi: compra na baixa depois da virada e nunca vende (dividendos no caixa) | R$ 128827.11 | -4.1% | 31/58 | -11.3% | 265 |
| Barsi sem esperar a baixa: compra todo mês e nunca vende | R$ 127851.77 | -4.9% | 19/58 | -16.9% | 1399 |
| Barsi: até 15% acima da mínima, esperando a virada, compra mais só 3% abaixo do preço médio, nunca vende | R$ 132418.44 | -1.5% | 37/58 | -11.0% | 293 |
| Barsi: até 15% acima da mínima, esperando a virada, compra mais sempre que estiver na faixa, nunca vende | R$ 130257.56 | -3.1% | 23/58 | -15.0% | 749 |
| Barsi: compra até 15% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 130475.18 | -2.9% | 22/58 | -14.3% | 772 |
| Barsi: compra até 25% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 131139.13 | -2.4% | 21/58 | -14.4% | 877 |
| Barsi: compra até 40% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 131724.15 | -2.0% | 22/58 | -14.4% | 959 |

Depositado: R$ 134400.00

## 2025–2026

| Regra | Valor final | Ganho sobre o depositado | Ações com lucro | Pior queda de uma posição (mediana) | Operações |
| --- | --- | --- | --- | --- | --- |
| EM USO: compra na baixa, vende perto da máxima de 6 meses | R$ 141311.39 | +15.2% | 49/58 | -12.4% | 289 |
| Barsi: compra na baixa depois da virada e nunca vende (dividendos no caixa) | R$ 143037.91 | +16.6% | 51/58 | -10.5% | 195 |
| Barsi sem esperar a baixa: compra todo mês e nunca vende | R$ 154048.63 | +25.5% | 50/58 | -13.6% | 1274 |
| Barsi: até 15% acima da mínima, esperando a virada, compra mais só 3% abaixo do preço médio, nunca vende | R$ 138269.54 | +12.7% | 51/58 | -10.6% | 274 |
| Barsi: até 15% acima da mínima, esperando a virada, compra mais sempre que estiver na faixa, nunca vende | R$ 149380.53 | +21.7% | 49/58 | -13.3% | 644 |
| Barsi: compra até 15% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 149043.33 | +21.5% | 49/58 | -13.3% | 682 |
| Barsi: compra até 25% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 151813.73 | +23.7% | 49/58 | -13.6% | 868 |
| Barsi: compra até 40% acima da mínima de 6 meses (sem esperar virar) e nunca vende | R$ 152098.67 | +24.0% | 50/58 | -13.4% | 1018 |

Depositado: R$ 122700.00

## Ação por ação com a regra em uso (2023-01 a 2026-10)

| Ação | Ganho sobre o depositado | Operações |
| --- | --- | --- |
| B3SA3 | +97.2% | 12 |
| LREN3 | +68.7% | 14 |
| MULT3 | +57.6% | 14 |
| CYRE3 | +54.6% | 8 |
| ABEV3 | +49.9% | 16 |
| ITSA4 | +47.9% | 8 |
| ITUB4 | +46.9% | 10 |
| CMIN3 | +42.3% | 12 |
| EQTL3 | +41.4% | 12 |
| SLCE3 | +39.5% | 20 |
| RDOR3 | +39.3% | 12 |
| SANB11 | +37.7% | 20 |
| BPAC11 | +35.5% | 10 |
| ABCB4 | +35.3% | 15 |
| TAEE11 | +32.2% | 17 |
| TOTS3 | +30.9% | 18 |
| BBDC4 | +29.8% | 14 |
| JBSS3 | +29.7% | 7 |
| TAEE4 | +26.1% | 15 |
| PETR3 | +25.6% | 17 |
| CPFE3 | +24.2% | 10 |
| SBSP3 | +24.2% | 8 |
| PSSA3 | +22.1% | 5 |
| BBSE3 | +22.1% | 15 |
| VBBR3 | +19.9% | 13 |
| SAPR4 | +19.6% | 8 |
| CMIG4 | +19.3% | 10 |
| EMBJ3 | +19.1% | 5 |
| CPLE6 | +18.7% | 7 |
| ASAI3 | +17.8% | 11 |
| BBAS3 | +17.6% | 13 |
| KLBN4 | +16.7% | 16 |
| PETR4 | +16.1% | 14 |
| SUZB3 | +15.6% | 15 |
| ENEV3 | +14.7% | 8 |
| VIVT3 | +14.3% | 10 |
| EGIE3 | +13.6% | 12 |
| RAIL3 | +12.7% | 15 |
| AXIA3 | +11.7% | 1 |
| CXSE3 | +11.6% | 3 |
| PRIO3 | +10.4% | 11 |
| GOAU4 | +9.4% | 14 |
| VALE3 | +9.1% | 12 |
| UGPA3 | +8.3% | 9 |
| RADL3 | +8.1% | 11 |
| GGBR4 | +8.1% | 16 |
| USIM5 | +7.3% | 16 |
| WEGE3 | +5.8% | 12 |
| RENT3 | +5.1% | 9 |
| TIMS3 | +4.8% | 11 |
| BRAP4 | +3.4% | 20 |
| KLBN11 | +1.9% | 17 |
| HYPE3 | -1.5% | 11 |
| SMTO3 | -7.0% | 12 |
| MGLU3 | -8.6% | 6 |
| CSNA3 | -19.2% | 13 |
| CSAN3 | -35.6% | 14 |
| BRKM5 | -39.1% | 6 |

