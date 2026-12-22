# Robô de day trade do DASH no MetaTrader 5 (Genial)

Escrito em 22/12/2026. Arquivos: `gateways/mt5/dash_strategy.py` (regra e backtest), `gateways/mt5/dash_trader.py`
(robô), `config/dash-trader.json` (limites), `gateways/mt5/test_dash_trader.py` (15 testes) e `scripts/daytrade-robo.cmd`.

## Por que o day trade antigo "não funcionava"

Não era um defeito escondido. O DASH foi construído para **nunca** enviar ordens:

1. **Não existe envio de ordens no DASH.** O coletor MT5 é somente leitura, o motor paper vive no Supabase e a ponte
   real (porta 8785) recusa o ambiente Day Trade da Genial (`DAY_TRADE_ENVIRONMENT_SUBMIT_UNSUPPORTED`).
2. **Tudo que trava o paper estava vazio:** custos, margem, perda por operação e por dia, horários de entrada e
   zeragem (`null` em `config/daytrade.json`) e o halt manual ligado. Sem esses valores o ciclo fica parado de propósito.
3. **Nenhuma estratégia passou nos testes.** A regra ORB que o painel observa perde dinheiro mesmo sem corretagem
   (ver `PESQUISA_ORB_WIN.md`). A única candidata é a "continuação das 10:30".

## O que este robô faz

Um processo Python separado, ligado ao **MetaTrader 5 Day Trade** da Genial (não ao terminal Swing dos dividendos):

- **Regra (congelada em 03/12/2026):** faixa das 09:00 às 09:59; às 10:30, se o fechamento está fora da faixa, entra a
  favor com 1 mini-índice; stop de 250 pontos na corretora; zera às 17:35; no máximo 1 operação por dia.
- **Modo `observe` (padrão):** lê os candles reais e registra o que a regra faria, sem enviar nenhuma ordem. É a
  simulação, já que a Genial não oferece conta demo no MT5 (protocolo 3975509, 06/10/2026).
- **Modo `live`:** envia ordem a mercado com stop anexado, confere se a corretora aceitou o stop (se não aceitar, zera na
  hora e grava `HALT`), tem stop de segurança no próprio robô, zera às 17:35 e nunca repete uma entrada.

### Travas do modo live (todas obrigatórias)

| Trava | Padrão |
|---|---|
| Conta aberta = `DASH_MT5_LOGIN`/`DASH_MT5_SERVER`, REAL, BRL, netting | protege a conta de dividendos |
| `DASH_TRADER_LIVE_CONFIRM=<login>:<servidor>` digitado por você | confirmação explícita |
| `costPerRoundTripBRL` e `costSource` da sua nota da Genial | vazio |
| Operações registradas no modo observe | mínimo 20 |
| Perda planejada (250 pts + 2 ticks + custo) ≤ limite por operação | R$ 60 |
| Limite de perda do dia / do mês | R$ 60 / R$ 300 |
| Patrimônio ≥ margem do contrato + 15 stops | ~R$ 800 + margem |
| Sem arquivo `HALT`, contrato não vencido, entrada só até 10:35 | |

Parar tudo: crie `%LOCALAPPDATA%\Atlas\dash-trader\STOP` (o robô zera e sai). Diário: `trades.jsonl` e
`dash-trader.log` na mesma pasta, fora do Git.

## Backtest

O mesmo código da regra reproduz exatamente o `win_lab.strat_c` (teste com 300 dias sintéticos) e os três pregões
congelados de `tests/fixtures/win-shadow-sample.json` (-R$ 51, +R$ 711, +R$ 692 brutos). O histórico longo fica no seu
PC; o resultado registrado em `PESQUISA_ORB_WIN.md` com 878 pregões (05/2023 a 12/2026, candles M5 do MT5) é:

| Custo ida+volta | Operações | Fator de lucro | Total | Pior queda | Sequência de perdas |
|---|---|---|---|---|---|
| R$ 2 (período nunca usado, 2023 a 06/2026) | 319 | 1,31 | +R$ 3.832 | R$ 1.335 | 13 |

Riscos que esses números escondem: 73% das operações batem no stop; sem os 10 melhores dias o total vira -R$ 955;
o p-valor corrigido é 0,80 (não há prova estatística de vantagem); mudar o horário de decisão para 10:15 ou 11:30
zera o resultado. Backtest não garante resultado futuro.

Para refazer no seu PC (só leitura no MT5):

```
.venv-mt5\Scripts\python.exe gateways\mt5\dash_trader.py export C:\atlas-data\win_n_m5.csv
.venv-mt5\Scripts\python.exe gateways\mt5\dash_trader.py backtest C:\atlas-data\win_n_m5.csv --cost 2 --cost 4
```

## Capital

Com stop de 250 pontos, cada perda custa cerca de R$ 52 a R$ 56. **Com R$ 100 bastam duas perdas seguidas para zerar a
conta**, e o histórico teve 13 seguidas e queda de R$ 1.335. Por isso a trava de capital exige margem + 15 stops.
A margem de day trade do WIN é definida pela Genial e não é publicada; o robô lê o valor do próprio terminal.

## Como ligar

1. Instale e entre no **MetaTrader 5 Day Trade** da Genial (é outro ambiente, diferente do Swing dos dividendos).
2. No `.env.local`: `DASH_MT5_TERMINAL` (caminho do `terminal64.exe` desse MT5), `DASH_MT5_LOGIN`, `DASH_MT5_SERVER`.
   Deixe `DASH_TRADER_MODE=observe`.
3. Rode `scripts\daytrade-robo.cmd` antes das 10:30 nos dias de pregão. Acompanhe pelo log.
4. Depois de pelo menos 20 operações no observe, compare com o backtest. Só então decida sobre dinheiro real:
   preencha o custo da nota, `DASH_TRADER_LIVE_CONFIRM` e `DASH_TRADER_MODE=live`, e rode `dash_trader.py status`
   para ver se alguma trava ainda bloqueia.

## O que ele guarda para a gente melhorar a regra

Às 17:50 de cada pregão o robô guarda os candles M1 do dia em `candles\` e uma linha em `dias.jsonl` com a faixa,
o sinal e o resultado da regra. Depois compara o acumulado com o pior momento do histórico (queda de R$ 1.335 ou mais de
13 perdas seguidas) e grava `revisao.txt`; se passar disso, cria `HALT` e o dinheiro real fica pausado. A regra NÃO se
ajusta sozinha: com poucos dias isso só encaixaria no acaso. Os candles guardados servem para testar mudanças com
`dash_trader.py backtest`, e uma mudança só entra depois desse teste e da decisão do proprietário.

## Rodar sozinho todo dia

Uma vez, no PowerShell, na pasta do Atlas: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-daytrade-robo.ps1`.
Isso cria a tarefa `ATLAS-DayTrade-Robo`, que abre o robô sem janela de segunda a sexta às 9:45 (ou assim que o PC ligar,
se estiver desligado nesse horário). Em feriado ele não acha candles e não opera. O PC precisa estar ligado, com o Windows
logado e o MetaTrader aberto. Resumo: `scripts\daytrade-relatorio.cmd`. Remover:
`Unregister-ScheduledTask -TaskName 'ATLAS-DayTrade-Robo' -Confirm:$false`.

IR de day trade: 20% sobre o ganho líquido do mês, DARF 6015; o robô não calcula imposto.
