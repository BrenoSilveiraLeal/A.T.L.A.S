# Evidências da implementação e do Supabase

## Continuação de 05/12/2026 — publicação e Windows

### Comprovado

- O push sem força levou `origin/main` a `63ca6e75c445ef5c597fc366db23d7c8a8892c46`. O checkout operacional foi atualizado por fast-forward; as cópias locais anteriores foram preservadas no stash `codex-pre-alinhamento-20261205`.
- A publicação manual Vercel `dpl_BdqMcn7ezZ9G6MwQp12LAw6XdQK8` ficou `READY`, com `atlasagent.vercel.app` apontando para esse commit. Smoke anônimo: `/login` 200, `/daytrade` 307 para autenticação e `/api/daytrade/cycle` 401 sem segredo. Isso não substitui o fluxo AAL2 do proprietário.
- No PC, `ATLAS-Vigia` estava `Disabled`. `install-atlas-task.ps1` concluiu sem erro e as entradas HKCU Run de MT5 e watchdog foram verificadas. Um teste com `Disable-ScheduledTask` simulado lançando `Access denied` confirmou que o instalador aborta antes de escrever no registro; a negativa real sem administrador não foi reproduzida porque a tarefa já estava desativada.
- A parada persistente foi exercitada com `stop-atlas.ps1`, seguida de `resume-atlas.ps1`. Após `npm run build` no checkout operacional, o MT5 e os processos de monitor, painel, executor, ponte, leitor de cotações e coletor foram observados. As portas 3001, 8785 e 8786 estavam em escuta; `/login` local respondeu 200. O log do monitor registra início às 15:51; o coletor registra início às 15:51, sessão local e resumo de cinco minutos às 15:57, sem candles aceitos no sábado. Isso não testa o pregão ou um reboot.
- Suspensão automática do plano Equilibrado: corrente alternada já estava em `0`; bateria foi alterada de 600 segundos para `0`, e ambos os índices foram confirmados por `powercfg /query`. A tarefa de usuário `ATLAS-Restore-Battery-Sleep-20261208` ficou `Ready` para restaurar os 10 minutos na terça-feira 08/12 às 00:10, com `StartWhenAvailable`; sua execução futura ainda não foi observada.
- O banco continuava em `SIMULATED`, com `halted=true` e `execution_config` vazia. A migration `20261205183744_shadow_1030_late_open` já aplicada e a ausência de `EXECUTE` para `anon`/`authenticated` foram confirmadas na etapa anterior. O MT5 lista `WING27` como IBOVESPA MINI.

### Só comprovável no pregão

- Feed WINZ26 fresco e contínuo, cobertura de notícias, ciclos paper das 10h30 e ausência de fills reais durante 07/12. A listagem de WING27 não comprova que estará negociável na troca de 15/12. A recuperação automática após reiniciar o PC também não foi testada nesta sessão.

### Não funcionou

- `npm run dash:ready` saiu com código 1: `NÃO PRONTO PARA BACKTEST`. A parada manual permanece ativa e faltam confirmação e valores próprios de custos, capital paper, margem, perdas, exposição, slippage e horários. A cotação mais recente era de 04/12, sem frescor no sábado.
- O relógio do Windows permaneceu cerca de 4,43 segundos atrasado frente a `time.windows.com` e `time.cloudflare.com` (`w32tm /stripchart`). `w32tm /resync` e `Set-Date` foram negados sem elevação; “Sincronizar agora” nas Configurações falhou com aviso de conectividade. Não foi declarada sincronização bem-sucedida.

### Depende de mim (proprietário)

- Informar e confirmar via MFA os valores e a fonte de custos/margem, capital paper, limites e horários do DASH. Nenhum valor foi estimado, nenhuma estratégia aprovada e nenhuma `execution_config` foi gravada nesta preparação.
- Depois de resolver esses bloqueios e verificar o funcionamento local, liberar pessoalmente a parada em `atlasagent.vercel.app/daytrade`. Ela não foi liberada por código nem pelo banco.
- Para corrigir o desvio do relógio, é necessária uma sincronização do Windows com permissão adequada ou solução do erro do serviço de horário. Revalidar após a correção; não afrouxar o filtro de frescor para compensar o desvio.

O relato de “não houve push nem deploy” na seção histórica abaixo descreve a primeira tentativa restrita; foi resolvido nesta continuação.

## Preparação para 07/12/2026 — em andamento em 05/12

### Comprovado

- `origin/main` estava em `e58819f`; o checkout operacional não tinha alterações não commitadas em `scripts/`. A branch `claude/shadow-1030-abertura-tardia` estava em `a5f2c13` e foi integrada à branch de preparação junto dos scripts de monitoramento existentes.
- O histórico remoto do projeto `bxikkprpvfirjlmnxqhh` registra a migration anterior como `20261205175218`. Antes da nova aplicação, `dt_apply_shadow_1030_bar(jsonb)` não continha `09:05`; `anon` e `authenticated` não tinham `EXECUTE`, e `service_role` tinha.
- O monitor local agora respeita `%LOCALAPPDATA%\Atlas\atlas-stopped.flag`. `scripts/stop-atlas.ps1` cria a parada persistente e encerra processos ATLAS e MetaTrader; `scripts/resume-atlas.ps1` remove a parada e os reinicia. A parada persiste após reinício do Windows. `install-atlas-task.ps1` aborta antes de criar entradas de inicialização se não conseguir desativar `ATLAS-Vigia`.
- `npm ci` passou após habilitar rede. `npm run lint`, `npm run typecheck`, `npm test` (772 passaram, 15 ignorados) e `npm run build` passaram na cópia de integração. A análise sintática de quatro scripts PowerShell, `py_compile` do monitor e `git diff --check` passaram.
- Aplicada remotamente somente a migration `shadow_1030_late_open`, registrada pelo Supabase como `20261205183744`; o arquivo local foi renomeado para esse ID. Consulta posterior à função confirmou `09:05` e `range_count >= 55`, `EXECUTE` apenas para `service_role` entre os três papéis conferidos, sem `EXECUTE` para `anon` nem `authenticated`.
- Consulta ao banco: `dt_settings.mode=SIMULATED`, `halted=true`, `execution_config` vazia. O MT5 Genial abriu nesta sessão; na janela **Ativos**, a busca por `WING27` retornou um símbolo `IBOVESPA MINI`, com vencimento exibido em `2027.02.18`. Isso comprova que está listado no terminal, não que haverá cotação/negociação em 15/12.
- A Vercel informou o deploy de produção `dpl_Dn23secXuBoX5CjqsTL9VtHXAKjB`, estado `READY`, associado a `e58819f`; a produção não foi alterada nesta preparação.
- `powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE` mostrou suspensão em corrente alternada já desativada (`0`) e em bateria configurada para 600 segundos. O comando não prova o comportamento após reiniciar nem impede suspensão em bateria.

### Só comprovável no pregão

- Continuidade do feed, cobertura de notícias, ciclo paper e liberação persistente da parada após vários ciclos de mercado de segunda-feira, 07/12/2026.

### Não funcionou

- A primeira tentativa de `npm ci` falhou com `ENOTFOUND registry.npmjs.org` no ambiente restrito; a repetição com rede habilitada passou.
- O ambiente de execução restringiu escrita no `.git` do checkout em OneDrive e acesso CIM. A integração foi feita numa cópia de trabalho gravável; instalação da inicialização e conferência dos processos exigem execução no Windows fora dessa restrição.
- `git push origin main` falhou porque Git Credential Manager/MSYS não conseguiu iniciar no sandbox (`NtCreateDirectoryObject ... 0xC0000022`); a integração GitHub recusou criação de blobs com HTTP 403 (`Resource not accessible by integration`). O merge validado está apenas no `main` da cópia de integração; os arquivos alterados foram copiados para o checkout operacional, onde aparecem como mudanças locais. `origin/main` permanece `e58819f`; não foi publicado na Vercel.
- `npm run dash:ready` no checkout operacional saiu com código 1 e `VEREDITO: NÃO PRONTO PARA BACKTEST`: parada manual ativa, `execution_config` vazia e custos, limites, capital paper e horários ainda sem confirmação. A cotação mais recente era de 04/12, esperada em fim de semana, e não comprova frescor na segunda.
- `w32tm /query /status` e `w32tm /resync` retornaram `Acesso negado (0x80070005)`. `schtasks /query`, `reg query` e `Get-CimInstance` também falharam por restrição de acesso; por isso a tarefa, entradas de inicialização, processos e logs não foram certificados. O teste real de `Disable-ScheduledTask` sem administrador e o reinício automático após reboot não foram realizados.
- A consulta `MetaTrader5.initialize()` pela sessão de comandos não concluiu; a disponibilidade de `WING27` foi verificada pela interface gráfica, sem consulta ao estado de negociação via API.

### Depende de mim (proprietário)

- Liberar manualmente a parada em `atlasagent.vercel.app/daytrade` somente depois da confirmação das outras etapas. Nenhum código ou SQL desta preparação libera a parada.
- Confirmar no painel, com MFA, os valores reais de custos, limites, capital paper e horários. Esta preparação não gravou `execution_config` nem aprovou estratégia. Não liberar a parada enquanto o deploy e o funcionamento local não estiverem comprovados.
- Providenciar acesso de escrita ao repositório GitHub para publicar `main` e, em seguida, disparar o deploy manual na Vercel. A integração conectada atual retornou HTTP 403; não houve push nem deploy.
- Sincronizar o relógio do Windows com permissão adequada, validar suspensão em bateria quando aplicável e testar reinício de todos os processos com o MetaTrader aberto. O monitor pode religar o executor real; use `scripts/stop-atlas.ps1` para parada persistente e confira o resultado.


## Atualização de 25/09/2026 — Paper Trading

O projeto Supabase usado na validação estava `INACTIVE` no começo da continuação; após restauração, o estado passou a `ACTIVE_HEALTHY`. A migration `20260925040950_atlas_paper_trading.sql` foi aplicada remotamente como versão `20260925040950`. As sete tabelas `paper_*` têm RLS ativo, `anon` não possui `SELECT` e `service_role` não possui `INSERT` direto; as mutações passam por RPCs restritas. O projeto tinha zero contas/ordens paper e zero ordens reais após a aplicação; `live_trading_enabled=false`. O Security Advisor apresentou apenas o aviso existente de proteção contra senhas vazadas desativada, recurso [documentado pelo Supabase](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection). O Performance Advisor apresentou avisos informativos de índices de chaves estrangeiras, sem bloqueio funcional; [orientação oficial](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys).

No PostgreSQL WASM/PGlite, a suíte nova comprovou proposta idempotente → aprovação com reserva → cotação anterior sem fill → cotação posterior com BUY/SELL virtual → caixa/posição/P&L → lançamentos balanceados, além de recusa por orçamento, venda sem posição, isolamento anônimo e pausa/cancelamento. Isso é **validação local transacional**, não prova de concorrência remota ou de execução financeira. `tests/paper.test.ts` verificou dados stale, identidade e SMA. A simulação real no navegador ainda exige login AAL2 e um ativo compatível com o token brapi da instalação; não foi criada conta virtual nem ordem remota em nome do proprietário durante a verificação.

O código de análise, o serviço e a tela estão em `src/core/paper.ts`, `src/lib/paper.ts` e `src/components/paper-panel.tsx`. Nenhum código externo foi copiado. Fonte/limites do modo em [PAPER_TRADING.md](PAPER_TRADING.md). Resultados históricos do restante deste arquivo não comprovam a nova tela.

Verificações finais desta continuação: `npm run lint` passou; `npm run typecheck` passou; `npm test` passou com **448 testes, 4 opt-in ignorados, 25 arquivos**; `npm run test:mt5` passou com **40 testes**; `npm run build` passou no OneDrive nesta execução, sem `EPERM`. O smoke `ATLAS_PAPER_PUBLIC_SMOKE=1` passou com cotação/histórico públicos atuais; o smoke de dados públicos da análise existente também passou. `node scripts/verify-supabase.mjs` passou com **38 tabelas sensíveis negadas ao anônimo**, incluindo as sete `paper_*`. `npm run local` iniciou a versão compilada e o scheduler registrou `OK` (0 jobs, pois não havia agentes habilitados). `/login` retornou 200; `/app/paper` redirecionou ao login (307) e `/api/atlas/paper` recusou acesso anônimo (401). A tela autenticada e a criação de conta/ordem virtual no Supabase real permanecem sem smoke do usuário AAL2; nenhum dado financeiro ou virtual remoto foi criado apenas para testes.

Atualização: 15/09/2026. Ambiente local: Windows, Node 24.14.0, Next.js 16.3.5, PostgreSQL via PGlite. Banco remoto: projeto ATLAS no Supabase Free. Credenciais reais estão somente nos arquivos locais ignorados pelo Git; nenhum serviço pago foi contratado e nenhuma ordem/transferência foi enviada.

## Verificações executadas

| Verificação | Resultado e limite |
|---|---|
| Instalação | `npm install --ignore-scripts` concluiu, 398 pacotes auditados, zero vulnerabilidades reportadas naquele momento. Lockfile fixado. CLI Supabase oficial disponível. |
| Lint | `npm run lint` passou. |
| Tipagem | `npm run typecheck` passou, incluindo rotas Next. |
| Testes locais | `npm test`: **348 passaram, 3 testes de rede opt-in ignorados**, 20 arquivos. |
| Rede pública dos adapters | Smoke opt-in dos cinco adapters passou: brapi cotação/histórico/busca, BCB e IBGE. Não testa broker. |
| CVM pública | Smoke `ATLAS_CVM_PUBLIC_SMOKE=1`, `actual public annual DFP`: passou com ZIP oficial 2025, companhia por código CVM e escopo consolidado. Fonte, versão e rubrica preservadas. [Evidências e limites](CVM_FUNDAMENTALS.md). |
| Fluxo com dados reais | `ATLAS_PUBLIC_DATA_SMOKE=1`, teste `real public data`: fetch público → análise HOLD → job com lease → decisão/memória/auditoria atômicas no PostgreSQL temporário. Passou; zero ordens criadas. |
| Build | `npm run build` passou, com rotas privadas dinâmicas e proxy. |
| UI antes do provisionamento | Navegador real no build de produção, 1440px e 390px. Visão geral e Mercado/CVM inspecionados; largura mobile e scrollWidth de 390px. Menu abriu, navegou até Risco e fechou. As 12 seções e login retornaram 200; seção desconhecida retornou 404. Sem erros de página nas capturas dessa etapa. API de fundamentos retornou 503 sem configuração; totais e ações permaneceram indisponíveis. Essa evidência antecede o banco remoto e não valida o login atual. |
| Integração da interface | Histórico/posições por conta e publicação/configuração de estratégias ligados às rotas privadas. Métricas e gráfico usam a mesma conta; mudança de consulta não mantém valores da conta anterior na tela. Lint, tipagem e build passaram. |
| UI com Supabase configurado | Login/setup 200; `/app` e carteira redirecionam 307 ao login; APIs de carteira/estratégias retornam 401; POST sem origem em auth/setup retorna 403; cron sem segredo retorna 401. Setup mobile: largura e scrollWidth 390px. Link privado abriu formulário e removeu o fragmento da URL sem enviar senha. |
| Scheduler local | `npm run local` iniciou Next e recebeu `OK` com zero jobs, condizente com ausência de agentes cadastrados. Ctrl+C encerrou o servidor; reinício liberou a porta e retornou `RECENT_TICK`, seguido de `OK`. Não houve sobreposição de chamadas ou ordem enviada. |
| Verificação remota por leitura | `node scripts/verify-supabase.mjs`: projeto/proprietário e bloqueios conferidos; carteira sem conta/snapshot/posição; RPC e 26 tabelas sensíveis negadas à chave publicável sem sessão. |

As capturas anteriores ficam em `.impeccable/review/`; as capturas da etapa sem banco estão em `output/playwright/overview-desktop.png`, `market-desktop.png` e `market-mobile.png`. Os registros do navegador ficam em `.playwright-cli/`. Esses artefatos são ignorados pelo Git. Servidor local não substitui implantação cloud.

## Configuração remota verificada

- Projeto **ATLAS** em Supabase Free. Nenhum banco de outro produto foi reutilizado ou alterado.
- Seis migrations aplicadas, incluindo `atlas_portfolio_history` e `atlas_agent_configuration`. As **33 tabelas públicas têm RLS habilitado**; `system_state` está vinculado ao único usuário proprietário.
- Histórico de migrations alinhado pelo CLI com as seis versões locais, removendo apenas os carimbos duplicados do conector, sem reaplicar DDL nem remover dados.
- `.env.local` configurado com URL, chaves modernas, proprietário e segredo cron. Chaves usadas somente no servidor, sem inclusão no Git.
- Supabase Auth com cadastros e login anônimo desativados, JWT de 900 segundos, senha mínima de 14 caracteres e TOTP disponível. O usuário ainda precisa definir a senha e verificar seu autenticador.
- Bootstrap administrativo gerou `.supabase/atlas-owner-setup.html` com link temporário pessoal, sem envio de e-mail. O fluxo inicial recusa outro proprietário e não pode ser repetido depois de MFA verificado.
- O Security Advisor remoto apresentou apenas proteção contra senhas vazadas desativada. O recurso exige Pro ou superior; o projeto permaneceu Free. [Documentação oficial](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

Essas verificações comprovam provisionamento e configuração. Não substituem login com AAL2 real, testes de concorrência no gateway ou validação do scheduler remoto.

## Cobertura

- `tests/core.test.ts`: precisão decimal; limites/identidade do risco; MFA; token/conexão indisponíveis; quote stale/futura; mercado fechado; quantidade/lote/tick inválidos; saldo insuficiente; short/alavancagem/instrumentos proibidos; circuit breaker; corporate action não verificada; ciclo OMS; timeout sem reenvio; rejeição, fills parciais/duplicados e reconciliação divergente.
- `tests/providers.test.ts`: respostas reais documentadas validadas com fixtures de teste; timestamps; HTTP 401/429/5xx; timeout/backoff; payload inválido; OHLCV; notícia duplicada; conteúdo externo tratado como dado; smoke público separado.
- `tests/database.test.ts`: aplicação das migrations completas, RLS de owner+AAL2, privilégios, ledger balanceado/imutável, precisão, idempotência, duplicata de confirmação, overspend/rollback, PIX não confirmado, jobs/leases/fencing, parada global, rate limit, análise atômica e evidências inconsistentes rejeitadas.
- `tests/research.test.ts`: SMA/EMA/RSI/ATR, execução na próxima abertura, custos, holdings/corporate actions, dados futuros, disponibilidade temporal, partições/holdout e walk-forward.
- `tests/security.test.ts`: proprietário, sessão inválida, MFA, CSRF/origin, segredo cron, JSON e limite de corpo, perfil de risco incompleto.
- `tests/fundamentals.test.ts`: identidade, revisão, período e escopo CVM; moeda/escala/precisão; rubricas ausentes ou ambíguas; divisão por zero; restrição point-in-time; CSV real com aspas; CRC, nomes, descompressão e tamanhos de arquivo; smoke oficial separado.
- `tests/health.test.ts`, `tests/data-cache.test.ts` e `tests/cache-database.test.ts`: expiração/futuro/invalidade da evidência; atualização de cache após TTL; retenção restrita por proprietário, papel, idade e lote; preservação de histórico e auditoria.
- `tests/accounting-view.test.ts` e `tests/format.test.ts`: apresentação do snapshot conciliado com horário original, ausência de total quando há divergência, campos desconhecidos preservados e centavos mantidos além da precisão de `Number`.
- `tests/portfolio.test.ts` e `tests/portfolio-database.test.ts`: isolamento de contas/proprietário, snapshots conciliados, identidade das posições, precisão decimal, truncamento e gráficos sem preencher períodos ausentes.
- `tests/agent-config.test.ts` e `tests/scheduler-configuration.test.ts`: revisões imutáveis, perfis completos, configuração somente com agente pausado e sem lease ativo, vínculos de proprietário e evidências de configuração preservadas na análise.
- `tests/atlas-api-integration.test.ts`: autenticação AAL2, leitura por sessão RLS, limites de alteração e encaminhamento dos contratos de carteira/estratégias para as RPCs.
- `tests/owner-setup.test.ts` e `tests/owner-bootstrap.test.ts`: validação de origem/corpo/senha, token de recuperação, identidade e MFA, saída da sessão de setup e preservação segura da configuração administrativa.

## Limites da evidência

PGlite executa PostgreSQL real em WASM, mas a instância de testes serializa operações. Não certifica contenção entre conexões remotas, PostgREST/Supabase Auth gerenciado, JWT real, TOTP real, Cron/Edge em nuvem, backup/restore ou RLS sob o gateway de produção. As funções Auth são bindings de teste e não um Auth simulado de produção.

O browser foi verificado **sem sessão do proprietário**. O banco dedicado agora existe, mas cadastro autenticado, gráficos com sessão AAL2 e operação com computador desligado ainda precisam de verificação após senha/TOTP e implantação. Testar dados públicos com ticker de fixture não escolhe o universo de investimentos do usuário.

Os indicadores não foram validados como estratégia economicamente lucrativa. Research exige disponibilidade point-in-time, custos e corporate actions explícitos; o histórico comum da brapi não satisfaz automaticamente todas essas condições.

O teste CVM cobre uma companhia/ano/escopo reais. As datas de referência e recebimento não foram tratadas como horário de publicação. O relatório permanece inelegível para backtest point-in-time e execução; ITR e outros layouts/rubricas continuam pendentes. Falhas TLS iniciais foram superadas e o teste passou após corrigir diferenças encontradas no CSV real.

## Correções obtidas por revisão

Correção de acesso em 15/09/2026: o provedor de e-mail estava desativado (`email_provider_disabled`). `auth.email.enable_signup` foi corrigido para `true`, preservando `auth.enable_signup=false` para manter os cadastros públicos fechados. A alteração remota foi isolada, sem substituir redirects ou outras configurações existentes. A senha solicitada pelo proprietário foi aplicada pela API administrativa, sem inclusão em arquivos. Login direto e POST `/api/auth` passaram; o aplicativo retornou HTTP 200 com próximo passo `enroll`, leitura privada permaneceu HTTP 403 sem TOTP e a sessão de verificação foi encerrada. TOTP ainda exige cadastro pelo proprietário.

Renovação de cookie encaminha o novo header ao SSR; duração do cookie aplicada após o SDK para impedir persistência involuntária de 400 dias; parada global separada do limite normal; rate limit MFA só após autenticar proprietário; cache compartilhado e orçamento conservador dos providers; lock order dos jobs alinhada; retry de análise com payload diferente rejeitado; writes financeiros fora de RPC negados.

Nesta continuação, o cache passou a atualizar sua chave única após expiração; a limpeza é limitada a registros de leitura com mais de sete dias e preserva evidências. A saúde vencida é normalizada como desconhecida e mantém o valor original para auditoria. Totais financeiros usam o snapshot conciliado em strings decimais, com data explícita e sem transformar ausência em zero.

O histórico patrimonial passou a usar uma conta por resposta, com posições e snapshots validados. A interface impede que métricas de uma conta apareçam junto do gráfico de outra durante carregamento. Estratégias, perfis e intervalos podem ser vinculados a agentes pausados; o scheduler preserva os parâmetros da revisão utilizada.

O navegador revelou erro 500 nas rotas dinâmicas: o servidor consumia uma lista exportada por um módulo `use client` como se fosse um array local. A validação de seções foi movida para o módulo de servidor. Novo build e repetição das requisições a todas as seções confirmaram a correção. A evidência do build isolado não havia detectado essa falha de runtime.

## Ações externas ainda necessárias

O proprietário precisa definir sua senha e cadastrar/verificar TOTP pelo acesso inicial preparado. Ele escolheu manter aplicação e scheduler locais com Supabase Free; implantação e scheduler remoto foram adiados. O proprietário informou não possuir corretora nem API oficial; ainda são necessários acesso/contrato, feed e sessão elegíveis, integração/homologação de execução e confirmação independente de transferências. O projeto Supabase, o usuário e os segredos locais já estão configurados.

A primeira execução do runner dentro do ambiente restrito não alcançou o Supabase (503). A mesma verificação por leitura passou com rede habilitada e o runner foi reiniciado nesse ambiente, recebendo `OK`. A revisão automática do Codex também bloqueou temporariamente uma chamada ao navegador por limite de uso; após a retomada, a verificação visual acima foi concluída.

## 2026-12-05 — migration da pesquisa das 10h30 no remoto

- Aplicada no projeto Supabase ATLAS pelo conector, só esta migration. O remoto registrou a versão `20261205175218`; o arquivo local `20261204204206_...` foi renomeado para a mesma versão.
- Conferido: `dt_shadow_1030_state` e `dt_shadow_1030_fills` com RLS e vazias; `dt_apply_shadow_1030_bar` executável por `service_role`, não por `anon` nem `authenticated`.
- Não usar `supabase db push` sem antes reconciliar o histórico: várias versões locais não constam no histórico remoto.
- Parada do DASH continua ativa; produção continua em `464f9a4`.
- Observação: no histórico M1 de WINZ26 gravado no banco, 13 de 23 pregões entre 03/11 e 04/12 começam entre 09:02 e 09:05. A regra exige o candle das 09:00 e 60 candles até 09:59, então esses dias seriam invalidados (`valid_sample=false`). A causa (abertura atrasada na bolsa ou ticks ausentes no MT5) não foi confirmada. A regra não foi alterada.

## 2026-12-05 — abertura tardia na pesquisa das 10h30 (preparado, não aplicado)

- Causa verificada: em 22 pregões (03/11 a 04/12) a abertura, máxima, mínima, fechamento e volume dos M1 entre 09:00 e 09:04 gravados no banco são idênticos ao candle M5 das 09:00 do MT5. Nos dias que começam em 09:02–09:03 não há negócio anterior faltando.
- A regra de referência (`win_lab.strat_c`) aceita 50 dos 60 minutos da faixa; o código ao vivo exigia 60 a partir de 09:00.
- Correção proposta: primeiro candle até 09:05, no mínimo 55 na faixa, sem lacunas depois do primeiro. Parâmetros de entrada, stop, saída e limites inalterados.
- Limite conhecido: um coletor ligado entre 09:00 e 09:05 não é distinguível de uma abertura tardia.
