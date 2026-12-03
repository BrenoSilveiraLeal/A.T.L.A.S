"""Reteste das hipóteses já fixadas (win_lab.py e win_noise_area.py) no histórico longo do WIN contínuo sem ajuste
(WIN$N, candles M5 do MT5). Pesquisa fora do app. SOMENTE LEITURA no MT5: symbol_select e copy_rates_from_pos.

Nenhuma regra ou parâmetro muda; só a granularidade (5 min), o que torna o stop na mesma barra mais pessimista para A/B.
O período anterior a 18/06/2026 nunca foi usado para escrever ou escolher essas hipóteses.

Uso: .venv-mt5/Scripts/python.exe scripts/research/win_long.py pasta/win_n_m5.csv   (exporta se o arquivo não existir)
"""
from __future__ import annotations

import csv
import datetime as dt
import os
import statistics
import sys
from collections import defaultdict

import win_lab
import win_noise_area
from win_lab import COSTS, metrics, sign_flip_p

MINUTES = 5
FRESH_END = dt.date(2026, 6, 18)  # primeiro pregão da amostra original


def export(path):
    import MetaTrader5 as mt5
    if not mt5.initialize():
        raise SystemExit(f"MT5 indisponível: {mt5.last_error()}")
    try:
        mt5.symbol_select("WIN$N", True)
        rates = mt5.copy_rates_from_pos("WIN$N", mt5.TIMEFRAME_M5, 0, 99000)
        if rates is None:
            raise SystemExit(f"Sem candles: {mt5.last_error()}")
    finally:
        mt5.shutdown()
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["time", "open", "high", "low", "close", "tick_volume", "real_volume"])
        for x in rates:
            w.writerow([int(x["time"]), float(x["open"]), float(x["high"]), float(x["low"]), float(x["close"]),
                        int(x["tick_volume"]), int(x["real_volume"])])


def expiry(year, month):
    """Vencimento do WIN: quarta-feira mais próxima do dia 15 dos meses pares."""
    mid = dt.date(year, month, 15)
    return min((mid + dt.timedelta(days=k) for k in range(-3, 4)), key=lambda d: (d.weekday() != 2, abs((d - mid).days)))


def contract(day):
    """Rótulo que muda na rolagem, para o fechamento anterior não atravessar contratos."""
    return sum(1 for y in range(2023, day.year + 1) for m in range(2, 13, 2) if expiry(y, m) <= day)


def load(path):
    days = defaultdict(list)
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            t = dt.datetime.fromtimestamp(int(r["time"]), dt.timezone.utc)
            m = t.hour * 60 + t.minute
            if m >= 540:
                v = int(r["real_volume"]) or int(r["tick_volume"]) or 1
                days[t.date()].append((m, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), v))
    today = dt.datetime.now().date()
    full = {d: sorted(b) for d, b in days.items() if d < today and len(b) >= 80}
    full.pop(min(full), None)  # o primeiro pregão pode vir cortado pelo limite de barras
    return full


def run(days):
    symbols = {d: contract(d) for d in days}
    order = sorted(days)
    out = {
        "A ORB": {d: win_lab.strat_a(days[d], MINUTES) for d in order},
        "B Reversão VWAP": {d: win_lab.strat_b(days[d]) for d in order},
        "C Continuação 10:30": {d: win_lab.strat_c(days[d], MINUTES) for d in order},
    }
    for variant in ("final", "base"):
        per = win_noise_area.simulate(days, symbols, variant, MINUTES)
        out[f"D Noise Area {variant}"] = {d: [t[0] for t in trades] for d, trades in per.items()}
    return out


def drawdown(pnls):
    equity = peak = worst = 0.0
    for p in pnls:
        equity += p
        peak = max(peak, equity)
        worst = max(worst, peak - equity)
    return worst


def report(title, results, keep, tests):
    print(f"\n=== {title}")
    print("hipótese | custo | n | PF | exp R$/op | total R$ | queda máx R$ | p ajustado | total por ano")
    for name, per in results.items():
        order = [d for d in sorted(per) if keep(d)]
        for cost in COSTS:
            net = [p - cost for d in order for p in per[d]]
            if not net:
                continue
            m = metrics([p for d in order for p in per[d]], cost)
            years = defaultdict(float)
            for d in order:
                years[d.year] += sum(p - cost for p in per[d])
            by_year = " ".join(f"{y}:{v:.0f}" for y, v in sorted(years.items()))
            p = min(1.0, sign_flip_p(net) * tests)
            print(f"{name} | {cost:.0f} | {m['n']} | {m['pf']:.2f} | {m['exp']:.2f} | {m['total']:.0f} | "
                  f"{drawdown(net):.0f} | {p:.3f} | {by_year}")


def main():
    path = sys.argv[1]
    if not os.path.exists(path):
        export(path)
    days = load(path)
    results = run(days)
    tests = len(results) * len(COSTS)
    fresh = sum(1 for d in days if d < FRESH_END)
    print(f"Pregões: {len(days)} ({min(days)} a {max(days)}); {fresh} anteriores a {FRESH_END}. Bonferroni: {tests} testes.")
    report("PERÍODO NUNCA USADO (antes de 18/06/2026)", results, lambda d: d < FRESH_END, tests)
    report("MESMA JANELA DO TESTE ORIGINAL, agora em M5 (conferência)", results, lambda d: d >= FRESH_END, tests)
    print("\nAprovação exigiria: PF>1,3, expectância>0 após custos, resultado consistente entre anos E p ajustado < 0,05.")


if __name__ == "__main__":
    main()
