"""Pesquisa (fora do app): o rompimento da faixa inicial (ORB) do WIN se paga depois dos custos?

Lê um CSV de candles M1 do WIN exportado do MT5 (colunas: time,open,high,low,close,tick_volume,real_volume,symbol;
`time` = relógio do servidor MT5, que já é horário de Brasília) e testa UMA regra pré-declarada, sem otimizar nada.
Não escreve em banco, não envia ordens, não importa MetaTrader5.

Regras (fixadas ANTES de olhar o resultado):
- faixa = máxima/mínima dos candles 09:00-09:14; entra no rompimento (máxima+1 tick / mínima-1 tick) até 12:00;
- stop no lado oposto da faixa (limitado a 250 pontos); alvo 1,5R; zera às 17:30; no máximo 2 operações por dia;
- se stop e alvo caem na mesma barra, vale o STOP (inclusive na barra da entrada); slippage adverso de 1 tick por lado;
- 1 contrato; ponto do WIN = R$ 0,20; tick = 5 pontos.
Custos de corretagem/emolumentos NÃO estão confirmados (nota da Genial): a tabela mostra uma grade de custo por
contrato (ida e volta) só como sensibilidade, não como premissa.

Uso: python scripts/research/win_orb_check.py caminho/win_m1.csv
"""
from __future__ import annotations

import csv
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timezone

POINT, TICK, SLIP_TICKS = 0.20, 5, 1
RANGE_END, LAST_ENTRY, FLAT = (9, 15), (12, 0), (17, 30)
MAX_STOP_PTS, TARGET_R, MAX_TRADES = 250, 1.5, 2


def load(path):
    days = defaultdict(list)
    with open(path, newline="") as f:
        for row in csv.DictReader(f):
            t = datetime.fromtimestamp(int(row["time"]), timezone.utc)
            days[t.date()].append((t.hour * 60 + t.minute, float(row["open"]), float(row["high"]), float(row["low"]), float(row["close"])))
    return {d: sorted(v) for d, v in days.items()}


def minutes(hm):
    return hm[0] * 60 + hm[1]


def run_day(bars):
    rng = [b for b in bars if 9 * 60 <= b[0] < minutes(RANGE_END)]
    if len(rng) < 12:
        return []
    hi, lo = max(b[2] for b in rng), min(b[3] for b in rng)
    trades, pos = [], None
    slip = SLIP_TICKS * TICK
    for t, o, h, l, c in bars:
        if t < minutes(RANGE_END):
            continue
        if pos:
            side, entry, stop, target = pos
            hit_stop = (l <= stop) if side > 0 else (h >= stop)
            hit_tgt = (h >= target) if side > 0 else (l <= target)
            if hit_stop:                                   # stop first when both fall in the same bar
                trades.append((side * (stop - side * slip - entry)) * POINT); pos = None
            elif hit_tgt:
                trades.append((side * (target - side * slip - entry)) * POINT); pos = None
            elif t >= minutes(FLAT):
                trades.append((side * (c - side * slip - entry)) * POINT); pos = None
            if pos is None and len(trades) >= MAX_TRADES:
                break
            continue
        if t >= minutes(LAST_ENTRY) or len(trades) >= MAX_TRADES:
            continue
        for side, trigger in ((1, hi + TICK), (-1, lo - TICK)):
            if (side > 0 and h >= trigger) or (side < 0 and l <= trigger):
                entry = trigger + side * slip
                risk = min(abs(entry - (lo if side > 0 else hi)), MAX_STOP_PTS)
                pos = (side, entry, entry - side * risk, entry + side * risk * TARGET_R)
                # same bar as the entry: the order of high/low is unknown, so if the stop price was touched assume it was hit
                if (l <= pos[2]) if side > 0 else (h >= pos[2]):
                    trades.append((side * (pos[2] - side * slip - entry)) * POINT); pos = None
                break
    if pos:                                                # still open at the end of data: close at last bar
        side, entry, _, _ = pos
        trades.append((side * (bars[-1][4] - side * slip - entry)) * POINT)
    return trades


def stats(pnls, cost):
    n = len(pnls)
    if not n:
        return None
    net = [p - cost for p in pnls]
    wins, losses = [p for p in net if p > 0], [p for p in net if p <= 0]
    gp, gl = sum(wins), -sum(losses)
    peak = eq = dd = 0.0
    for p in net:
        eq += p; peak = max(peak, eq); dd = max(dd, peak - eq)
    return {"n": n, "win%": 100 * len(wins) / n, "pf": gp / gl if gl else float("inf"), "exp": statistics.fmean(net),
            "total": sum(net), "dd": dd}


def main():
    days = load(sys.argv[1])
    per_day = {d: run_day(b) for d, b in sorted(days.items())}
    all_pnl = [p for v in per_day.values() for p in v]
    ordered = [d for d in sorted(per_day)]
    half = len(ordered) // 2
    first = [p for d in ordered[:half] for p in per_day[d]]
    second = [p for d in ordered[half:] for p in per_day[d]]
    print(f"Pregões: {len(ordered)} ({ordered[0]} a {ordered[-1]}), operações: {len(all_pnl)}\n")
    print("custo ida+volta R$ | n | acerto% | fator de lucro | expectância R$/op | total R$ | drawdown R$ | PF 1ª metade | PF 2ª metade")
    for cost in (0.0, 1.0, 2.0, 4.0):
        s, a, b = stats(all_pnl, cost), stats(first, cost), stats(second, cost)
        print(f"{cost:>17.2f} | {s['n']} | {s['win%']:.1f} | {s['pf']:.2f} | {s['exp']:.2f} | {s['total']:.2f} | {s['dd']:.2f} | {a['pf']:.2f} | {b['pf']:.2f}")
    print("\nCritério pré-declarado de aprovação (README do repositório de referência): >=100 operações, PF>1,3 e expectância>0 após custos,")
    print("estável nas duas metades. Observação: o custo 0,00 já inclui 1 tick de slippage por lado; corretagem real pode ser maior.")


if __name__ == "__main__":
    main()
