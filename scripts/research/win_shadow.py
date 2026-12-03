"""Observação (shadow) da hipótese C, "continuação das 10:30" no WIN, com a regra congelada em 03/12/2026.
SOMENTE LEITURA no MT5; não envia ordens nem grava no banco. Como a regra é determinística sobre os candles, o diário
é recalculado a cada execução a partir da data de congelamento (nada anterior entra na conta).

Regra: 10:30, se o fechamento está fora da faixa 09:00-10:00, entra a favor na abertura seguinte; stop de 250 pontos;
sai às 17:30; no máximo 1 por dia; 1 contrato; 1 tick de slippage por lado (ver win_lab.strat_c).

Uso: .venv-mt5/Scripts/python.exe scripts/research/win_shadow.py [custo_ida_e_volta_em_reais]
"""
from __future__ import annotations

import datetime as dt
import sys
import tempfile
from pathlib import Path

import win_lab
import win_long

FROZEN_ON = dt.date(2026, 12, 3)
REFERENCE = "histórico 2023 a 06/2026 (R$ 2): PF 1,31; +R$ 12 por operação; pior queda R$ 1.335; 13 perdas seguidas"


def main():
    cost = float(sys.argv[1]) if len(sys.argv) > 1 else 2.0
    with tempfile.TemporaryDirectory() as folder:
        path = str(Path(folder, "win.csv"))
        win_long.export(path)
        days = win_long.load(path)  # o pregão de hoje, ainda em andamento, fica de fora
    total = peak = drawdown = 0.0
    results = []
    print(f"Regra congelada em {FROZEN_ON}. Custo ida e volta: R$ {cost:.2f}\ndata | resultado R$ | acumulado R$")
    for day in sorted(d for d in days if d >= FROZEN_ON):
        for pnl in win_lab.strat_c(days[day], win_long.MINUTES):
            net = pnl - cost
            results.append(net)
            total += net
            peak = max(peak, total)
            drawdown = max(drawdown, peak - total)
            print(f"{day} | {net:8.2f} | {total:8.2f}")
    gains, losses = sum(p for p in results if p > 0), -sum(p for p in results if p <= 0)
    factor = f"{gains / losses:.2f}" if losses else "-"
    print(f"\n{len(results)} operações (mínimo para reavaliar: 100) | total R$ {total:.2f} | PF {factor} | queda máxima R$ {drawdown:.2f}")
    print(f"Referência: {REFERENCE}. Observação de pesquisa; não é recomendação nem ordem.")


if __name__ == "__main__":
    main()
