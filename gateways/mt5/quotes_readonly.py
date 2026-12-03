"""Local, authenticated, read-only MT5 quote endpoint for ATLAS analysis.

This process is deliberately separate from gateway.py. It binds only to loopback and only
exposes fresh last-trade prices for active assets owned by ATLAS_OWNER_ID.
"""
from __future__ import annotations

import json
import hmac
import math
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import Request, urlopen

try:
    import MetaTrader5 as mt5
except ImportError:  # pragma: no cover
    mt5 = None

ROOT = Path(__file__).resolve().parents[2]
SYMBOL_RE = re.compile(r"^[A-Z][A-Z0-9]{2,11}$")
MAX_RESPONSE_BYTES = 200_000
MAX_PER_MINUTE = 120
ALLOWLIST_TTL = 300
MAX_QUOTE_AGE_MS = 24 * 60 * 60 * 1000
MAX_CLOCK_SKEW_MS = 10_000  # a slow Windows clock makes fresh trades look future


def load_env() -> None:
    path = ROOT / ".env.local"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.lstrip().startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


class QuoteService:
    def __init__(self, env: dict[str, str], mt5_module=mt5, transport=urlopen):
        self.env, self.mt5, self.transport = env, mt5_module, transport
        try:
            self.server_offset_minutes = int(env.get("ATLAS_MT5_SERVER_UTC_OFFSET_MINUTES", "-180"))
        except ValueError:
            raise RuntimeError("INVALID_SERVER_OFFSET") from None
        self._allowlist: set[str] = set()
        self._allowlist_at = 0.0
        self._rate: dict[str, tuple[int, int]] = {}
        self._lock = threading.Lock()

    def allowlist(self, now: float | None = None) -> set[str]:
        now = time.monotonic() if now is None else now
        if self._allowlist and now - self._allowlist_at < ALLOWLIST_TTL:
            return self._allowlist
        base, key, owner = (self.env.get("SUPABASE_URL", "").rstrip("/"),
                            self.env.get("SUPABASE_SERVICE_ROLE_KEY", ""), self.env.get("ATLAS_OWNER_ID", ""))
        if not base.startswith("https://") or not key or not owner:
            raise RuntimeError("ALLOWLIST_UNAVAILABLE")
        url = f"{base}/rest/v1/assets?select=ticker&owner_id=eq.{quote(owner, safe='')}&active=eq.true&limit=100"
        request = Request(url, headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"})
        with self.transport(request, timeout=5) as response:
            payload = response.read(MAX_RESPONSE_BYTES + 1)
        if len(payload) > MAX_RESPONSE_BYTES:
            raise RuntimeError("ALLOWLIST_TOO_LARGE")
        rows = json.loads(payload.decode("utf-8"))
        if not isinstance(rows, list):
            raise RuntimeError("ALLOWLIST_INVALID")
        symbols = {str(row.get("ticker", "")) for row in rows
                   if isinstance(row, dict) and SYMBOL_RE.fullmatch(str(row.get("ticker", "")))}
        if not symbols:
            raise RuntimeError("ALLOWLIST_EMPTY")
        self._allowlist, self._allowlist_at = symbols, now
        return symbols

    def permitted(self, symbol: str) -> bool:
        return bool(SYMBOL_RE.fullmatch(symbol)) and symbol in self.allowlist()

    def rate_allowed(self, client: str, now: int | None = None) -> bool:
        now = int(time.time()) if now is None else now
        minute = now // 60
        with self._lock:
            previous_minute, count = self._rate.get(client, (minute, 0))
            count = count + 1 if previous_minute == minute else 1
            self._rate[client] = (minute, count)
            if len(self._rate) > 512:
                self._rate = {ip: item for ip, item in self._rate.items() if item[0] >= minute - 1}
            return count <= MAX_PER_MINUTE

    def quote(self, symbol: str) -> dict | None:
        if self.mt5 is None or not self.permitted(symbol) or not self.mt5.symbol_select(symbol, True):
            return None
        tick = self.mt5.symbol_info_tick(symbol)
        if tick is None or not getattr(tick, "last", 0) or not getattr(tick, "time_msc", 0):
            tick = self._latest_historical_trade(symbol)
        if tick is None or not getattr(tick, "last", 0) or not getattr(tick, "time_msc", 0):
            return None
        server_ms = int(tick.time_msc)
        utc_ms = server_ms - self.server_offset_minutes * 60_000
        now_ms = int(time.time() * 1000)
        if utc_ms > now_ms + MAX_CLOCK_SKEW_MS or now_ms - utc_ms > MAX_QUOTE_AGE_MS:
            return None
        at = datetime.fromtimestamp(utc_ms / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        price = float(tick.last)
        if not math.isfinite(price) or price <= 0:
            return None
        return {"symbol": symbol, "last": price, "quotedAt": at}

    def _latest_historical_trade(self, symbol: str):
        """Use bounded, progressively wider read-only tick queries when the live tick is empty."""
        copy_ticks = getattr(self.mt5, "copy_ticks_from", None)
        flags = getattr(self.mt5, "COPY_TICKS_TRADE", None)
        if copy_ticks is None or flags is None:
            return None
        now = datetime.now(timezone.utc) + timedelta(minutes=self.server_offset_minutes)
        for seconds in (60, 900, 3600, 86400):
            start = now - timedelta(seconds=seconds)
            try:
                ticks = copy_ticks(symbol, start, 5000, flags)
            except Exception:
                continue
            if ticks is None or len(ticks) == 0:
                continue
            valid = [tick for tick in ticks if getattr(tick, "last", 0) > 0 and
                     getattr(tick, "volume", 0) > 0 and getattr(tick, "time_msc", 0) > 0]
            if valid:
                return max(valid, key=lambda tick: int(tick.time_msc))
        return None


def make_handler(service: QuoteService, token: str):
    class Handler(BaseHTTPRequestHandler):
        server_version = "ATLAS-Quotes/1"
        def log_message(self, _format, *_args):
            return

        def reply(self, status: int, body: dict):
            raw = json.dumps(body, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def do_GET(self):
            parsed = urlsplit(self.path)
            if parsed.path != "/quote" or len(self.path) > 256:
                self.reply(404, {"error": "NOT_FOUND"}); return
            if self.client_address[0] not in ("127.0.0.1", "::1"):
                self.reply(403, {"error": "LOOPBACK_ONLY"}); return
            # Compare bytes: str comparison raises TypeError on non-ASCII header text instead of answering 401.
            if not hmac.compare_digest(self.headers.get("Authorization", "").encode("utf-8", "replace"), f"Bearer {token}".encode("utf-8")):
                self.reply(401, {"error": "UNAUTHORIZED"}); return
            if not service.rate_allowed(self.client_address[0]):
                self.reply(429, {"error": "RATE_LIMITED"}); return
            try:
                query = parse_qs(parsed.query, strict_parsing=True)
            except ValueError:
                self.reply(400, {"error": "INVALID_QUERY"}); return
            if set(query) != {"symbol"} or len(query["symbol"]) != 1:
                self.reply(400, {"error": "INVALID_QUERY"}); return
            symbol = query["symbol"][0]
            try:
                if not service.permitted(symbol):
                    self.reply(403, {"error": "SYMBOL_NOT_ALLOWED"}); return
                result = service.quote(symbol)
            except (ValueError, RuntimeError, OSError):
                self.reply(503, {"error": "QUOTE_UNAVAILABLE"}); return
            if result is None:
                self.reply(503, {"error": "QUOTE_UNAVAILABLE"}); return
            self.reply(200, result)
    return Handler


def main() -> None:
    load_env()
    token = os.environ.get("ATLAS_QUOTES_TOKEN", "")
    if len(token) < 32 or "\r" in token or "\n" in token:
        raise SystemExit("Defina ATLAS_QUOTES_TOKEN (32+ caracteres) em .env.local.")
    if mt5 is None:
        raise SystemExit("Instale MetaTrader5 no ambiente (.venv-mt5).")
    if not mt5.initialize():
        raise SystemExit("MT5 indisponível para o serviço de cotações.")
    service = QuoteService(dict(os.environ))
    try:
        service.allowlist()
    except Exception:
        raise SystemExit("Lista de ativos ativos indisponível; serviço não iniciado.")
    server = ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("ATLAS_QUOTES_PORT", "8786"))), make_handler(service, token))
    server.daemon_threads = True
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
