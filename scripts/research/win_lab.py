"""Laboratório de hipóteses intradiárias do WIN (pesquisa, fora do app; sem MT5, sem banco, sem ordens).

Lê o CSV de `export_win_m1.py` e testa hipóteses com regras FIXADAS ANTES de ver o resultado, usando as mesmas
premissas conservadoras: 1 contrato, R$ 0,20/ponto, tick 5 pontos, 1 tick de slippage por lado, stop vale quando stop e
alvo caem na mesma barra (inclusive na barra da entrada), zera às 17:30.

Hipóteses (uma única parametrização cada; NADA é otimizado):
  A  ORB: rompe a faixa 09:00-09:14, stop no lado oposto (máx 250 pts), alvo 1,5R, até 12:00, máx 2/dia.
  B  Reversão no VWAP: das 10:00 às 16:30, quando |fechamento - VWAP| >= 2 sigma_vwap, entra contra (próxima abertura),
     stop 1 sigma_vwap além do ponto de entrada (máx 250 pts), alvo = VWAP, máx 3/dia.
  C  Continuação: às 10:30, se o fechamento está fora da faixa 09:00-10:00, entra a favor na próxima abertura,
     stop fixo de 250 pts, sai às 17:30, 1/dia.

Validação: fator de lucro por metade da amostra, teste de permutação por inversão de sinais (H0: expectância <= 0) e
correção de Bonferroni pelo número de hipóteses x custos testados (múltiplos testes).
Uso: python scripts/research/win_lab.py caminho/win_m1.csv
"""
from __future__ import annotations

import csv
import math
import random
import statistics
import sys
from collections import defaultdict
from datetime import datetime, timezone

POINT, TICK, SLIP = 0.20, 5, 5.0
FLAT = 17 * 60 + 30
COSTS = (0.0, 2.0, 4.0)
MAX_STOP = 250


def load(path):
    days = defaultdict(list)
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            t = datetime.fromtimestamp(int(r["time"]), timezone.utc)
            v = int(r["real_volume"]) or int(r["tick_volume"]) or 1
            days[t.date()].append((t.hour * 60 + t.minute, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), v))
    return {d: sorted(v) for d, v in days.items()}


def settle(side, entry, stop, target, bars_from, last_close):
    """Walk bars after the entry bar; returns pnl in R$ (before cost)."""
    for t, o, h, l, c, v in bars_from:
        hit_stop = (l <= stop) if side > 0 else (h >= stop)
        hit_tgt = target is not None and ((h >= target) if side > 0 else (l <= target))
        if hit_stop:
            return side * (stop - side * SLIP - entry) * POINT, t
        if hit_tgt:
            return side * (target - side * SLIP - entry) * POINT, t
        if t >= FLAT:
            return side * (c - side * SLIP - entry) * POINT, t
    return side * (last_close - side * SLIP - entry) * POINT, None


def same_bar_stop(side, stop, bar):
    return (bar[3] <= stop) if side > 0 else (bar[2] >= stop)


def strat_a(bars, minutes=1):
    rng = [b for b in bars if 540 <= b[0] < 555]
    if len(rng) < math.ceil(12 / minutes):
        return []
    hi, lo = max(b[2] for b in rng), min(b[3] for b in rng)
    out, i = [], 0
    while i < len(bars) and len(out) < 2:
        t, o, h, l, c, v = bars[i]
        i += 1
        if t < 555 or t >= 720:
            continue
        for side, trig in ((1, hi + TICK), (-1, lo - TICK)):
            if (side > 0 and h >= trig) or (side < 0 and l <= trig):
                entry = trig + side * SLIP
                risk = min(abs(entry - (lo if side > 0 else hi)), MAX_STOP)
                stop, target = entry - side * risk, entry + side * risk * 1.5
                if same_bar_stop(side, stop, bars[i - 1]):
                    out.append(side * (stop - side * SLIP - entry) * POINT)
                else:
                    pnl, tend = settle(side, entry, stop, target, bars[i:], bars[-1][4])
                    out.append(pnl)
                    while i < len(bars) and tend is not None and bars[i][0] <= tend:
                        i += 1
                    if tend is None:
                        i = len(bars)
                break
    return out


def strat_b(bars):
    out, pv, vv, pv2, i = [], 0.0, 0.0, 0.0, 0
    vwaps = []
    for t, o, h, l, c, v in bars:                      # cumulative VWAP and volume-weighted sigma from the open
        tp = (h + l + c) / 3
        pv += tp * v; vv += v; pv2 += tp * tp * v
        vw = pv / vv
        sig = math.sqrt(max(pv2 / vv - vw * vw, 0.0))
        vwaps.append((vw, sig))
    while i < len(bars) - 1 and len(out) < 3:
        t, o, h, l, c, v = bars[i]
        vw, sig = vwaps[i]
        i += 1
        if t < 600 or t >= 990 or sig <= 0 or abs(c - vw) < 2 * sig:
            continue
        side = -1 if c > vw else 1                     # fade the stretch; enter at the NEXT open
        nxt = bars[i]
        entry = nxt[1] + side * SLIP
        risk = min(max(sig, TICK), MAX_STOP)
        stop, target = entry - side * risk, vw
        if (side > 0 and target <= entry) or (side < 0 and target >= entry):
            continue
        if same_bar_stop(side, stop, nxt):
            out.append(side * (stop - side * SLIP - entry) * POINT); i += 1
            continue
        pnl, tend = settle(side, entry, stop, target, bars[i:], bars[-1][4])
        out.append(pnl)
        while i < len(bars) and tend is not None and bars[i][0] <= tend:
            i += 1
        if tend is None:
            break
    return out


def strat_c(bars, minutes=1):
    mark = 630 if minutes == 1 else 630 - minutes  # M1 mantém a definição original
    rng = [b for b in bars if 540 <= b[0] < 600]
    cut = [b for b in bars if b[0] == mark]
    if len(rng) < math.ceil(50 / minutes) or not cut:
        return []
    hi, lo = max(b[2] for b in rng), min(b[3] for b in rng)
    c = cut[0][4]
    if lo <= c <= hi:
        return []
    side = 1 if c > hi else -1
    after = [b for b in bars if b[0] > mark]
    if not after:
        return []
    entry = after[0][1] + side * SLIP
    stop = entry - side * MAX_STOP
    if same_bar_stop(side, stop, after[0]):
        return [side * (stop - side * SLIP - entry) * POINT]
    return [settle(side, entry, stop, None, after[1:], bars[-1][4])[0]]


def metrics(pnls, cost):
    net = [p - cost for p in pnls]
    n = len(net)
    gp, gl = sum(p for p in net if p > 0), -sum(p for p in net if p <= 0)
    return {"n": n, "pf": gp / gl if gl else float("inf"), "exp": statistics.fmean(net) if n else 0.0, "total": sum(net)}


def sign_flip_p(net, rounds=4000, seed=7):
    """P(mean >= observed) when each trade's sign is random (H0: no edge). One-sided."""
    if not net:
        return 1.0
    rnd, obs, n = random.Random(seed), sum(net), len(net)
    hits = sum(1 for _ in range(rounds) if sum(p if rnd.random() < 0.5 else -p for p in net) >= obs)
    return (hits + 1) / (rounds + 1)


def main():
    days = load(sys.argv[1])
    order = sorted(days)
    half = len(order) // 2
    strategies = {"A ORB": strat_a, "B Reversão VWAP": strat_b, "C Continuação 10:30": strat_c}
    tests = len(strategies) * len(COSTS)
    print(f"Pregões: {len(order)} ({order[0]} a {order[-1]}). Testes (hipóteses x custos): {tests}; Bonferroni: p_ajust = min(1, p x {tests}).\n")
    print("hipótese | custo | n | PF | exp R$/op | total R$ | PF 1ª / 2ª metade | p (sinal) | p ajustado")
    for name, fn in strategies.items():
        per = {d: fn(days[d]) for d in order}
        allp = [p for d in order for p in per[d]]
        a = [p for d in order[:half] for p in per[d]]
        b = [p for d in order[half:] for p in per[d]]
        for cost in COSTS:
            m, ma, mb = metrics(allp, cost), metrics(a, cost), metrics(b, cost)
            p = sign_flip_p([x - cost for x in allp])
            print(f"{name} | {cost:.0f} | {m['n']} | {m['pf']:.2f} | {m['exp']:.2f} | {m['total']:.0f} | {ma['pf']:.2f} / {mb['pf']:.2f} | {p:.3f} | {min(1.0, p * tests):.3f}")
    print("\nAprovação exigiria: >=100 operações, PF>1,3, expectância>0 após custos, PF>1 nas duas metades E p ajustado < 0,05.")


if __name__ == "__main__":
    main()
