"""DASH day-trade robot for the Genial MetaTrader 5 DAY TRADE environment (WIN, rule shadow-1030-v1).

Modes (DASH_TRADER_MODE in .env.local; default "observe"):
  observe  reads live candles and records what the rule WOULD do (paper). Never sends orders.
  live     sends at most one market order per day with a broker stop, and zeroes by 17:35.
           Accepted only when every gate in `live_blockers` passes (account identity, real BRL
           netting account, cost from the broker note, paper record, capital buffer, loss caps).

Commands:
  python dash_trader.py status              prints the gates (no orders)
  python dash_trader.py run                 runs today's session until the market closes
  python dash_trader.py backtest FILE.csv   backtest on an MT5 export (no MT5 needed)
  python dash_trader.py export FILE.csv     exports WIN$N M5 candles from the terminal (read only)
  python dash_trader.py report              summary of the recorded days and trades (no MT5 needed)

Stop everything: create the file %LOCALAPPDATA%/Atlas/dash-trader/STOP (the robot closes its
position and exits). A HALT file is written by the robot itself when the broker state is unclear;
it blocks new entries until the owner checks the account and deletes it.

Nothing here touches the dividend office (ATLAS bridge, port 8785): different terminal, different
account check, different magic number, and only the configured WIN symbol is ever traded.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Callable

import dash_strategy as rule

ROOT = Path(__file__).resolve().parents[2]
UTC = timezone.utc
B3 = timezone(timedelta(hours=-3))  # Brazil has had no daylight saving time since 2019
DASH_MAGIC = 1_094_610_030  # distinct from the ATLAS bridge (gateway.MAGIC)
COMMENT = "atlas-dash-1030"
RETCODE_DONE, RETCODE_DONE_PARTIAL = 10009, 10010
SYMBOL_FILLING_FOK, SYMBOL_FILLING_IOC = 1, 2
ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2
LOG = logging.getLogger("dash_trader")


# --------------------------------------------------------------------------- configuration

def load_env() -> None:
    path = ROOT / ".env.local"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


def hhmm(text: str) -> int:
    hours, minutes = text.split(":")
    return int(hours) * 60 + int(minutes)


@dataclass
class Settings:
    mode: str = "observe"
    contracts: int = 1
    stop_points: float = 250.0
    slippage_ticks: int = 1
    max_trades_per_day: int = 1
    max_loss_per_trade: float = 60.0
    max_loss_per_day: float = 60.0
    max_loss_per_month: float = 300.0
    loss_buffer_trades: int = 15
    entry_deadline: int = hhmm("10:35")
    flat_at: int = hhmm("17:35")
    hard_flat_at: int = hhmm("17:50")
    min_paper_trades: int = 20
    cost_per_round_trip: float | None = None
    cost_source: str | None = None
    login: str | None = None
    server: str | None = None
    terminal_path: str | None = None
    live_confirm: str | None = None
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Atlas" / "dash-trader")

    @classmethod
    def load(cls, path: Path | None = None, env: dict | None = None) -> "Settings":
        env = os.environ if env is None else env
        raw = json.loads((path or ROOT / "config" / "dash-trader.json").read_text(encoding="utf-8"))
        s = cls(
            mode=env.get("DASH_TRADER_MODE", "observe").strip().lower(),
            contracts=int(raw["contracts"]), stop_points=float(raw["stopPoints"]),
            slippage_ticks=int(raw["slippageTicks"]), max_trades_per_day=int(raw["maxTradesPerDay"]),
            max_loss_per_trade=float(raw["maxLossPerTradeBRL"]), max_loss_per_day=float(raw["maxLossPerDayBRL"]),
            max_loss_per_month=float(raw["maxLossPerMonthBRL"]), loss_buffer_trades=int(raw["lossBufferTrades"]),
            entry_deadline=hhmm(raw["entryDeadline"]), flat_at=hhmm(raw["flatAt"]), hard_flat_at=hhmm(raw["hardFlatAt"]),
            min_paper_trades=int(raw["minPaperTrades"]),
            cost_per_round_trip=None if raw.get("costPerRoundTripBRL") is None else float(raw["costPerRoundTripBRL"]),
            cost_source=raw.get("costSource"),
            login=env.get("DASH_MT5_LOGIN") or None, server=env.get("DASH_MT5_SERVER") or None,
            terminal_path=env.get("DASH_MT5_TERMINAL") or None, live_confirm=env.get("DASH_TRADER_LIVE_CONFIRM") or None,
        )
        if env.get("DASH_TRADER_DATA_DIR"):
            s.data_dir = Path(env["DASH_TRADER_DATA_DIR"])
        s.validate()
        return s

    def validate(self) -> None:
        if self.mode not in ("observe", "live"):
            raise SystemExit(f"DASH_TRADER_MODE inválido: {self.mode!r} (use observe ou live)")
        if self.contracts < 1 or self.max_trades_per_day != 1:
            raise SystemExit("A regra 10:30 foi testada com 1 contrato e 1 operação por dia; não altere sem novo teste.")
        if not (rule.SIGNAL_CLOSE < self.entry_deadline < self.flat_at < self.hard_flat_at <= hhmm("18:00")):
            raise SystemExit("Horários inválidos: 10:30 < entryDeadline < flatAt < hardFlatAt <= 18:00.")

    def planned_loss(self) -> float:
        """Loss if the stop fills exactly: stop + slippage on both fills + costs."""
        points = self.stop_points + 2 * self.slippage_ticks * rule.TICK
        return points * rule.POINT_VALUE * self.contracts + (self.cost_per_round_trip or 0.0) * self.contracts


def instrument(today: date) -> tuple[str, str | None]:
    """Today's WIN contract from config/daytrade.json (same rule as dash_collector.instrument)."""
    config = json.loads((ROOT / "config" / "daytrade.json").read_text(encoding="utf-8"))
    for item in config["instruments"]:
        if item.get("id") == "WIN" and item.get("enabled") and item.get("verified") and item.get("symbol"):
            rollover = item.get("rollover")
            if rollover and today.isoformat() >= rollover["from"]:
                return rollover["symbol"], rollover.get("expiresOn")
            return item["symbol"], item.get("expiresOn")
    raise SystemExit("Nenhum contrato WIN habilitado e verificado em config/daytrade.json.")


# --------------------------------------------------------------------------- local records

class Store:
    """Per-day state and an append-only journal of paper/live trades, outside Git."""

    def __init__(self, folder: Path):
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)
        self.journal = folder / "trades.jsonl"

    def state_path(self, day: date) -> Path:
        return self.folder / f"state-{day.isoformat()}.json"

    def load_state(self, day: date) -> dict:
        path = self.state_path(day)
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
        return {"day": day.isoformat(), "decided": False, "position": None, "closed": False, "notes": []}

    def save_state(self, state: dict) -> None:
        path = self.state_path(date.fromisoformat(state["day"]))
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, path)

    def record(self, entry: dict) -> None:
        with self.journal.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def entries(self) -> list[dict]:
        if not self.journal.exists():
            return []
        return [json.loads(line) for line in self.journal.read_text(encoding="utf-8").splitlines() if line.strip()]

    def paper_trades(self) -> int:
        return sum(1 for e in self.entries() if e.get("kind") == "paper" and e.get("event") == "exit")

    def realized(self, kind: str, since: date, until: date | None = None) -> float:
        total = 0.0
        for e in self.entries():
            if e.get("kind") == kind and e.get("event") == "exit":
                d = date.fromisoformat(e["day"])
                if d >= since and (until is None or d <= until):
                    total += float(e.get("net", 0.0))
        return total

    @property
    def days_file(self) -> Path:
        return self.folder / "dias.jsonl"

    def save_bars(self, day: date, symbol: str, bars: list[tuple]) -> Path:
        folder = self.folder / "candles"
        folder.mkdir(exist_ok=True)
        path = folder / f"{day.isoformat()}-{symbol}-M1.csv"
        base = datetime(day.year, day.month, day.day, tzinfo=UTC)
        with path.open("w", encoding="utf-8", newline="") as handle:
            handle.write("time,open,high,low,close,tick_volume,real_volume\n")
            for m, o, h, l, c in bars:
                handle.write(f"{int((base + timedelta(minutes=m)).timestamp())},{o},{h},{l},{c},1,1\n")
        return path

    @property
    def stop_file(self) -> Path:
        return self.folder / "STOP"

    @property
    def halt_file(self) -> Path:
        return self.folder / "HALT"

    def halt(self, reason: str) -> None:
        if not self.halt_file.exists():
            self.halt_file.write_text(json.dumps({"reason": reason, "at": datetime.now(UTC).isoformat()}), encoding="utf-8")
        LOG.error("HALT: %s (apague %s só depois de conferir a conta)", reason, self.halt_file)


# --------------------------------------------------------------------------- weekly self-check

# Worst values seen in the 2023 to 06/2026 history (docs/daytrade/PESQUISA_ORB_WIN.md, cost R$ 2).
HISTORY = {"profit_factor": 1.31, "expectancy": 12.0, "max_drawdown": 1335.0, "worst_losing_streak": 13}


def review_text(store: Store, cost: float = 2.0) -> tuple[str, bool]:
    """Compares the days recorded so far with the history. Returns (text, below_history)."""
    days = [json.loads(line) for line in store.days_file.read_text(encoding="utf-8").splitlines()
            if line.strip()] if store.days_file.exists() else []
    net = [float(d["net"]) for d in days if d.get("side")]
    if not days:
        return "Revisão: nenhum pregão guardado ainda.", False
    equity = peak = drawdown = 0.0
    streak = worst = 0
    for p in net:
        equity += p
        peak = max(peak, equity)
        drawdown = max(drawdown, peak - equity)
        streak = streak + 1 if p <= 0 else 0
        worst = max(worst, streak)
    gains, losses = sum(p for p in net if p > 0), -sum(p for p in net if p <= 0)
    pf = gains / losses if losses else (float("inf") if gains else 0.0)
    below = drawdown > HISTORY["max_drawdown"] or worst > HISTORY["worst_losing_streak"]
    lines = [
        f"Revisão: {len(days)} pregões guardados, {len(net)} com operação (a regra), total R$ {sum(net):.2f}",
        f"  fator de lucro {pf:.2f} (histórico {HISTORY['profit_factor']:.2f}) | pior queda R$ {drawdown:.2f} "
        f"(histórico R$ {HISTORY['max_drawdown']:.0f}) | perdas seguidas {worst} (histórico {HISTORY['worst_losing_streak']})",
    ]
    if below:
        lines.append("  ALERTA: pior que o pior momento do histórico. Dinheiro real pausado (arquivo HALT).")
    elif len(net) < 20:
        lines.append(f"  Ainda é cedo: {len(net)} de 20 operações para comparar com o histórico.")
    else:
        lines.append("  Dentro do que o histórico mostrou.")
    return "\n".join(lines), below


# --------------------------------------------------------------------------- the robot

def get(value: Any, name: str) -> Any:
    return value.get(name) if isinstance(value, dict) else getattr(value, name, None)


class Robot:
    def __init__(self, api: Any, settings: Settings, store: Store, now: Callable[[], datetime] | None = None):
        self.api, self.s, self.store = api, settings, store
        self.now = now or (lambda: datetime.now(UTC).astimezone(B3))
        self.symbol: str | None = None
        self.expires_on: str | None = None

    # ---- terminal reads
    def account(self) -> Any:
        info = self.api.account_info()
        if info is None:
            raise RuntimeError("TERMINAL_UNAVAILABLE")
        return info

    def identity_blockers(self, info: Any) -> list[str]:
        out = []
        if not self.s.login or not self.s.server:
            out.append("Defina DASH_MT5_LOGIN e DASH_MT5_SERVER (conta Day Trade da Genial) no .env.local")
        elif str(get(info, "login")) != self.s.login or get(info, "server") != self.s.server:
            out.append("O terminal aberto não é a conta Day Trade configurada (login/servidor diferentes)")
        if get(info, "currency") != "BRL":
            out.append("A conta não é em BRL")
        if get(info, "margin_mode") == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING:
            out.append("Conta hedging não suportada")
        return out

    def bars_today(self, today: date, minute_now: int) -> list[tuple]:
        rates = self.api.copy_rates_from_pos(self.symbol, self.api.TIMEFRAME_M1, 0, 700)
        if rates is None:
            return []
        out = []
        for r in rates:
            t = datetime.fromtimestamp(int(r["time"]), UTC)  # MT5 server writes B3 time as UTC
            minute = t.hour * 60 + t.minute
            if t.date() == today and minute + 1 <= minute_now:  # closed bars only
                out.append((minute, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])))
        return sorted(out)

    def forming_open(self, today: date, minute: int) -> float | None:
        rates = self.api.copy_rates_from_pos(self.symbol, self.api.TIMEFRAME_M1, 0, 5)
        for r in rates if rates is not None else []:
            t = datetime.fromtimestamp(int(r["time"]), UTC)
            if t.date() == today and t.hour * 60 + t.minute == minute:
                return float(r["open"])
        return None

    def margin_per_contract(self, side: int, price: float) -> float | None:
        order_type = self.api.ORDER_TYPE_BUY if side > 0 else self.api.ORDER_TYPE_SELL
        try:
            value = self.api.order_calc_margin(order_type, self.symbol, 1.0, price)
        except Exception:  # pragma: no cover - terminal specific
            value = None
        return None if value is None else float(value)

    def our_position(self) -> Any | None:
        rows = self.api.positions_get(symbol=self.symbol) or ()
        ours = [p for p in rows if get(p, "magic") == DASH_MAGIC]
        others = [p for p in rows if get(p, "magic") != DASH_MAGIC]
        if others:
            raise RuntimeError("FOREIGN_POSITION_ON_SYMBOL")
        if len(ours) > 1:
            raise RuntimeError("MORE_THAN_ONE_POSITION")
        return ours[0] if ours else None

    # ---- gates
    def live_blockers(self, info: Any, side: int, price: float, today: date) -> list[str]:
        s, out = self.s, []
        out += self.identity_blockers(info)
        if get(info, "trade_mode") != self.api.ACCOUNT_TRADE_MODE_REAL:
            out.append("A conta não é REAL (a Genial não oferece demo no MT5; use o modo observe para simular)")
        if not get(info, "trade_allowed") or not get(info, "trade_expert"):
            out.append("Negociação/algoritmos desligados no terminal (botão Algo Trading)")
        if s.live_confirm != f"{s.login}:{s.server}":
            out.append("Falta DASH_TRADER_LIVE_CONFIRM=<login>:<servidor> no .env.local (confirmação explícita sua)")
        if s.cost_per_round_trip is None or not s.cost_source:
            out.append("Preencha costPerRoundTripBRL e costSource em config/dash-trader.json com a sua nota da Genial")
        paper = self.store.paper_trades()
        if paper < s.min_paper_trades:
            out.append(f"Só {paper} operações no modo observe; o mínimo é {s.min_paper_trades}")
        if s.planned_loss() > s.max_loss_per_trade:
            out.append(f"Perda planejada R$ {s.planned_loss():.2f} passa do limite por operação R$ {s.max_loss_per_trade:.2f}")
        day_loss = -min(0.0, self.store.realized("live", today, today))
        if day_loss + s.planned_loss() > s.max_loss_per_day:
            out.append("Limite de perda do dia atingido")
        month_loss = -min(0.0, self.store.realized("live", today.replace(day=1), today))
        if month_loss + s.planned_loss() > s.max_loss_per_month:
            out.append("Limite de perda do mês atingido")
        margin = self.margin_per_contract(side, price)
        equity = float(get(info, "equity") or 0.0)
        free = float(get(info, "margin_free") or 0.0)
        if margin is None or margin <= 0:
            out.append("O terminal não informou a margem do contrato (confira se é a conta Day Trade)")
        else:
            needed = margin * s.contracts + s.loss_buffer_trades * s.planned_loss()
            if equity < needed:
                out.append(f"Capital insuficiente: patrimônio R$ {equity:.2f}, mínimo R$ {needed:.2f} "
                           f"(margem R$ {margin * s.contracts:.2f} + {s.loss_buffer_trades} stops de R$ {s.planned_loss():.2f})")
            if free < margin * s.contracts:
                out.append("Margem livre insuficiente")
        if self.store.halt_file.exists():
            out.append("Existe um arquivo HALT: confira a conta e apague-o")
        if self.expires_on and today.isoformat() >= self.expires_on:
            out.append(f"{self.symbol} vence hoje ou já venceu: atualize config/daytrade.json")
        return out

    # ---- orders (live only)
    def _filling(self, info: Any) -> int:
        mode = get(info, "filling_mode") or 0
        if mode & SYMBOL_FILLING_IOC:
            return self.api.ORDER_FILLING_IOC
        if mode & SYMBOL_FILLING_FOK:
            return self.api.ORDER_FILLING_FOK
        return self.api.ORDER_FILLING_RETURN

    def _deal(self, side: int, volume: float, sl: float | None = None, position: int | None = None) -> Any:
        info = self.api.symbol_info(self.symbol)
        tick = self.api.symbol_info_tick(self.symbol)
        if info is None or tick is None:
            raise RuntimeError("SYMBOL_UNAVAILABLE")
        price = float(get(tick, "ask") if side > 0 else get(tick, "bid"))
        point = float(get(info, "point") or 1.0)
        request = {
            "action": self.api.TRADE_ACTION_DEAL, "symbol": self.symbol, "volume": float(volume),
            "type": self.api.ORDER_TYPE_BUY if side > 0 else self.api.ORDER_TYPE_SELL, "price": price,
            "deviation": int(round(4 * rule.TICK / point)), "magic": DASH_MAGIC, "comment": COMMENT,
            "type_time": self.api.ORDER_TIME_DAY, "type_filling": self._filling(info),
        }
        if sl is not None:
            request["sl"] = float(sl)
        if position is not None:
            request["position"] = int(position)
        result = self.api.order_send(request)
        LOG.info("order_send %s -> %s", {k: v for k, v in request.items() if k != "magic"}, result)
        return result

    def open_live(self, side: int, today: date, state: dict) -> None:
        tick = self.api.symbol_info_tick(self.symbol)
        reference = float(get(tick, "ask") if side > 0 else get(tick, "bid"))
        sl = rule.stop_price(side, reference, self.s.stop_points)
        state["decided"] = True  # never retry an entry, whatever happens next
        self.store.save_state(state)
        result = self._deal(side, self.s.contracts, sl=sl)
        if result is None or get(result, "retcode") not in (RETCODE_DONE, RETCODE_DONE_PARTIAL):
            if self.our_position() is not None:
                self.store.halt("ORDER_RESULT_UNCLEAR_BUT_POSITION_EXISTS")
            state["notes"].append(f"Entrada recusada pela corretora: {get(result, 'retcode')} {get(result, 'comment')}")
            self.store.save_state(state)
            return
        position = self.our_position()
        if position is None:
            self.store.halt("FILLED_BUT_NO_POSITION")
            return
        entry = float(get(position, "price_open"))
        sl = rule.stop_price(side, entry, self.s.stop_points)
        if not get(position, "sl"):
            fix = self.api.order_send({"action": self.api.TRADE_ACTION_SLTP, "symbol": self.symbol,
                                       "position": int(get(position, "ticket")), "sl": float(sl), "tp": 0.0})
            if fix is None or get(fix, "retcode") != RETCODE_DONE:
                LOG.error("Stop não aceito pela corretora; zerando a posição agora")
                self.close_live(state, today, "STOP_NOT_ACCEPTED")
                self.store.halt("BROKER_STOP_NOT_ACCEPTED")
                return
        state["position"] = {"side": side, "entry": entry, "stop": sl, "ticket": int(get(position, "ticket")),
                             "volume": float(get(position, "volume"))}
        self.store.record({"kind": "live", "event": "entry", "day": today.isoformat(), "symbol": self.symbol,
                           "side": side, "entry": entry, "stop": sl})
        self.store.save_state(state)

    def close_live(self, state: dict, today: date, reason: str) -> None:
        position = self.our_position()
        if position is not None:
            side = 1 if get(position, "type") == self.api.POSITION_TYPE_BUY else -1
            result = self._deal(-side, float(get(position, "volume")), position=int(get(position, "ticket")))
            if result is None or get(result, "retcode") not in (RETCODE_DONE, RETCODE_DONE_PARTIAL) or self.our_position():
                self.store.halt(f"CLOSE_FAILED_{reason}")
                return
        self.finish_live(state, today, reason)

    def finish_live(self, state: dict, today: date, reason: str) -> None:
        pos = state.get("position")
        if not pos or state.get("closed"):
            return
        start = datetime(today.year, today.month, today.day, tzinfo=UTC)
        deals = self.api.history_deals_get(start, start + timedelta(days=1), group=self.symbol) or ()
        gross = sum(float(get(d, "profit") or 0.0) for d in deals if get(d, "magic") == DASH_MAGIC)
        fees = sum(float(get(d, "commission") or 0.0) + float(get(d, "fee") or 0.0) for d in deals if get(d, "magic") == DASH_MAGIC)
        net = gross + fees  # MT5 reports costs as negative numbers
        state["closed"] = True
        self.store.record({"kind": "live", "event": "exit", "day": today.isoformat(), "symbol": self.symbol,
                           "side": pos["side"], "entry": pos["entry"], "reason": reason, "gross": gross, "net": net})
        self.store.save_state(state)
        LOG.info("Dia encerrado (%s): resultado líquido R$ %.2f (antes do IR)", reason, net)

    # ---- end of day: keep the candles and what the rule did, then self-check
    def archive_day(self, today: date, state: dict) -> None:
        bars = self.bars_today(today, 24 * 60)
        if not bars:
            state["archived"] = True  # holiday or no data: nothing to keep
            self.store.save_state(state)
            return
        self.store.save_bars(today, self.symbol, bars)
        sig = rule.signal(bars, 1)
        trade = rule.simulate_day(bars, 1, self.s.slippage_ticks, self.s.stop_points, day=today)
        cost = self.s.cost_per_round_trip if self.s.cost_per_round_trip is not None else 2.0
        window = [b for b in bars if rule.RANGE_START <= b[0] < rule.RANGE_END]
        entry = {"day": today.isoformat(), "symbol": self.symbol, "bars": len(bars),
                 "range_high": max((b[2] for b in window), default=None), "range_low": min((b[3] for b in window), default=None),
                 "signal_close": sig.signal_close if sig else None, "side": trade.side if trade else 0,
                 "exit_reason": trade.exit_reason if trade else None,
                 "net": (trade.gross() - cost * self.s.contracts) if trade else 0.0, "cost_assumed": cost}
        with self.store.days_file.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")
        state["archived"] = True
        self.store.save_state(state)
        text, below = review_text(self.store, cost)
        (self.store.folder / "revisao.txt").write_text(text, encoding="utf-8")
        LOG.info(text)
        if below:
            self.store.halt("REVIEW_BELOW_HISTORY")

    # ---- one pass of the loop
    def step(self) -> str:
        now = self.now()
        today, minute = now.date(), now.hour * 60 + now.minute
        if self.symbol is None:
            self.symbol, self.expires_on = instrument(today)
            self.api.symbol_select(self.symbol, True)
        state = self.store.load_state(today)
        live = self.s.mode == "live"

        if self.store.stop_file.exists():
            if live and state.get("position") and not state.get("closed"):
                self.close_live(state, today, "STOP_FILE")
            return "STOPPED"

        if minute >= self.s.hard_flat_at and not state.get("archived"):
            if live and state.get("position") and not state.get("closed"):
                self.close_live(state, today, "HARD_FLAT")
            if not live and state.get("position") and not state.get("closed"):
                pass  # the paper exit below records it first
            else:
                self.archive_day(today, state)
                return "ARCHIVED"

        if live and state.get("position") and not state.get("closed"):
            position = self.our_position()
            if position is None:
                self.finish_live(state, today, "BROKER_STOP")
                return "CLOSED"
            pos = state["position"]
            tick = self.api.symbol_info_tick(self.symbol)
            price = float(get(tick, "bid") if pos["side"] > 0 else get(tick, "ask"))
            if pos["side"] * (price - pos["stop"]) <= 0:  # backup in case the broker stop did not trigger
                self.close_live(state, today, "SOFTWARE_STOP")
                return "CLOSED"
            if minute >= self.s.flat_at:
                self.close_live(state, today, "FLAT")
                return "CLOSED"
            return "IN_POSITION"

        if not live and state.get("position") and not state.get("closed"):
            bars = self.bars_today(today, minute)
            trade = rule.simulate_day(bars, 1, self.s.slippage_ticks, self.s.stop_points, day=today)
            if trade and (trade.exit_reason != "LAST_BAR" or minute >= self.s.hard_flat_at):
                cost = self.s.cost_per_round_trip if self.s.cost_per_round_trip is not None else 2.0
                net = trade.gross() - cost * self.s.contracts
                state["closed"] = True
                self.store.record({"kind": "paper", "event": "exit", "day": today.isoformat(), "symbol": self.symbol,
                                   "side": trade.side, "entry": trade.entry, "exit": trade.exit, "reason": trade.exit_reason,
                                   "gross": trade.gross(), "net": net, "cost_assumed": cost})
                self.store.save_state(state)
                LOG.info("[observe] saída %s: R$ %.2f líquido (custo suposto R$ %.2f)", trade.exit_reason, net, cost)
                return "CLOSED"
            if trade is None and minute >= self.s.hard_flat_at:
                state["closed"] = True  # a missing 10:30 bar invalidates the paper day; it does not count
                state["notes"].append("Dados incompletos (sem o candle das 10:30); operação paper descartada")
                self.store.save_state(state)
                return "CLOSED"
            return "IN_POSITION"

        if state.get("decided") or minute < rule.SIGNAL_CLOSE:
            return "WAITING" if not state.get("decided") else "DONE_FOR_TODAY"
        if minute >= self.s.entry_deadline:
            state.update(decided=True)
            state["notes"].append("Robô ligado depois do horário de entrada; sem operação hoje")
            self.store.save_state(state)
            return "DONE_FOR_TODAY"

        bars = self.bars_today(today, minute)
        sig = rule.signal(bars, 1)
        if sig is None:
            state.update(decided=True)
            state["notes"].append("Sem sinal às 10:30 (fechamento dentro da faixa ou dados incompletos)")
            self.store.save_state(state)
            LOG.info("Sem sinal hoje")
            return "DONE_FOR_TODAY"

        if not live:
            entry_open = self.forming_open(today, rule.SIGNAL_CLOSE)
            state.update(decided=True, position={"side": sig.side, "entry_open": entry_open})
            self.store.record({"kind": "paper", "event": "entry", "day": today.isoformat(), "symbol": self.symbol,
                               "side": sig.side, "entry_open": entry_open})
            self.store.save_state(state)
            LOG.info("[observe] sinal %s; nenhuma ordem enviada", "COMPRA" if sig.side > 0 else "VENDA")
            return "PAPER_ENTRY"

        info = self.account()
        tick = self.api.symbol_info_tick(self.symbol)
        price = float(get(tick, "ask") if sig.side > 0 else get(tick, "bid"))
        blockers = self.live_blockers(info, sig.side, price, today)
        if blockers:
            state.update(decided=True)
            state["notes"].append("Entrada bloqueada: " + "; ".join(blockers))
            self.store.save_state(state)
            LOG.warning("Entrada bloqueada: %s", "; ".join(blockers))
            return "BLOCKED"
        self.open_live(sig.side, today, state)
        return "LIVE_ENTRY"


# --------------------------------------------------------------------------- CLI

def configure_logging(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(folder / "dash-trader.log", maxBytes=2_000_000, backupCount=5, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    console = logging.StreamHandler(sys.stdout)
    console.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
    LOG.setLevel(logging.INFO)
    LOG.handlers[:] = [handler, console]


def connect(settings: Settings):
    import MetaTrader5 as mt5  # Windows only
    ok = mt5.initialize(settings.terminal_path) if settings.terminal_path else mt5.initialize()
    if not ok:
        raise SystemExit(f"MT5 indisponível: {mt5.last_error()}")
    return mt5


def cmd_status(settings: Settings) -> int:
    api = connect(settings)
    try:
        robot = Robot(api, settings, Store(settings.data_dir))
        today = robot.now().date()
        robot.symbol, robot.expires_on = instrument(today)
        api.symbol_select(robot.symbol, True)
        info = robot.account()
        tick = api.symbol_info_tick(robot.symbol)
        price = float(get(tick, "ask") or 0.0) if tick is not None else 0.0
        print(f"Modo: {settings.mode} | contrato: {robot.symbol} | conta: {get(info, 'login')} @ {get(info, 'server')}")
        print(f"Perda planejada por operação: R$ {settings.planned_loss():.2f} | operações no observe: {robot.store.paper_trades()}")
        blockers = robot.live_blockers(info, 1, price, today) if price else ["Sem cotação do contrato agora"]
        print("Pronto para dinheiro real: " + ("SIM" if not blockers else "NÃO"))
        for b in blockers:
            print(f"  - {b}")
        return 0
    finally:
        api.shutdown()


def cmd_run(settings: Settings) -> int:
    api = connect(settings)
    robot = Robot(api, settings, Store(settings.data_dir))
    LOG.info("Robô DASH iniciado em modo %s (regra 10:30, 1 contrato)", settings.mode.upper())
    try:
        while True:
            try:
                status = robot.step()
            except Exception as exc:  # keep running; the broker stop protects an open position
                LOG.exception("Erro no ciclo: %s", exc)
                status = "ERROR"
            now = robot.now()
            if status == "STOPPED" or now.hour * 60 + now.minute >= settings.hard_flat_at + 10:
                LOG.info("Fim do dia (%s)", status)
                return 0
            time.sleep(5)
    finally:
        api.shutdown()


def cmd_backtest(path: str, costs: list[float], minutes: int | None, settings: Settings) -> int:
    days = rule.load_csv(path)
    if not days:
        raise SystemExit("Arquivo sem candles.")
    m = minutes or rule.infer_minutes(days)
    print(f"Candles de {m} min, {min(days)} a {max(days)}. Regra {COMMENT}, stop {settings.stop_points:.0f} pts, "
          f"{settings.slippage_ticks} tick de slippage por lado, saída 17:35.")
    for cost in costs:
        print()
        print(rule.format_report(rule.backtest(days, cost, m, settings.slippage_ticks).summary()))
    print("\nBacktest não garante resultado futuro. Custos reais: nota da Genial.")
    return 0


def report_text(store: Store) -> str:
    days = sorted(store.folder.glob("state-*.json"))
    lines = [f"Pregões acompanhados: {len(days)}"]
    for path in days:
        state = json.loads(path.read_text(encoding="utf-8"))
        note = state["notes"][-1] if state.get("notes") else ("operação registrada" if state.get("position") else "sem decisão")
        lines.append(f"  {state['day']}: {note}")
    for kind, label in (("paper", "Simuladas (observe)"), ("live", "Reais")):
        exits = [e for e in store.entries() if e.get("kind") == kind and e.get("event") == "exit"]
        if not exits:
            continue
        net = [float(e.get("net", 0.0)) for e in exits]
        gains, losses = sum(p for p in net if p > 0), -sum(p for p in net if p <= 0)
        lines.append(f"{label}: {len(net)} operações | ganhos {sum(1 for p in net if p > 0)} | "
                     f"total R$ {sum(net):.2f} | fator de lucro {gains / losses if losses else float('inf'):.2f}")
        for e in exits:
            side = "compra" if e.get("side", 0) > 0 else "venda"
            lines.append(f"  {e['day']} {side} {e.get('reason', '')}: R$ {float(e.get('net', 0.0)):.2f}")
    if not store.entries():
        lines.append("Nenhuma operação simulada ainda (a regra fica de fora em cerca de 6 de cada 10 pregões).")
    lines.append(review_text(store)[0])
    return "\n".join(lines)


def cmd_export(path: str, settings: Settings) -> int:
    api = connect(settings)
    try:
        api.symbol_select("WIN$N", True)
        rates = api.copy_rates_from_pos("WIN$N", api.TIMEFRAME_M5, 0, 99000)
        if rates is None:
            raise SystemExit(f"Sem candles: {api.last_error()}")
        with open(path, "w", encoding="utf-8", newline="") as handle:
            handle.write("time,open,high,low,close,tick_volume,real_volume\n")
            for r in rates:
                handle.write(f"{int(r['time'])},{float(r['open'])},{float(r['high'])},{float(r['low'])},{float(r['close'])},"
                             f"{int(r['tick_volume'])},{int(r['real_volume'])}\n")
        print(f"{len(rates)} candles M5 gravados em {path}")
        return 0
    finally:
        api.shutdown()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Robô de day trade DASH (MT5 Genial, regra 10:30)")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status")
    sub.add_parser("run")
    bt = sub.add_parser("backtest")
    bt.add_argument("csv")
    bt.add_argument("--cost", type=float, action="append", help="custo ida+volta em R$ (repetível)")
    bt.add_argument("--minutes", type=int)
    ex = sub.add_parser("export")
    ex.add_argument("csv")
    sub.add_parser("report")
    args = parser.parse_args(argv)
    load_env()
    settings = Settings.load()
    if args.command == "backtest":
        return cmd_backtest(args.csv, args.cost or [0.0, 2.0, 4.0], args.minutes, settings)
    if args.command == "report":
        print(report_text(Store(settings.data_dir)))
        return 0
    configure_logging(settings.data_dir)
    if args.command == "status":
        return cmd_status(settings)
    if args.command == "export":
        return cmd_export(args.csv, settings)
    return cmd_run(settings)


if __name__ == "__main__":
    sys.exit(main())
