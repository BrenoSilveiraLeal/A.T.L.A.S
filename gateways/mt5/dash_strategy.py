"""DASH day-trade rule "continuação das 10:30" (shadow-1030-v1) as a pure function, plus a backtest.

No MetaTrader import here: this file only reads candles. The live robot (`dash_trader.py`) and the
backtest CLI share the same rule, so what is tested is what would trade.

Rule (frozen 03/12/2026, see docs/daytrade/PESQUISA_ORB_WIN.md and docs/daytrade/ROBO_MT5.md):
  - range = high/low of the bars that OPEN from 09:00 to 09:59;
  - signal = close of the bar that CLOSES at 10:30; if it is outside the range, trade in its direction;
  - entry = open of the next bar (10:30), with adverse slippage; stop fixed at 250 points;
  - exit = close of the bar that closes at 17:35, or the stop; at most 1 trade per day, 1 contract.

Bars are tuples (minute_of_day_of_the_OPEN, open, high, low, close[, volume]) in B3 wall-clock time.
The MT5 terminal of Genial writes B3 time as if it were UTC, so `datetime.fromtimestamp(t, UTC)`
gives the B3 clock directly (same convention as scripts/research/win_long.py).
"""
from __future__ import annotations

import csv
import math
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Iterable, Sequence

POINT_VALUE = 0.20  # R$ per point per WIN contract (B3 specification)
TICK = 5.0  # points
RANGE_START, RANGE_END = 9 * 60, 10 * 60  # bars opening in [09:00, 10:00)
SIGNAL_CLOSE = 10 * 60 + 30  # the bar that closes at 10:30
FLAT_CLOSE = 17 * 60 + 35  # the bar that closes at 17:35
STOP_POINTS = 250.0


@dataclass(frozen=True)
class Signal:
    side: int  # +1 buy, -1 sell
    range_high: float
    range_low: float
    signal_close: float


@dataclass
class Trade:
    day: date | None
    side: int
    entry: float
    stop: float
    exit: float
    exit_reason: str  # STOP, STOP_GAP, STOP_ENTRY_BAR, FLAT, LAST_BAR
    contracts: int = 1

    @property
    def points(self) -> float:
        return self.side * (self.exit - self.entry)

    def gross(self) -> float:
        return self.points * POINT_VALUE * self.contracts


def bar_close(bar: Sequence[float], minutes: int) -> int:
    return int(bar[0]) + minutes


def signal(bars: Sequence[Sequence[float]], minutes: int = 1) -> Signal | None:
    """The 10:30 decision, using only CLOSED bars. None means no trade today."""
    window = [b for b in bars if RANGE_START <= b[0] < RANGE_END]
    if len(window) < math.ceil(50 / minutes):
        return None  # a thin or missing opening range invalidates the day
    cut = [b for b in bars if bar_close(b, minutes) == SIGNAL_CLOSE]
    if not cut:
        return None
    high, low, close = max(b[2] for b in window), min(b[3] for b in window), cut[0][4]
    if low <= close <= high:
        return None
    return Signal(1 if close > high else -1, high, low, close)


def stop_price(side: int, entry: float, stop_points: float = STOP_POINTS) -> float:
    raw = entry - side * stop_points
    # Round AWAY from the entry to a valid tick: the planned loss never exceeds stop_points.
    return (math.floor(raw / TICK) if side > 0 else math.ceil(raw / TICK)) * TICK


def simulate_day(bars: Sequence[Sequence[float]], minutes: int = 1, slippage_ticks: int = 1,
                 stop_points: float = STOP_POINTS, conservative_gaps: bool = True,
                 day: date | None = None) -> Trade | None:
    """One day of the rule on candles. Stop wins when stop and exit fall in the same bar.

    conservative_gaps=True fills a stop at the bar open when the market opened beyond the stop
    (a real stop cannot fill better than the price available). False reproduces win_lab.strat_c.
    """
    bars = sorted(bars, key=lambda b: b[0])
    sig = signal(bars, minutes)
    if sig is None:
        return None
    entry_bars = [b for b in bars if b[0] == SIGNAL_CLOSE]  # the bar opening right after the signal
    if not entry_bars:
        return None  # a missing 10:30 bar means no trade; no price is invented
    slip = slippage_ticks * TICK
    side = sig.side
    first = entry_bars[0]
    entry = first[1] + side * slip
    stop = entry - side * stop_points  # research rule: exact 250 points from the filled price
    later = [b for b in bars if b[0] > SIGNAL_CLOSE]

    def stopped(bar):
        return bar[3] <= stop if side > 0 else bar[2] >= stop

    if stopped(first):
        return Trade(day, side, entry, stop, stop - side * slip, "STOP_ENTRY_BAR")
    for bar in later:
        if stopped(bar):
            gapped = (bar[1] <= stop) if side > 0 else (bar[1] >= stop)
            if conservative_gaps and gapped:
                return Trade(day, side, entry, stop, bar[1] - side * slip, "STOP_GAP")
            return Trade(day, side, entry, stop, stop - side * slip, "STOP")
        if bar_close(bar, minutes) >= FLAT_CLOSE:
            return Trade(day, side, entry, stop, bar[4] - side * slip, "FLAT")
    last = later[-1] if later else first
    return Trade(day, side, entry, stop, last[4] - side * slip, "LAST_BAR")


# --------------------------------------------------------------------------- backtest

def load_csv(path: str) -> dict[date, list[tuple]]:
    """CSV from MT5 export (time,open,high,low,close,tick_volume,real_volume); time in MT5 server epoch."""
    days: dict[date, list[tuple]] = defaultdict(list)
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            t = datetime.fromtimestamp(int(row["time"]), timezone.utc)
            minute = t.hour * 60 + t.minute
            if minute >= RANGE_START:
                days[t.date()].append((minute, float(row["open"]), float(row["high"]), float(row["low"]), float(row["close"])))
    return {d: sorted(b) for d, b in days.items()}


def infer_minutes(days: dict[date, list[tuple]]) -> int:
    steps = [b[i + 1][0] - b[i][0] for b in days.values() for i in range(len(b) - 1)]
    steps = [s for s in steps if s > 0]
    return min(set(steps), key=steps.count) if steps else 1


@dataclass
class Report:
    cost: float
    trades: list[Trade] = field(default_factory=list)
    sessions: int = 0

    def net(self) -> list[float]:
        return [t.gross() - self.cost for t in self.trades]

    def summary(self) -> dict:
        net = self.net()
        gains, losses = sum(p for p in net if p > 0), -sum(p for p in net if p <= 0)
        equity = peak = drawdown = 0.0
        streak = worst_streak = 0
        for p in net:
            equity += p
            peak = max(peak, equity)
            drawdown = max(drawdown, peak - equity)
            streak = streak + 1 if p <= 0 else 0
            worst_streak = max(worst_streak, streak)
        by_year: dict[int, float] = defaultdict(float)
        for t, p in zip(self.trades, net):
            if t.day:
                by_year[t.day.year] += p
        return {
            "sessions": self.sessions, "trades": len(net), "cost": self.cost,
            "win_rate": (sum(1 for p in net if p > 0) / len(net)) if net else 0.0,
            "profit_factor": (gains / losses) if losses else (math.inf if gains else 0.0),
            "expectancy": (sum(net) / len(net)) if net else 0.0,
            "total": sum(net), "max_drawdown": drawdown, "worst_losing_streak": worst_streak,
            "worst_trade": min(net) if net else 0.0, "best_trade": max(net) if net else 0.0,
            "by_year": dict(sorted(by_year.items())),
            "without_best_10_days": sum(sorted(net)[:-10]) if len(net) > 10 else None,
        }


def backtest(days: dict[date, list[tuple]], cost: float, minutes: int | None = None, slippage_ticks: int = 1,
             conservative_gaps: bool = True, min_minutes: int = 400) -> Report:
    minutes = minutes or infer_minutes(days)
    report = Report(cost)
    for day in sorted(days):
        bars = days[day]
        if len(bars) * minutes < min_minutes:
            continue  # partial sessions (holidays, early closes, cut exports) are left out
        report.sessions += 1
        trade = simulate_day(bars, minutes, slippage_ticks, conservative_gaps=conservative_gaps, day=day)
        if trade:
            report.trades.append(trade)
    return report


def format_report(summary: dict) -> str:
    pf = summary["profit_factor"]
    lines = [
        f"Custo ida+volta por operação: R$ {summary['cost']:.2f}",
        f"Pregões completos: {summary['sessions']} | operações: {summary['trades']} | acerto: {summary['win_rate']:.0%}",
        f"Fator de lucro: {'∞' if pf == math.inf else f'{pf:.2f}'} | média por operação: R$ {summary['expectancy']:.2f}",
        f"Resultado total: R$ {summary['total']:.2f} | pior queda acumulada: R$ {summary['max_drawdown']:.2f}",
        f"Pior operação: R$ {summary['worst_trade']:.2f} | maior sequência de perdas: {summary['worst_losing_streak']}",
        "Por ano: " + (", ".join(f"{y}: R$ {v:.0f}" for y, v in summary["by_year"].items()) or "-"),
    ]
    if summary["without_best_10_days"] is not None:
        lines.append(f"Sem os 10 melhores dias: R$ {summary['without_best_10_days']:.2f}")
    return "\n".join(lines)


def trades_from(days: Iterable[tuple[date, list[tuple]]], minutes: int) -> list[Trade]:
    return [t for d, b in days if (t := simulate_day(b, minutes, day=d))]
