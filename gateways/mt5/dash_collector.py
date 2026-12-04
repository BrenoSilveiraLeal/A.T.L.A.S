"""DASH market-data collector fed by the owner's Genial MetaTrader 5 terminal. READ ONLY.

It replaces the ProfitDLL collector (which needs a Nelogica licence) for the day-trade office:
trade ticks of the configured WIN contract are aggregated into M1 candles with exact turnover
(price x quantity) and posted to the same DASH endpoints with the same payload. Only market-data
calls of the MetaTrader5 module are used here; there is no order function in this file.

NOTE: the provider id "PROFITDLL_DAYTRADE" is the DASH feed identifier fixed in the database and
API constraints. For this collector the real origin is MetaTrader 5 / Genial (B3 trades).

Run with the project's MT5 virtualenv:  .venv-mt5\\Scripts\\python.exe gateways/mt5/dash_collector.py
Environment (read from .env.local when unset): PROFITDLL_INGEST_SECRET, ATLAS_APP_URL.
"""
from __future__ import annotations

import json
import logging
import os
import re
import sys
import time
from collections import Counter
from logging.handlers import RotatingFileHandler
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import numpy as np

try:
    import MetaTrader5 as mt5
except ImportError:  # pragma: no cover
    mt5 = None

ROOT = Path(__file__).resolve().parents[2]
CONFIG = json.loads((ROOT / "config" / "daytrade.json").read_text(encoding="utf-8"))
HOURS = json.loads((ROOT / "config" / "b3-market-hours.json").read_text(encoding="utf-8"))["win"]
# MT5 server clock is Brasilia time written as if it were UTC (same offset the order bridge uses).
SERVER_OFFSET_MS = int(os.environ.get("ATLAS_MT5_SERVER_UTC_OFFSET_MINUTES", "-180")) * 60_000
UTC = timezone.utc
LOG = logging.getLogger("dash_collector")
LIVE_SUMMARY_SECONDS = 5 * 60


def configure_logging() -> None:
    directory = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Atlas"
    directory.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(directory / "dash-collector.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    LOG.setLevel(logging.INFO)
    LOG.handlers.clear()
    LOG.addHandler(handler)


def load_env() -> None:
    path = ROOT / ".env.local"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


def instrument(today: date | None = None) -> tuple[str, str | None]:
    """The contract for today (São Paulo, UTC-3): from `rollover.from` on, the next series."""
    today = today or (datetime.now(UTC) - timedelta(hours=3)).date()
    for item in CONFIG["instruments"]:
        if item.get("enabled") and item.get("verified") and item.get("symbol"):
            rollover = item.get("rollover")
            if rollover and today.isoformat() >= rollover["from"]:
                return rollover["symbol"], rollover["expiresOn"]
            return item["symbol"], item.get("expiresOn")
    raise SystemExit("Nenhum contrato habilitado e verificado em config/daytrade.json.")


def session_close(day: date, expires_on: str | None) -> str:
    if expires_on and day.isoformat() == expires_on:
        return HOURS["expiryClose"]
    close = HOURS["defaultClose"]
    for change in HOURS["regularCloseChanges"]:
        if day.isoformat() < change["effectiveDate"]:
            break
        close = change["close"]
    return close


def to_utc_ms(server_ms: int) -> int:
    return server_ms - SERVER_OFFSET_MS


def iso(utc_ms: int) -> str:
    return datetime.fromtimestamp(utc_ms / 1000, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def post(url: str, secret: str, payload: dict, timeout: int = 6) -> dict:
    request = Request(url, data=json.dumps(payload, separators=(",", ":")).encode(), method="POST",
                      headers={"Content-Type": "application/json", "Authorization": f"Bearer {secret}"})
    try:
        with urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode() or "{}")
    except HTTPError as error:
        detail = error.read(4096).decode("utf-8", "replace")
        try:
            body = json.loads(detail)
            reason = str(body.get("code") or body.get("error") or body.get("message") or "API recusou a requisição")
        except (ValueError, AttributeError):
            reason = "API recusou a requisição"
        raise RuntimeError(f"HTTP {error.code}: {reason[:180]}") from None
    except (URLError, TimeoutError) as error:
        raise RuntimeError(f"endpoint indisponível ({type(error).__name__})") from None


def get(url: str, secret: str) -> dict:
    request = Request(url, headers={"Authorization": f"Bearer {secret}"})
    with urlopen(request, timeout=10) as response:
        return json.loads(response.read().decode())


def aggregate(ticks: np.ndarray, first_ms: int, last_ms: int) -> list[dict]:
    """M1 bars (UTC-minute buckets) from trade ticks inside [first_ms, last_ms) in server time."""
    if ticks is None or len(ticks) == 0:
        return []
    msc = ticks["time_msc"].astype(np.int64)
    keep = (msc >= first_ms) & (msc < last_ms) & (ticks["last"] > 0) & (ticks["volume"] > 0)
    ticks, msc = ticks[keep], msc[keep]
    if len(ticks) == 0:
        return []
    order = np.argsort(msc, kind="stable")
    ticks, msc = ticks[order], msc[order]
    minute = (msc // 60_000) * 60_000
    price, qty = ticks["last"].astype(np.float64), ticks["volume"].astype(np.int64)
    starts = np.flatnonzero(np.r_[True, minute[1:] != minute[:-1]])
    ends = np.r_[starts[1:], len(minute)]
    bars = []
    for a, b in zip(starts, ends):
        p = price[a:b]
        bars.append({"bucketAt": iso(to_utc_ms(int(minute[a]))).replace(".000Z", "Z"), "open": float(p[0]), "high": float(p.max()),
                     "low": float(p.min()), "close": float(p[-1]), "volume": int(qty[a:b].sum()),
                     "turnover": round(float((p * qty[a:b]).sum()), 2), "_trades": int(b - a)})
    return bars


def quote_payload(symbol: str, current: dict, closed: list[dict], last_price: float,
                  exchange_utc_ms: int, sequence: int, received_utc_ms: int) -> dict:
    """Build the strict POST /quote payload; callers pass only fresh, ordered closed bars."""
    bar = {key: current[key] for key in ("bucketAt", "open", "high", "low", "close", "volume", "turnover")}
    bar["turnover"] = round(float(bar["turnover"]), 2)
    return {"provider": "PROFITDLL_DAYTRADE", "instrument": symbol, "last": last_price, "bid": None, "ask": None,
            "exchangeAt": iso(exchange_utc_ms), "receivedAt": iso(received_utc_ms), "sequence": sequence,
            "bar": bar, "closedBars": [{**{key: c[key] for key in ("bucketAt", "open", "high", "low", "close", "volume")},
                                         "turnover": round(float(c["turnover"]), 2)} for c in closed]}


def date_ms(value: str) -> int:
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)


def quote_clock_decision(now_ms: int, exchange_ms: int, max_age_ms: int = 1500,
                         max_future_skew_ms: int = 2500) -> dict:
    """Pure timestamp/freshness gate for a live quote; returned exchangeAt is API-facing."""
    skew_ms = exchange_ms - now_ms
    if skew_ms > 0:
        if skew_ms > max_future_skew_ms:
            return {"send": False, "exchange_at_ms": None, "reason": "CLOCK_SKEW_TOO_LARGE", "skew_ms": skew_ms}
        if now_ms // 60_000 != exchange_ms // 60_000:
            return {"send": False, "exchange_at_ms": None, "reason": "CLOCK_MINUTE_BOUNDARY", "skew_ms": skew_ms}
        return {"send": True, "exchange_at_ms": now_ms, "reason": "CLOCK_COMPENSATED", "skew_ms": skew_ms}
    if now_ms - exchange_ms > max_age_ms:
        return {"send": False, "exchange_at_ms": None, "reason": "QUOTE_STALE", "skew_ms": skew_ms}
    return {"send": True, "exchange_at_ms": exchange_ms, "reason": "ON_TIME", "skew_ms": skew_ms}


def initial_cursor_ms(now_server_ms: int, session_first_ms: int, lookback_minutes: int = 2) -> int:
    """Begin live recovery at a minute boundary, retaining only API-relevant recent bars."""
    current_minute = now_server_ms // 60_000 * 60_000
    return max(session_first_ms, current_minute - lookback_minutes * 60_000)


def session_cursor_ms(now_server_ms: int, session_first_ms: int, session_last_ms: int) -> int:
    """Bound initial/restarted live reads to recent session ticks, or zero outside the session."""
    if session_first_ms <= now_server_ms < session_last_ms:
        return initial_cursor_ms(now_server_ms, session_first_ms)
    return 0


def reconnect_cursor_ms(now_server_ms: int) -> int:
    """After an MT5 reconnect, resume at the current minute, not the full session."""
    return now_server_ms // 60_000 * 60_000


def refusal_code(error: RuntimeError) -> str:
    match = re.match(r"HTTP \d{3}: ([A-Z][A-Z0-9_]*)", str(error))
    return match.group(1) if match else "TRANSPORT_ERROR"


class LiveMetrics:
    """Bounded five-minute counters; no tick or credential payloads are retained."""
    def __init__(self) -> None:
        self.window_started = time.monotonic()
        self.accepted = 0
        self.refused: Counter[str] = Counter()
        self.skipped: Counter[str] = Counter()
        self.skew_count = 0
        self.skew_sum = 0
        self.skew_min: int | None = None
        self.skew_max: int | None = None

    def observe_skew(self, skew_ms: int) -> None:
        self.skew_count += 1
        self.skew_sum += skew_ms
        self.skew_min = skew_ms if self.skew_min is None else min(self.skew_min, skew_ms)
        self.skew_max = skew_ms if self.skew_max is None else max(self.skew_max, skew_ms)

    def maybe_log(self, now: float | None = None) -> None:
        now = time.monotonic() if now is None else now
        if now - self.window_started < LIVE_SUMMARY_SECONDS:
            return
        average = round(self.skew_sum / self.skew_count) if self.skew_count else None
        LOG.info("Resumo DASH 5 min: accepted=%s refused_by_code=%s skipped=%s clock_skew_ms={n:%s,avg:%s,min:%s,max:%s}.",
                 self.accepted, dict(sorted(self.refused.items())), dict(sorted(self.skipped.items())),
                 self.skew_count, average, self.skew_min, self.skew_max)
        self.window_started = now
        self.accepted = 0
        self.refused.clear()
        self.skipped.clear()
        self.skew_count = self.skew_sum = 0
        self.skew_min = self.skew_max = None


def day_window_server_ms(day: date, close_hhmm: str) -> tuple[int, int]:
    base = int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp() * 1000)
    h, m = (int(x) for x in close_hhmm.split(":"))
    return base + 9 * 3_600_000, base + (h * 60 + m) * 60_000


def backfill(symbol: str, expires_on: str | None, base: str, secret: str, days: int) -> None:
    try:
        done = set(get(f"{base}/api/daytrade/history", secret).get("completedSessions", []))
    except Exception as error:  # noqa: BLE001
        LOG.warning("Histórico: preflight falhou (%s); pulando backfill.", error)
        return
    today = datetime.now(UTC).astimezone(timezone(timedelta(hours=-3))).date()
    for offset in range(days, 0, -1):
        day = today - timedelta(days=offset)
        if day.weekday() >= 5 or day.isoformat() in done or (expires_on and day.isoformat() > expires_on):
            continue
        first, last = day_window_server_ms(day, session_close(day, expires_on))
        frm = datetime.fromtimestamp((first - 3_600_000) / 1000, UTC)
        to = datetime.fromtimestamp((last + 3_600_000) / 1000, UTC)
        ticks = mt5.copy_ticks_range(symbol, frm, to, mt5.COPY_TICKS_TRADE)
        bars = aggregate(ticks, first, last)
        if not bars:
            LOG.info("Histórico %s: sem negócios (feriado ou fora da retenção do MT5).", day)
            continue
        # tradeCount is metadata only; the API/database accept at most 2,000,000, and MT5 can list slightly more ticks.
        trades = min(sum(b.pop("_trades") for b in bars), 2_000_000)
        try:
            result = post(f"{base}/api/daytrade/history", secret, {"instrument": symbol, "sessionDay": day.isoformat(),
                                                                    "tradeCount": trades, "bars": bars}, timeout=60)
            LOG.info("Histórico %s: %s (%s negócios, %s candles).", day, result.get("status"), trades, len(bars))
        except RuntimeError as error:
            LOG.warning("Histórico %s não importado: %s", day, error)


def live(symbol: str, expires_on: str | None, base: str, secret: str) -> None:
    cursor_ms = 0            # last trade time_msc (server ms) already consumed
    seen_at_cursor = 0       # ticks already consumed that share cursor_ms
    sequence = 0
    current: dict | None = None
    pending_closed: list[dict] = []
    last_post = 0.0
    last_error_print = 0.0
    metrics = LiveMetrics()
    connected = True
    active_day = None
    while True:
        time.sleep(0.25)
        metrics.maybe_log()
        if mt5 is None:
            time.sleep(2)
            continue
        if not connected and not mt5.initialize():
            LOG.warning("MT5 ainda indisponível (%s).", mt5.last_error())
            time.sleep(2)
            continue
        if connected and mt5.terminal_info() is None:
            LOG.warning("MT5 desconectado; aguardando reconexão (%s).", mt5.last_error())
            mt5.shutdown()
            connected = False
            time.sleep(2)
            continue
        if not connected:
            connected = True
            now_server_ms = int(time.time() * 1000) + SERVER_OFFSET_MS
            cursor_ms = reconnect_cursor_ms(now_server_ms)
            seen_at_cursor, current, pending_closed = 0, None, []
            LOG.info("MT5 reconectado; agregação reiniciada no próximo negócio.")
            if not mt5.symbol_select(symbol, True):
                LOG.warning("Contrato %s indisponível após reconexão.", symbol)
                connected = False
                continue
        now_utc_ms = int(time.time() * 1000)
        now_server_ms = now_utc_ms + SERVER_OFFSET_MS
        day = datetime.fromtimestamp(now_utc_ms / 1000, timezone(timedelta(hours=-3))).date()
        first, last = day_window_server_ms(day, session_close(day, expires_on))
        if day != active_day:
            if instrument(day)[0] != symbol:
                # The watchdog (start-atlas.ps1) starts the collector again, now with the new series.
                LOG.info("Rolagem: o contrato %s foi substituído; coletor encerrando para reiniciar.", symbol)
                return
            active_day = day
            cursor_ms = session_cursor_ms(now_server_ms, first, last)
            seen_at_cursor, current, pending_closed = 0, None, []
            LOG.info("Sessão local reiniciada para %s.", day)
        if day.weekday() >= 5:
            time.sleep(30)
            continue
        if now_server_ms < first - 60_000 or now_server_ms > last + 60_000:
            current, pending_closed, cursor_ms, seen_at_cursor = None, [], 0, 0
            time.sleep(15)
            continue
        # The process may have started before the opening bell and remained on this local day.
        # Seed a bounded cursor when the session begins instead of reading the whole session.
        if cursor_ms == 0 and first <= now_server_ms < last:
            cursor_ms = initial_cursor_ms(now_server_ms, first)
        start_ms = max(cursor_ms, first - 1000) if cursor_ms else first - 1000
        try:
            ticks = mt5.copy_ticks_range(symbol, datetime.fromtimestamp((start_ms - 1) / 1000, UTC),
                                         datetime.fromtimestamp((now_server_ms + 1000) / 1000, UTC), mt5.COPY_TICKS_TRADE)
        except Exception as error:  # noqa: BLE001
            LOG.warning("Falha lendo ticks MT5 (%s); aguardando reconexão.", type(error).__name__)
            mt5.shutdown()
            connected = False
            continue
        if ticks is None or len(ticks) == 0:
            continue
        msc = ticks["time_msc"].astype(np.int64)
        fresh = []
        skipped = 0
        for i in range(len(ticks)):
            t = int(msc[i])
            if cursor_ms and t < cursor_ms:
                continue
            if cursor_ms and t == cursor_ms and skipped < seen_at_cursor:
                skipped += 1
                continue
            fresh.append(i)
        if not fresh:
            continue
        fresh.sort(key=lambda i: int(msc[i]))
        newest = None
        for i in fresh:
            t, price, qty = int(msc[i]), float(ticks["last"][i]), int(ticks["volume"][i])
            if t == cursor_ms:
                seen_at_cursor += 1
            else:
                cursor_ms, seen_at_cursor = t, 1
            if price <= 0 or qty <= 0 or t < first or t >= last:
                continue
            minute_ms = to_utc_ms((t // 60_000) * 60_000)
            bucket = iso(minute_ms).replace(".000Z", "Z")
            if current is None or bucket != current["bucketAt"]:
                if current is not None:
                    pending_closed.append(current)
                current = {"bucketAt": bucket, "open": price, "high": price, "low": price, "close": price, "volume": qty, "turnover": price * qty}
            else:
                current["high"], current["low"] = max(current["high"], price), min(current["low"], price)
                current["close"], current["volume"] = price, current["volume"] + qty
                current["turnover"] += price * qty
            sequence = max(sequence + 1, to_utc_ms(t) * 1000 + min(seen_at_cursor, 999))
            newest = (t, price)
        if newest is None or time.time() - last_post < 0.9:
            continue
        exchange_utc = to_utc_ms(newest[0])
        max_quote_age_ms = min(1500, CONFIG["data"]["maxDelayMs"] - 1)
        # Evaluate age after tick retrieval/aggregation, immediately before constructing the request.
        # Using the loop-start clock could age a tick during a long copy_ticks_range call and let the
        # API reject it as QUOTE_STALE. For small same-minute future skew, stamp exchangeAt at this
        # local receive time; never send timestamps ahead of the local clock.
        received_utc_ms = int(time.time() * 1000)
        decision = quote_clock_decision(received_utc_ms, exchange_utc, max_quote_age_ms, 5000)
        metrics.observe_skew(decision["skew_ms"])
        if not decision["send"]:
            metrics.skipped[decision["reason"]] += 1
            continue
        exchange_utc = decision["exchange_at_ms"]
        cutoff = received_utc_ms - 120_000
        pending_closed = [c for c in pending_closed if date_ms(c["bucketAt"]) >= cutoff]
        fresh_closed = pending_closed[-10:]
        payload = quote_payload(symbol, current, fresh_closed, newest[1], exchange_utc, sequence, received_utc_ms)
        try:
            post(f"{base}/api/daytrade/quote", secret, payload, timeout=4)
            last_post = time.time()
            metrics.accepted += 1
            if fresh_closed:
                sent = {c["bucketAt"] for c in fresh_closed}
                pending_closed = [c for c in pending_closed if c["bucketAt"] not in sent]
        except RuntimeError as error:
            metrics.refused[refusal_code(error)] += 1
            if time.time() - last_error_print > 30:
                LOG.warning("Quote recusada: %s", error)
                last_error_print = time.time()


def main() -> None:
    configure_logging()
    if mt5 is None:
        raise SystemExit("Instale MetaTrader5 no ambiente (.venv-mt5).")
    load_env()
    secret = os.environ.get("PROFITDLL_INGEST_SECRET", "")
    base = os.environ.get("ATLAS_APP_URL", "http://127.0.0.1:3000").rstrip("/")
    if len(secret) < 32:
        raise SystemExit("Defina PROFITDLL_INGEST_SECRET (32+ caracteres) em .env.local.")
    symbol, expires_on = instrument()
    while not mt5.initialize():
        LOG.warning("MT5 indisponível na inicialização (%s); nova tentativa em 5 s.", mt5.last_error())
        time.sleep(5)
    while not mt5.symbol_select(symbol, True):
        LOG.warning("Contrato %s não disponível no MT5; nova tentativa em 5 s.", symbol)
        time.sleep(5)
    LOG.info("DASH collector iniciado (MT5 somente leitura), contrato %s.", symbol)
    days = int(os.environ.get("DASH_BACKFILL_DAYS", "30"))
    backfill(symbol, expires_on, base, secret, days)
    live(symbol, expires_on, base, secret)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
