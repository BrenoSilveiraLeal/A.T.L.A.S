# Coletor DASH via MT5

O `dash_collector.py` lê negócios do contrato WIN habilitado em `config/daytrade.json` no terminal MT5/Genial e os envia ao serviço local ATLAS. Ele só usa funções de leitura do pacote MetaTrader5 (`initialize`, `terminal_info`, `symbol_select` e `copy_ticks_range`); não importa nem chama `order_send`. O DASH permanece em modo paper, com envio de ordens reais bloqueado.

O identificador `PROFITDLL_DAYTRADE` é legado e continua fixo no contrato da API e nas constraints do banco, mesmo quando a origem física é MT5. `PROFITDLL_INGEST_SECRET` protege os endpoints `/api/daytrade/quote` e `/api/daytrade/history`; mantenha-o privado e distinto de `CRON_SECRET`. `DASH_BACKFILL_DAYS` define a janela máxima em dias de calendário (padrão 30). `tradeCount` é limitado a 2.000.000 pela API/banco; quantidades reais permanecem nas barras M1.

O coletor grava logs rotacionados em `%LOCALAPPDATA%\Atlas\dash-collector.log`. O startup, imports históricos, recusas HTTP e reconexões são registrados sem tokens. A cada cinco minutos o log registra aceites, recusas agrupadas pelo código da API, skips por motivo e estatísticas do desvio de relógio (amostras, média, mínimo e máximo), sem guardar ticks.

Foi observado um atraso do relógio local de cerca de 0,1–1,9 s frente aos timestamps do MT5. Para skew positivo de até 2.500 ms, o coletor envia `exchangeAt` ajustado ao instante local de recebimento, apenas se os dois instantes ainda pertencem ao mesmo minuto. Skew maior, mudança de minuto e negócios com mais de 1.500 ms de idade são pulados; nenhum timestamp futuro é enviado à API. A decisão fica isolada em `quote_clock_decision()` e coberta por testes unitários.

Ao iniciar/reiniciar durante a sessão, o cursor live começa no início do minuto atual menos dois minutos (ou na abertura da sessão, se mais recente), sem ler toda a sessão em uma única chamada. Isso limita a primeira passada aos candles que ainda podem ser aceitos no endpoint e mantém os dois candles fechados recentes junto do candle atual. Os dias anteriores vêm do backfill. O processo já em execução não foi reiniciado durante o pregão; o resumo de cinco minutos será ativado quando o código novo for carregado num reinício seguro fora da sessão.

Candles fechados ficam pendentes apenas até uma quote ser aceita; os vencidos pelo limite de ingestão são descartados. A quote usa o close do candle corrente e mantém preços alinhados ao tick configurado.

Execute com o ambiente MT5 instalado:

```powershell
.\.venv-mt5\Scripts\python.exe gateways/mt5/dash_collector.py
```

Testes sem terminal MT5 real:

```powershell
python -m unittest gateways.mt5.test_dash_collector
```

## Migrations

Em 01/12/2026, as sete migrations DASH pendentes foram aplicadas individualmente ao remoto e registradas como `20261201060419` a `20261201060523`; os arquivos locais correspondem a essas versões. `supabase/apply-dash-pending.sql` foi preservado em LF para auditoria e não deve ser executado novamente. O coletor não executa DDL nem escreve diretamente no banco; quotes/history são enviados somente pelos endpoints do app.

## Roteiro do backtest (não executar antes da confirmação do proprietário)

1. No DASH, preencher custos, slippage e limites com a nota da Genial; confirmar a configuração usando MFA. Não inferir valores ausentes. O bloqueio manual pode continuar ativo: o GET de backtest é somente pesquisa e não libera o paper.
2. Confirmar que `execution_config` está completo e confirmado, e que as migrations constam no histórico remoto. O endpoint recusa o cálculo com `COSTS_NOT_CONFIGURED`, `SESSION_NOT_CONFIGURED` ou `RISK_NOT_CONFIGURED` se faltar qualquer premissa.
3. Em `/daytrade`, abrir a aba de estratégia/backtest e acionar **Executar avaliação fora da amostra**. A interface chama `GET /api/daytrade/backtest` com a sessão autenticada do proprietário; o endpoint lê até 20.000 candles fechados, recusa dataset truncado e calcula os candidatos pelo `backtestWorker`/walk-forward.
4. Registrar por candidato e para a seleção walk-forward: operações, P&L líquido, custos, slippage, drawdown, número de folds, resultado fora da amostra por fold e status. Se vier `INSUFFICIENT_DATA`, `DATASET_TOO_LARGE` ou `BACKTEST_BLOCKED`, não interpretar como aprovação. O resultado é exploratório; aprovação da estratégia permanece decisão manual separada.

## Leitor local de cotações do ATLAS

`quotes_readonly.py` é separado da ponte de execução, bindado a `127.0.0.1:8786` (configurável por `ATLAS_QUOTES_PORT`). O endpoint único é `GET /quote?symbol=...`, exige `Authorization: Bearer <ATLAS_QUOTES_TOKEN>`, aceita símbolos ativos lidos da tabela `assets` para `ATLAS_OWNER_ID`, valida formato estrito e aplica limite de 120 pedidos por minuto. Respostas não são cacheadas e não há CORS. O serviço usa somente `symbol_select` e `symbol_info_tick` para ler o último negócio; converte o timestamp do terminal com `ATLAS_MT5_SERVER_UTC_OFFSET_MINUTES` (padrão `-180`) e rejeita cotação futura ou com mais de 24 horas. Configure `ATLAS_QUOTES_TOKEN` em `.env.local`; nunca o registre nem o passe como argumento de processo.

No ATLAS, `bridgeQuote()` continua consultando primeiro a ponte 8785 e chama este serviço apenas se a ponte falhar ou não cobrir o ticker. O fallback é desativado em Vercel e serve análises; o fluxo de ordens continua usando a ponte de execução e sua allowlist original. `scripts/start-atlas.ps1` inicia o leitor somente quando a porta/processo ainda não estão ativos.

Para prontidão, execute `npm run dash:ready`; o script é somente leitura e mostra idade de quote/barra, sessões históricas, estado e campos faltantes da configuração, observações/bloqueios e sinais do schema REST/OpenAPI. A REST não expõe corpos PL/pgSQL nem constraints, limitação indicada no relatório. `npm run dash:backtest:report` imprime o roteiro sem ler cookies ou contornar a sessão; gere o relatório autenticado na interface do DASH.

Dependências do proprietário: conferir corretagem, emolumentos e margem por contrato na nota da Genial; confirmar slippage como premissa, perda por operação/dia, exposição, orçamento paper exclusivo, última entrada e zeragem; decidir quando liberar `halted`; aprovar estratégia só depois do backtest; conferir as compras de EQTL3 e VIVT3 de 04 e 05/11/2026 na Genial. Eventual brapi paga e reinstalação da tarefa ATLAS-Vigia também exigem decisão/autorizações próprias.

Uma futura fase real de DASH é apenas plano: exige semanas de paper positivo após custos, validação walk-forward fora da amostra, inclusão futura e controlada de WINZ26 na ponte, stop confirmado no lado da corretora, reconciliação de posição/margem e autorização expressa da Genial. Este código não implementa roteamento real DASH nem promete lucro.
