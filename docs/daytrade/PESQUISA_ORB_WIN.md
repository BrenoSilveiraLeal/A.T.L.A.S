# Pesquisa: o rompimento da faixa inicial (ORB) do WIN se paga? (01/12/2026)

Teste independente, fora do app, com candles M1 do MT5/Genial (115 pregões, 18/06 a 01/12/2026, um contrato por pregão).
Scripts: `scripts/research/export_win_m1.py` (leitura do MT5) e `scripts/research/win_orb_check.py` (backtest).

Regras fixadas antes de olhar o resultado: faixa 09:00-09:14; entrada no rompimento ±1 tick até 12:00; stop no lado oposto
(máx. 250 pontos); alvo 1,5R; zera às 17:30; máx. 2 operações/dia; stop vale quando stop e alvo caem na mesma barra
(inclusive na barra da entrada); 1 tick de slippage por lado; 1 contrato (R$ 0,20 por ponto).

| Custo ida+volta (grade de sensibilidade) | Operações | Acerto | Fator de lucro | Expectância/op | Total | 1ª / 2ª metade (PF) |
|---|---|---|---|---|---|---|
| R$ 0 (só slippage) | 224 | 40,2% | 0,95 | -R$ 1,42 | -R$ 318 | 0,94 / 0,97 |
| R$ 2 | 224 | 39,3% | 0,89 | -R$ 3,42 | -R$ 766 | 0,88 / 0,91 |
| R$ 4 | 224 | 39,3% | 0,84 | -R$ 5,42 | -R$ 1.214 | 0,82 / 0,85 |

Leitura: sem corretagem alguma, só com 1 tick de slippage, o ORB já perde nas duas metades. Reprova o critério de
aprovação (PF > 1,3 e expectância > 0 após custos). Coerente com o registro público de
[aoccastro/trader](https://github.com/aoccastro/trader), onde cinco hipóteses intradiárias no WIN foram reprovadas.

Limites (não superestimar): uma única regra, uma amostra de 115 pregões, sem holdout separado, custos reais da Genial
ainda não confirmados, candles M1 (não ticks) e a versão do DASH tem filtros de VWAP/EMA que este teste não inclui.
Uma primeira versão do script ignorava o stop na barra da entrada e mostrava PF 1,23; foi corrigida (otimismo).
Não aprove `opening-range-vwap-v1` sem o walk-forward do próprio DASH com custos confirmados.

## Segunda rodada: laboratório com três hipóteses e correção de múltiplos testes (01/12/2026)

`scripts/research/win_lab.py`, mesmos 115 pregões, mesmas premissas conservadoras, uma parametrização por hipótese (nada otimizado),
teste de permutação por inversão de sinais e correção de Bonferroni pelos 9 testes (3 hipóteses x 3 custos).

| Hipótese | Custo | Operações | PF | Expectância | PF 1ª / 2ª metade | p ajustado |
|---|---|---|---|---|---|---|
| A ORB | R$ 0 | 224 | 0,95 | -R$ 1,42 | 0,94 / 0,97 | 1,00 |
| B Reversão no VWAP (2σ, alvo = VWAP) | R$ 0 / R$ 2 / R$ 4 | 291 | 1,09 / 1,03 / 0,98 | +3,27 / +1,27 / -0,73 | 0,98 / 1,18 (R$ 0) | 1,00 |
| C Continuação às 10:30 (stop 250 pts) | R$ 0 / R$ 2 | 34 | 1,54 / 1,48 | +R$ 24 / +R$ 22 | 1,54 / 1,48 | 1,00 |

Leitura: nenhuma hipótese passa. A é negativa. B é marginal e desaparece com custo de R$ 4 por contrato; na 1ª metade já era
abaixo de 1. C parece boa, mas são 34 operações: 30 perdem R$ 51 (o stop) e 4 dias de tendência forte ganham R$ 509 a R$ 667.
É um resultado dominado por poucos dias, sem significância (p = 0,28 antes da correção).

Isso não prova que não exista vantagem, só que **não há evidência** nestes dados. Ver os limites da primeira rodada.

## Terceira rodada: momentum intradiário "Noise Area" (03/12/2026)

`scripts/research/win_noise_area.py`, mesmo CSV (115 pregões; 100 avaliados após 14 de histórico inicial, um pregão de
abertura tardia excluído). Regras copiadas da
[especificação publicada](https://github.com/giovannibrusco/zarattini-2024-momentum-spy/blob/main/docs/SPEC.md) de
Zarattini, Aziz e Barbon, com 1 contrato fixo e zeragem às 17:30. Bonferroni por 15 testes.

| Saída | Custo | Operações | PF | Expectância | Total | PF 1ª / 2ª metade | Queda máxima | Pior excursão numa operação |
|---|---|---|---|---|---|---|---|---|
| Banda/VWAP | R$ 0 | 114 | 0,86 | -R$ 11,61 | -R$ 1.324 | 0,89 / 0,84 | R$ 4.659 | R$ 605 |
| Banda/VWAP | R$ 4 | 114 | 0,82 | -R$ 15,61 | -R$ 1.780 | 0,84 / 0,81 | R$ 4.967 | R$ 605 |
| Banda oposta | R$ 0 | 66 | 0,80 | -R$ 30,45 | -R$ 2.010 | 0,79 / 0,81 | R$ 4.586 | R$ 1.860 |
| Banda oposta | R$ 4 | 66 | 0,78 | -R$ 34,45 | -R$ 2.274 | 0,77 / 0,79 | R$ 4.750 | R$ 1.860 |

Leitura: **reprovada** nas duas saídas, nas duas metades, mesmo sem corretagem. Uma primeira execução exigia a primeira
barra exatamente às 09:00 e avaliou só 57 pregões; o filtro foi corrigido (aceita até 09:05) e a tabela é a versão
corrigida. Fora do WIN, réplicas independentes no SPY também mostram enfraquecimento recente:
[Sharpe 0,39 em 2024-2026](https://github.com/PazSheimy/spy-intraday-momentum-oos) contra 1,33 no artigo.
Não promover ao DASH.

## Quarta rodada: histórico longo (03/12/2026)

`scripts/research/win_long.py`: WIN$N (contínuo sem ajuste), candles M5, 878 pregões de 23/05/2023 a 02/12/2026.
Regras inalteradas; os 763 pregões anteriores a 18/06/2026 nunca tinham sido usados. Bonferroni por 15 testes.
Em M5 o critério de stop na mesma barra é mais pessimista para A e B (o ORB muda muito de M1 para M5 na mesma janela).

Período nunca usado, custo de R$ 2 por operação:

| Hipótese | Operações | PF | Total | Queda máxima | 2023 / 2024 / 2025 / 2026 (até 17/06) | p ajustado |
|---|---|---|---|---|---|---|
| A ORB | 1498 | 1,01 | R$ 235 | R$ 4.236 | 750 / 812 / 136 / -1.463 | 1,00 |
| B Reversão VWAP | 1770 | 0,94 | -R$ 2.884 | R$ 6.655 | 603 / -1.467 / -2.269 / 248 | 1,00 |
| C Continuação 10:30 | 319 | 1,31 | R$ 3.832 | R$ 1.335 | 1.173 / 628 / 1.561 / 470 | 0,80 |
| D Noise Area (banda/VWAP) | 934 | 1,07 | R$ 2.696 | R$ 3.548 | 396 / -1.873 / 2.655 / 1.518 | 1,00 |

**C é a única candidata a acompanhar, e não está aprovada.** Positiva nos quatro anos com custo de R$ 0, 2 e 4
(PF 1,38 / 1,31 / 1,25), comprada e vendida. Fragilidades (diagnóstico, custo R$ 2): p bruto 0,053 e IC95% por operação
de -R$ 1,7 a R$ 26,6; 73% das operações estopadas; 13 perdas seguidas no pior trecho; sem os 10 melhores dias o total
vira -R$ 955; PF 1,22 / 1,17 / 1,08 com 2 / 3 / 5 ticks de slippage; decisão às 10:15 ou 11:30 zera o resultado
(10:10: PF 1,15; 11:00: 1,25), enquanto o stop de 150 a 500 pontos pouco altera (PF 1,29 a 1,43). Não trocar parâmetro
com base nessa grade. Próximo passo defensável: observar C congelada, em shadow, em pregões futuros, com custos reais.

Bots abertos consultados (README, sem executar): [lara-ml-trading](https://github.com/AlexPMendonca/lara-ml-trading)
(WIN, o próprio autor diz que o modelo não generaliza; sem licença), [orb-mt5](https://github.com/anas1412/orb-mt5)
(MIT, ouro e Nasdaq), [bot-mini-indice](https://github.com/viniciusbarbosapaiva/bot-mini-indice) (MIT, 2021; o README
mede acerto de tendência em cinco meses, sem custos descritos).
