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
