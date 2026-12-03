# Auditoria do escritório de ações — 02/12/2026

## Estado observado

Consulta somente leitura ao projeto ATLAS no Supabase, em 02/12/2026, aproximadamente 16h (Brasília):

| Indicador | Valor |
| --- | ---: |
| Aportes registrados | R$ 1.000,00 |
| Compras executadas | R$ 531,32 |
| Taxas registradas | R$ 3,15 |
| Caixa calculado pelo ATLAS | R$ 465,53 |
| Proventos com recebimento confirmado | R$ 0,00 |
| Vendas executadas | 0 |

Posições: 15 CYRE3 (custo R$ 273,78), 6 EQTL3 (R$ 215,26) e 1 PSSA3 (R$ 45,43). As marcas dos agentes na consulta eram R$ 21,37, R$ 38,00 e R$ 44,43 respectivamente, o que dá aproximadamente R$ 58,51 de variação não realizada antes da eventual corretagem de venda. As marcas não substituem uma cotação executável da Genial. O valor de R$ 87 observado antes pelo proprietário e o posterior de cerca de R$ 53 podem mudar sem qualquer venda.

Havia 16 agentes ativos com orçamento real, mas somente três compras reais preenchidas, a última em 06/11. Nos logs locais de 02/12, PETR4, CMIG4 e CPFE3 ficaram em espera por histórico de recuperação desfavorável; BBSE3, BBDC4 e ITUB4 ainda caíam; VALE3 tinha condição de preço, mas a análise ocorreu antes da janela de compra. Assim, parte do caixa parado decorre das regras atuais. A falta de novas compras por si só não prova falha nem oportunidade perdida.

## Como o sistema decide

- A estratégia atual compra ações até 15% acima da mínima de aproximadamente seis meses, após a queda virar para cima. Analistas, saúde financeira, notícias e limite de caixa podem vetar ou reduzir a compra. Compra no máximo uma parte por pregão e na última hora da janela segura.
- O Chefe divide o caixa entre oportunidades elegíveis. A ordem real segue um sinal recente do ambiente simulado, usa cotação da Genial, limite por ordem, taxa, controle de custódia e trava geral.
- A regra em uso segura para dividendos e só considera venda automática por risco grave, sujeita ao piso de preço que cobre custos e margem. Portanto, um ganho de cotação não é realizado automaticamente. O piso “nunca vender com prejuízo” também pode prender capital numa empresa deteriorada; não é uma garantia de proteção.
- Os arquivos `docs/BACKTEST_DIVIDENDOS.md` e outros backtests são testes históricos internos. Compararam regras, mas não demonstram que o preço de entrada ou saída futuro será o melhor, nem substituem validação prospectiva da carteira completa após taxas, caixa ocioso e impostos.

## Correções preparadas

1. A ponte real agora pode acumular uma ação já possuída quando recebe **novo** sinal de compra do piloto, dentro de 20 minutos e ainda não espelhado. Ordens simuladas canceladas ou expiradas não podem originar ordem real. Limites existentes de tamanho, caixa e custódia continuam aplicados.
2. A data prevista de pagamento de dividendo não aumenta mais o caixa. Somente valor e data confirmados no extrato entram no cálculo da aplicação, do painel e da função de limite no banco. Um provento ainda não confirmado aparece como direito ou previsão, não como saldo recebido.
3. O placar passa a incluir os proventos confirmados no retorno total e explica que a variação das ações na carteira ainda pode subir ou cair. A tela de dividendos já lista valor bruto por ação, data com, pagamento anunciado, quantidade com direito e líquido estimado; quando a empresa não anunciou, o valor e a data futuros são desconhecidos. Pagamentos de ações não ocorrem necessariamente apenas uma vez por ano.

## Próxima avaliação de estratégia

Antes de alterar o limiar de compra ou começar a vender por valorização, medir prospectivamente em modo simulado, com a **mesma carteira e os mesmos aportes**, ao menos: retorno total (valorização + proventos líquidos), drawdown, taxas, caixa médio ocioso e comparação com CDI. Comparar a regra atual com acumulação periódica e com venda por preço alto após custos. Não escolher parâmetros usando apenas o período em que foram otimizados. Uma revisão da regra de venda deve tratar explicitamente risco de deterioração da empresa, mesmo quando o preço está abaixo do custo.

## Implantação

O código e a migration foram preparados e testados localmente. A migration `20261202190558_confirmed_live_dividend_cash.sql` foi aplicada ao projeto hospedado e verificada por consulta somente leitura. As alterações de código dependem da próxima execução com os arquivos atualizados. Nenhuma ordem foi enviada à Genial nesta auditoria.

## Segunda verificação — 03/12/2026 (somente leitura)

Corrige a conclusão acima de que o caixa parado vinha das regras: há falhas de configuração.

1. **Ponte com a Genial:** o arquivo de papéis aprovados (modificado em 30/11) tem 5 códigos: `EQTL3F`, `CYRE3F`,
   `PSSA3F`, `VALE3`, `PETR4`. A cotação usa o código padrão e a compra de 1 a 99 ações usa o `F`; nenhuma das 16
   ações do time tem os dois. Em 02/12 às 17:23 uma compra de VALE3 foi recusada com `UNAPPROVED_INSTRUMENT`.
   As três posições reais também não têm o código padrão, então uma venda não passaria da cotação.
   Proposta com 31 códigos em `.supabase/mt5-instruments.proposto.json`, conferida no terminal e ensaiada na ponte
   com execução desligada (31/31 cotações). `VIVT3` padrão vem sem ISIN no terminal e fica de fora. **Não aplicada.**
2. **ATLAS desligado:** a tarefa `ATLAS-Vigia` está desativada e, em 03/12 às 14:27, não havia painel, agendador,
   executor nem ponte rodando.
3. **Simulação diferente do real:** simulação com `EQTL3` 12 e `VIVT3` 2; Genial com `EQTL3` 6 e nenhuma `VIVT3`.
   Caixa livre na simulação cerca de R$ 153; no real, R$ 465,53. `resync_book_to_real` corrige. **Não executada.**

### Aplicado em 03/12/2026, a pedido do proprietário

- Lista de 31 códigos aplicada (cópia anterior em `.supabase/mt5-instruments.backup-2026-12-03.json`).
- Simulação ressincronizada com o real: caixa R$ 465,53, EQTL3 6, CYRE3 15, PSSA3 1 (cópia anterior em
  `.supabase/paper-book-backup-2026-12-03.json`).
- ATLAS iniciado por `scripts/start-atlas.ps1`. A tarefa `ATLAS-Vigia` continua desativada: reativar exige
  administrador.
- Relógio do Windows 3,6 s atrasado e sem sincronização: cotações recentes eram recusadas como
  `STALE_MARKET_DATA`. O código tolera até 10 s; a sincronização do Windows segue pendente.
- Trava do DASH liberada (modo simulado) após corrigir o supervisor. A ronda do DASH roda na nuvem, com o
  deploy de produção antigo (`464f9a4`): a correção só vale lá depois de publicar.

Código: o executor real agora avisa uma vez por dia os códigos bloqueados na ponte e diferenças entre simulação e
real, e a recusa por papel não aprovado deixa de sugerir falta de saldo.
