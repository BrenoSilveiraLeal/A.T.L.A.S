"""Hipótese "Noise Area" (momentum intradiário de Zarattini, Aziz & Barbon, 2024) adaptada ao WIN.
Pesquisa fora do app: sem MT5, sem banco, sem ordens. Lê o CSV de `export_win_m1.py`.

Regras FIXADAS ANTES de ver o resultado, copiadas da especificação publicada (nada otimizado):
  sigma_t  = média, nos 14 pregões anteriores, de |preço(minuto t) / abertura do dia - 1|
  banda sup = max(abertura de hoje, fechamento anterior) * (1 + sigma_t); inferior = min(...) * (1 - sigma_t)
  decisão só nos fechamentos de HH:00 e HH:30; execução na abertura do minuto seguinte, 1 tick de slippage por lado
  entra comprado acima da banda sup, vendido abaixo da inferior (inversão permitida)
  saída "final": comprado sai se preço < max(VWAP, banda sup); vendido o simétrico
  saída "base":  comprado sai se preço < banda inferior; vendido o simétrico
Adaptações ao WIN: abertura = primeira barra (até 09:05), zera às 17:30, 1 contrato fixo (sem alavancagem por volatilidade),
fechamento anterior ignorado quando o contrato muda (rolagem). Como no artigo, NÃO há stop fixo intraminuto.

Uso: python scripts/research/win_noise_area.py caminho/win_m1.csv
"""
from __future__ import annotations

import csv
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timezone

from win_lab import COSTS, FLAT, POINT, SLIP, metrics, sign_flip_p

OPEN, LOOKBACK = 9 * 60, 14
LATEST_FIRST_BAR = OPEN + 5  # o leilão de abertura atrasa a primeira barra; pregões que começam depois são excluídos
PRIOR_TESTS = 9  # testes já feitos nestes mesmos pregões por win_lab.py


def load(path):
    days, symbols = defaultdict(list), {}
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            t = datetime.fromtimestamp(int(r["time"]), timezone.utc)
            m = t.hour * 60 + t.minute
            if m < OPEN:
                continue
            v = int(r["real_volume"]) or int(r["tick_volume"]) or 1
            days[t.date()].append((m, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), v))
            symbols[t.date()] = r["symbol"]
    return {d: sorted(b) for d, b in days.items()}, symbols


def simulate(days, symbols, variant, minutes=1):
    """Returns {date: [(pnl R$ before cost, worst adverse excursion R$)]}."""
    order, history, result = sorted(days), [], {}
    for index, day in enumerate(order):
        bars = days[day]
        day_open = bars[0][1]
        moves = {b[0]: abs(b[4] / day_open - 1) for b in bars}
        if bars[0][0] > LATEST_FIRST_BAR:
            continue  # nem avaliado nem usado no histórico
        if len(history) >= LOOKBACK:
            previous = order[index - 1]
            prev_close = days[previous][-1][4] if symbols[previous] == symbols[day] else day_open
            trades, side, entry, worst, pv, vv = [], 0, 0.0, 0.0, 0.0, 0.0

            def close(price):
                nonlocal side, worst
                fill = price - side * SLIP
                trades.append((side * (fill - entry) * POINT, worst))
                side, worst = 0, 0.0

            for i, (m, o, h, l, c, v) in enumerate(bars):
                if m >= FLAT:
                    if side:
                        close(o)
                    break
                pv += (h + l + c) / 3 * v
                vv += v
                if side:
                    worst = max(worst, side * (entry - (l if side > 0 else h)) * POINT)
                mark = m + minutes  # this bar's close is the price at the HH:00 / HH:30 mark
                if mark % 30 or mark <= OPEN or mark >= FLAT or i + 1 >= len(bars):
                    continue
                sample = [past[m] for past in history[-LOOKBACK:] if m in past]
                if len(sample) < LOOKBACK:
                    continue
                sigma = statistics.fmean(sample)
                upper = max(day_open, prev_close) * (1 + sigma)
                lower = min(day_open, prev_close) * (1 - sigma)
                vwap = pv / vv
                fill_open = bars[i + 1][1]
                if side > 0 and c < (max(vwap, upper) if variant == "final" else lower):
                    close(fill_open)
                elif side < 0 and c > (min(vwap, lower) if variant == "final" else upper):
                    close(fill_open)
                if not side:
                    wanted = 1 if c > upper else -1 if c < lower else 0
                    if wanted:
                        side, entry = wanted, fill_open + wanted * SLIP
            if side:  # session ended before FLAT
                close(bars[-1][4])
            result[day] = trades
        history.append(moves)
    return result


def main():
    days, symbols = load(sys.argv[1])
    tests = PRIOR_TESTS + 2 * len(COSTS)
    print(f"Pregões no arquivo: {len(days)} ({min(days)} a {max(days)}); {LOOKBACK} usados só como histórico inicial.")
    print(f"Correção de Bonferroni por {tests} testes ({PRIOR_TESTS} anteriores + {2 * len(COSTS)} deste script).\n")
    print("saída | custo | n | PF | exp R$/op | total R$ | PF 1ª / 2ª metade | acerto | pior queda acumulada R$ | pior excursão numa op R$ | p ajustado")
    for variant in ("final", "base"):
        per = simulate(days, symbols, variant)
        order = sorted(per)
        half = len(order) // 2
        flat = lambda keys: [t[0] for d in keys for t in per[d]]
        for cost in COSTS:
            pnls = flat(order)
            m, a, b = metrics(pnls, cost), metrics(flat(order[:half]), cost), metrics(flat(order[half:]), cost)
            equity = peak = drawdown = 0.0
            for p in pnls:
                equity += p - cost
                peak = max(peak, equity)
                drawdown = max(drawdown, peak - equity)
            wins = sum(1 for p in pnls if p > cost) / len(pnls) if pnls else 0.0
            adverse = max((t[1] for d in order for t in per[d]), default=0.0)
            p = sign_flip_p([x - cost for x in pnls])
            print(f"{variant} | {cost:.0f} | {m['n']} | {m['pf']:.2f} | {m['exp']:.2f} | {m['total']:.0f} | "
                  f"{a['pf']:.2f} / {b['pf']:.2f} | {wins:.1%} | {drawdown:.0f} | {adverse:.0f} | {min(1.0, p * tests):.3f}")
        if variant == "final" and order:
            by_day = sorted((sum(t[0] for t in per[d]) for d in order), reverse=True)
            print(f"  (saída final, sem custo: total {sum(by_day):.0f}; sem os 5 melhores dias {sum(by_day[5:]):.0f}; {len(order)} pregões avaliados)")
    print("\nAprovação exigiria: >=100 operações, PF>1,3, expectância>0 após custos, PF>1 nas duas metades E p ajustado < 0,05.")


if __name__ == "__main__":
    main()
