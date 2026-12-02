// The backtest route is owner-session authenticated. This helper deliberately does not read
// browser cookies, service-role credentials, or call the route without the owner's session.
console.log(`Relatório de backtest DASH (WINZ26, somente pesquisa)

Este comando não inicia o backtest. Para gerar o relatório com sua sessão autenticada:
1. Confira no painel os custos, slippage, margem, limites, exposição, capital paper e horários com a nota da Genial.
2. Confirme a configuração no DASH e resolva qualquer bloqueio de prontidão exibido.
3. Abra o painel local, entre como proprietário com MFA/AAL2 e acesse DASH → Backtest walk-forward.
4. Selecione WINZ26 e acione “Executar backtest”. O endpoint só usa pregões completos e recusa configuração incompleta.
5. Registre operações, resultado líquido após custos/slippage, drawdown e resultado fora da amostra por fold.

Resultado passado é exploratório e não garante resultado futuro. Backtest sozinho não aprova estratégia para paper.
Este script não contorna autenticação nem consulta o endpoint; rode o relatório pelo painel após confirmar os dados.`);
