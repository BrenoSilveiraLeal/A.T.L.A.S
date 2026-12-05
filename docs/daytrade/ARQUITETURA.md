# DASH — arquitetura do escritório Day Trade

## Parada e retomada dos serviços neste Windows

O monitor local pode reabrir o MetaTrader e religar o executor do ATLAS, que tem caminho de dinheiro real. Para parar **todos os serviços locais**, execute `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/stop-atlas.ps1` na raiz do projeto. Isso cria `%LOCALAPPDATA%\Atlas\atlas-stopped.flag`, encerra monitor, painel, executor, ponte, leitor de cotações, coletor e MetaTrader, e impede que o monitor ou `start-atlas.ps1` os reabram após um reinício. Confira os processos depois; uma ordem já enviada à corretora não é cancelada por esse comando.

Para retomar deliberadamente, execute `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/resume-atlas.ps1`. Esse script remove o sinalizador, abre o MetaTrader e inicia o monitor; o monitor chama `start-atlas.ps1` para subir os serviços. Não remova o sinalizador à mão. A parada do DASH no painel é um controle separado e continua exigindo liberação manual do proprietário.

`install-atlas-task.ps1` desativa primeiro a tarefa antiga `ATLAS-Vigia`; se faltar permissão administrativa para isso, aborta sem instalar entradas novas no registro `HKCU\...\Run`. Execute elevado para desativá-la ou peça ao administrador. Depois, a inicialização por `HKCU\...\Run` ocorre após login no Windows, não antes do login.

## Ajustes de 04/12/2026

- A continuidade do setor de preço é exigida no pregão do último candle avaliado. Lacunas de pregões anteriores na janela de 600 barras não contaminam o atual; instrumento misturado, timestamps repetidos e lacunas no pregão atual ainda bloqueiam. A análise ORB já calcula VWAP e EMAs somente na sessão atual. Backtest e RPC paper mantêm suas próprias regras de lacuna.
- Manchetes negativas geram impacto MEDIUM somente quando o título menciona tema de mercado ligado ao WIN. Impacto HIGH, calendário BCB e cobertura completa continuam exigidos. Cada fonte DASH agora tem orçamento diário independente; uma tentativa em espera não consome a cota diária. Em 03/12, o contador compartilhado dos cinco calendários BCB registrou 2.909 tentativas para limite de 600 e 130 das 203 observações foram bloqueadas por cobertura. O TTL dos calendários é dez minutos, o das notícias é dois minutos, e o frescor máximo continua em 15 minutos. O ciclo na nuvem atualiza as fontes; a rota quote só lê o cache. A correção local depende de deploy para valer na nuvem.
- Comparação com títulos preservados nas observações de 03/12: "Bitcoin em queda livre: o que fazer após alerta sobre IA e criptografia?" era MEDIUM e passa a LOW; "Por que o Ibovespa cai mais de 1%, após dados mais fracos de produção?" permanece MEDIUM. O cache de manchetes guarda apenas o lote mais recente, portanto a comparação histórica completa não é reconstruível desse cache.
- Rolagem planejada para **14/12/2026 após o fechamento**, condicionada à parada do coletor e à disponibilidade do novo contrato no MT5. Segundo a regra oficial da B3, o próximo símbolo é WING27, com vencimento em **17/02/2027**. Desde 04/12/2026 a troca está programada em `config/daytrade.json` (`rollover`): o app e o coletor passam sozinhos para o WING27 em 15/12/2026; até lá vale o WINZ26. O coletor encerra na virada e o vigia o reinicia. O histórico continua identificado por contrato; o backtest do novo contrato não herda automaticamente os pregões do anterior, e o estado paper é separado por instrumento. Conferir pendências paper antes de trocar, sem transportar posição entre contratos.

**DASH** significa **Day-trading Analysis & Strategy Hub**. É o módulo de pesquisa e simulação de day trade no produto ATLAS. Este documento descreve o código atual e suas dependências externas; não declara operação pronta nem rentabilidade.

## Pesquisa separada: continuação das 10:30

`shadow-1030-v1` é somente simulação, sem aprovação estatística e sem envio de ordens. O registro paper e a RPC ficam separados de `opening-range-vwap-v1`; os limites e custos confirmados dessa estratégia anterior não foram alterados. A nova hipótese usa 1 contrato, no máximo 1 operação por dia e teto diário de perda de R$ 60. Com stop de 250 pontos, valor de R$ 0,20 por ponto, 1 tick de 5 pontos de slippage por lado e até R$ 4 de custo hipotético total, a perda planejada é R$ 56. Um salto de preço pode superar esse teto; nesse caso não há segunda operação no dia.

O horário do candle ProfitDLL/MT5 é o da **abertura**. A faixa usa candles M1 marcados 09:00–09:59. O sinal usa o fechamento do candle 10:29, que ocorre às 10:30; a entrada usa a abertura do candle 10:30. O `win_shadow.py` trabalha com M5: seu candle 10:25 também fecha às 10:30. A definição M1 antiga de `win_lab.strat_c` usa o candle marcado 10:30, que fecha por volta de 10:31, e **não** é a regra adotada no DASH.

Os textos antigos dizem “saída às 17:30”, mas o `win_shadow.py` usa o fechamento do candle M5 marcado 17:30, portanto às **17:35**. O DASH usa o fechamento do candle M1 17:34 para representar esse mesmo instante. A sessão regular do WIN permanece aberta até 18:00 ou 18:25 conforme o calendário do projeto, portanto permite 17:35. Barra ausente invalida a amostra; o simulador não inventa um preço de saída. Os dois cenários exibidos, R$ 2 e R$ 4 por operação completa, são **hipóteses não verificadas** até receber uma nota da Genial.

O teste de equivalência usa os mesmos candles M5 de 25/11, 26/11 e 01/12/2026 exportados do MT5 e reproduz o resultado bruto de `win_shadow.py` nesses dias. O arquivo MT5 codifica a hora do pregão em timestamps UTC, enquanto o DASH interpreta timestamps em `America/Sao_Paulo`; os testes comparam a hora de pregão, não afirmam equivalência dos timestamps brutos.

## Estado implementado

- A rota `/daytrade` usa a autenticação do proprietário do ATLAS. As leituras privadas exigem AAL2; gravações do proprietário verificam origem e sessão. A ingestão do coletor usa um segredo próprio, separado de `CRON_SECRET`, e identifica o proprietário no servidor.
- O DASH aceita dados do MT5/Genial pelo `gateways/mt5/dash_collector.py`, em processo separado e somente leitura: usa apenas chamadas de ticks/terminal/símbolo do módulo MetaTrader5, agrega M1 e publica no BFF local. A ponte MT5 real do ATLAS e o DASH são consumidores distintos; o coletor DASH não chama `order_send` nem acessa as tabelas reais.
- `gateways/profitdll/gateway.py` é a alternativa de feed ProfitDLL, também somente leitura. `PROFITDLL_DAYTRADE` permanece no payload e no banco como identificador legado fixo, inclusive quando a origem física é MT5/Genial.
- A API confere símbolo ativo e verificado, expiração, origem, atraso, sequência, tick, OHLCV, turnover e alinhamento/ordem dos candles antes de persistir. Dados e eventos DASH usam tabelas `dt_*` próprias, com `owner_id`; o caminho do navegador não recebe a service role.
- As tabelas DASH lidas pela interface têm `SELECT` explicitamente concedido a `authenticated` e RLS com política do proprietário/AAL2; isso não depende da exposição automática da Data API. `dt_market_history_sessions` é marcador interno: RLS ativo, sem leitura autenticada e acesso apenas pelo service role em rotas server-side.
- As RPCs externas de persistência paper/cotação são os únicos pontos de entrada do service role. Wrappers usam `SECURITY DEFINER` com `search_path` vazio e nomes qualificados; execução direta dos helpers internos é revogada para `PUBLIC`, `anon`, `authenticated` e `service_role`, impedindo saltar os gates de validação.
- `feedWorker` e `priceWorker` verificam proveniência, frescor, integridade e continuidade. `strategyWorker` produz observações explicáveis de rompimento da faixa inicial com VWAP e EMA; não produz ordens. O dashboard lê candles e observações persistidos.
- `backtestWorker` avalia três candidatos congelados por walk-forward, usando pregões completos de calendários oficiais, custos, slippage, perda máxima por operação/dia e o limite de operações diárias. Ele simula reentradas até os limites configurados; resultados são exploratórios e nenhum resultado aprova automaticamente uma estratégia.
- O motor paper usa RPC Postgres transacional e idempotente em `dt_paper_state`/`dt_paper_fills`: sinal após candle fechado, fill simulado na barra seguinte, custos, slippage, stop/gap, limite diário e zeragem. A RPC confere sessão persistida e kill switch dentro da transação; a trava de configuração sincroniza a parada do proprietário com cada nova entrada. Fills e posições paper são separados dos livros/posições do ATLAS e da corretora.
- Trabalhadores de notícias/calendário, risco, chefia, supervisão, execução paper, estados de ordens e snapshots de posição têm contratos explícitos em `src/core/daytrade/agents.ts`. A ausência de cobertura de notícias ou de estado de risco reconciliado bloqueia o ciclo genérico. O pipeline não envia ordens.
- O código do scheduler central chama `/api/daytrade/cycle` na nuvem a cada minuto, autenticado com `CRON_SECRET` e timeout limitado; a falha desse ciclo é registrada sem parar o scheduler do ATLAS. Essa chamada passa a valer em produção após publicar esta versão. A ingestão ProfitDLL continua independente e somente leitura.
- O layout e favicon de `/daytrade` são específicos do DASH; o shell e favicon geral ATLAS permanecem separados.

## Coleta MT5 e migrations

- `PROFITDLL_INGEST_SECRET` autentica o POST interno de quote/history para qualquer coletor; é separado de `CRON_SECRET`. `DASH_BACKFILL_DAYS` define o limite local do backfill do MT5 (padrão 30 dias de calendário). O coletor limita `tradeCount` a 2.000.000, conforme a validação da API e a coluna do banco; o total é metadado, não substitui as quantidades dos candles.
- O coletor escreve logs com rotação em `%LOCALAPPDATA%\Atlas\dash-collector.log`, incluindo inicialização, backfill, recusas HTTP e recuperação de conexão, sem gravar credenciais.
- Em 01/12/2026, as sete migrations DASH antes pendentes foram aplicadas individualmente ao remoto. O Supabase registrou-as com versões `20261201060419` a `20261201060523`; os arquivos locais foram renomeados para corresponder ao histórico e evitar reaplicação por `supabase db push`. `supabase/apply-dash-pending.sql` foi preservado em LF como registro do SQL aplicado; não o execute novamente. Nenhuma migration é aplicada pelo coletor.

## Fluxos

```mermaid
flowchart LR
  gw["ProfitDLL local · Market Data"] -->|HTTPS + segredo dedicado| api["POST /api/daytrade/quote"]
  api --> checks["validação · persistência · setores preço/estratégia"]
  checks --> db[("Supabase · tabelas dt_*")]
  checks --> paper["RPC paper · fills simulados"]
  db --> ui["/daytrade · dashboard e gráficos"]
  api -. "sem OMS" .-> disabled["ordens reais desativadas"]
```

## Configuração e bloqueios atuais

O modo aceito pelo schema é `SIMULATED`. `config/daytrade.json` mantém os defaults públicos; margem, horários de entrada/zeragem, limites e custos específicos da conta são salvos pelo proprietário em `dt_settings.execution_config` (inclui ticks de slippage escolhidos como premissa do modelo), com fonte declarada, confirmação AAL2 e registro append-only em `dt_journal`. Um rascunho não libera o paper; a confirmação habilita apenas os cálculos paper/backtest e nunca o modo real. A estratégia continua não aprovada. Não usar estimativas para remover as travas.

O contrato configurado é WINZ26, com vencimento em 16/12/2026; deve ser atualizado antes do vencimento. O gateway requer pacote/licença/ativação oficial ProfitDLL para Windows x64 e credenciais digitadas no terminal. O arquivo local de variáveis não deve ser versionado. A Vercel hospeda o BFF e a interface, não a DLL nativa nem o coletor contínuo.

As migrations DASH estao versionadas em `supabase/migrations/`. O historico foi consultado no remoto em 01/12/2026: as sete migrations entao pendentes foram aplicadas individualmente e registradas como `20261201060419` a `20261201060523`; os arquivos locais correspondem a esses IDs. A zeragem na abertura do primeiro candle em `flatBy` continua na migration `20261102213431_daytrade_session_flat_open_fill`. A verificacao ao vivo as 15:54 BRT em 01/12/2026 encontrou quotes e candles `PROFITDLL_DAYTRADE` recentes: 10.729 candles M1 totais, 17 candles no dia, uma cotacao com 71 ms entre `exchange_at` e `received_at`, e 12 observacoes `NO_SETUP`. O bloqueio manual permanecia ativo e `execution_config` vazio, sem confirmacao; nao executar backtest nem liberar o paper ate o proprietario confirmar os custos/limites e decidir sobre o halt.

- Cada fill paper e espelhado na tabela append-only `dt_ledger` via trigger PostgreSQL transacional, com chave unica vinculada ao fill para idempotencia e P&L bruto/liquido. Isso registra paper; nao reconcilia posicoes da corretora nem lanca dinheiro real.

A ingestao da cotacao e dos candles ocorre em uma unica RPC transacional. O banco aceita a cotacao somente se timestamp/sequencia forem monotonicamente mais recentes; candles parciais tambem carregam `source_exchange_at`, impedindo que uma requisicao atrasada sobrescreva um candle atualizado. A importacao completa do historico ProfitDLL substitui os minutos live da sessao; reimportacoes sao serializadas, atualizam o marcador e substituem o conjunto inteiro de candles do dia para remover minutos obsoletos. O mesmo caminho passa EMA 9 e VWAP ao motor paper; o banco enfileira a saida na proxima abertura quando o fechamento invalida um desses filtros, como no backtest.

Candles fechados recebidos depois do limite `data.staleAfterMs` continuam persistidos para consulta e backtest, mas nao geram observacoes de sinal nem fills paper retroativos. Se a coleta retomar apos uma lacuna, o proximo candle fresco deixa o motor paper detectar o intervalo e aplicar a regra conservadora de lacuna antes de permitir novas entradas. Se um feed interrompido ainda deixar uma posicao aberta na troca do dia, a zeragem no primeiro candle disponivel registra o resultado liquido no limite de perda do novo dia, impedindo que uma perda carregada libere novas entradas por um reset silencioso.

## Limites operacionais

- O preflight autenticado de `/api/daytrade/history` lista os pregões já persistidos nos últimos 30 dias; o gateway só pula datas confirmadas pelo Supabase. Estado local do coletor não é fonte de verdade, e dias sem negócios não são marcados como importados.

- Roteamento real, reconciliação de conta Genial, alarmes externos e disponibilidade permanente ainda não estão homologados. O gate de notícias usa os calendários oficiais do BCB, notícias BCB e RSS habilitados no ATLAS, com frescor por fonte; essa cobertura é limitada e falha fechada quando alguma fonte fica ausente ou vencida. As observações de pesquisa continuam sem gerar ordens. Não habilitar ordens reais.
- O coletor solicita trades históricos ProfitDLL dia a dia, até os 30 dias de retenção documentados pela Nelogica, e importa candles M1 apenas após o callback indicar conclusão. Sessões com erro ou sem trades não são marcadas como importadas; gaps e pregões incompletos continuam excluídos de estratégias/backtests que exigem continuidade.
- VWAP requer total de preço × quantidade dos negócios; candles legados sem turnover não são usados para esta análise.
- Stops no paper são regras de simulação. Não equivalem a stop aceito pela corretora.
- Custos são cobrados nos dois lados e slippage adverso é modelado; fills OHLC de um minuto não reproduzem fila, liquidez, latência ou execução real.
- Uma estratégia só pode ser considerada após validação independente, fora da amostra, com custos, análise de risco e revisão humana. Backtest não garante resultado futuro.
- Credenciais de corretora, chaves de ativação, tokens e segredo de ingestão nunca devem entrar em código, Git, navegador ou logs. A API valida proprietário/AAL2 para leitura; service role permanece apenas no servidor.

## Arquivos principais

| Área | Caminho |
|---|---|
| Configuração/readiness | `config/daytrade.json`, `dt_settings.execution_config`, `src/core/daytrade/config.ts` |
| Estratégia e walk-forward | `src/core/daytrade/analysis.ts`, `docs/daytrade/METODOLOGIA.md` |
| Contratos e setores | `src/core/daytrade/agents.ts`, `src/core/daytrade/desks.ts`, `docs/daytrade/AGENTES.md` |
| Sessão B3 | `src/core/daytrade/session.ts`, `src/core/b3-calendar.ts` |
| API e persistência | `src/app/api/daytrade/[resource]/route.ts`, `src/lib/daytrade/store.ts` |
| Gateway ProfitDLL | `gateways/profitdll/` |
| Schema e RPCs | `supabase/migrations/*_daytrade_*.sql` |
| Interface DASH | `src/components/daytrade/`, `src/app/daytrade.css` |

## Cotações locais somente leitura e prontidão

O ATLAS local usa `gateways/mt5/quotes_readonly.py` na porta 8786 para ativos ativos do proprietário que não são cobertos pelo feed da ponte de execução. Esse processo independente liga apenas em `127.0.0.1`, exige `ATLAS_QUOTES_TOKEN`, limita a taxa e consulta a allowlist ativa pela REST do Supabase. O horário do tick é convertido pelo offset `ATLAS_MT5_SERVER_UTC_OFFSET_MINUTES`. `src/lib/prices.ts` tenta primeiro a cotação da ponte 8785 e usa o leitor somente se a ponte não responder ao ticker. A rota não está disponível na Vercel e não participa das decisões de ordem: allowlist, `bridgeReachable`, janela e demais gates reais permanecem inalterados.

`npm run dash:ready` faz diagnóstico remoto somente leitura e indica frescor, sessões importadas, valores ausentes e observações/bloqueios. A introspecção REST/OpenAPI identifica recursos expostos, mas não revela constraints nem o corpo/versionamento das funções PL/pgSQL; por isso o histórico de migrations também deve ser verificado no painel/CLI. `npm run dash:backtest:report` fornece o roteiro autenticado pelo navegador e não chama o endpoint sem a sessão do proprietário. O GET do backtest permanece bloqueado enquanto faltarem custos confirmados, sessão, limites e pregões completos; o resultado é exploratório e não prova desempenho futuro.

### Confirmações ainda do proprietário

- Inserir custos da nota da Genial (corretagem/emolumentos) e confirmar a premissa de slippage, margem por contrato, perda por operação/dia, exposição, capital paper do DASH e horários de entrada/zeragem com MFA/AAL2.
- Decidir se/quando libera o halt manual. Não aprovar estratégia antes de avaliar o walk-forward com custos e conduzir o período de paper.
- Conferir na Genial as compras de EQTL3 e VIVT3 de 04 e 05/11/2026 que aparecem somente no paper.
- Decidir eventual brapi paga, autorizar separadamente a reinstalação da tarefa ATLAS-Vigia e escolher se haverá uma fase futura de dinheiro real.

Essa fase real é somente um plano de pré-requisitos: semanas de paper positivo depois de custos, backtest fora da amostra, WINZ26 incluído futuramente na ponte sob controle, stop mantido/confirmado pela corretora, reconciliação de posição e margem e autorização da Genial. Nenhum roteamento real do DASH foi implementado.
