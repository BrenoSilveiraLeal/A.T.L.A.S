import json
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from types import SimpleNamespace
from urllib.request import Request, urlopen
from urllib.error import HTTPError

from quotes_readonly import QuoteService, make_handler


class FakeMT5:
    def __init__(self):
        self.selected = []
    def symbol_select(self, symbol, enabled):
        self.selected.append((symbol, enabled))
        return True
    def symbol_info_tick(self, _symbol):
        return SimpleNamespace(last=42.5, time_msc=int(time.time() * 1000) - 3 * 60_000 * 60)


class HistoricalOnlyMT5(FakeMT5):
    COPY_TICKS_TRADE = 1
    def symbol_info_tick(self, _symbol):
        return None
    def copy_ticks_from(self, _symbol, _start, count, _flags):
        self.requested_count = count
        return [SimpleNamespace(last=41.0, volume=3, time_msc=int(time.time() * 1000) - 3 * 60_000 * 60)]


class FakeResponse:
    def __init__(self, value):
        self.payload = json.dumps(value).encode()
    def __enter__(self): return self
    def __exit__(self, *_args): return False
    def read(self, size=-1): return self.payload[:size]


class ReadOnlyQuotesTests(unittest.TestCase):
    def setUp(self):
        self.mt5 = FakeMT5()
        env = {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_SERVICE_ROLE_KEY": "x" * 40,
               "ATLAS_OWNER_ID": "owner", "ATLAS_MT5_SERVER_UTC_OFFSET_MINUTES": "-180"}
        self.service = QuoteService(env, self.mt5, lambda *_args, **_kwargs: FakeResponse([{"ticker": "PETR4"}]))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.service, "t" * 40))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_port}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def request(self, path, token=None):
        headers = {} if token is None else {"Authorization": f"Bearer {token}"}
        try:
            with urlopen(Request(self.base + path, headers=headers), timeout=2) as response:
                return response.status, json.loads(response.read())
        except HTTPError as error:
            return error.code, json.loads(error.read())

    def test_rejects_malformed_symbol(self):
        status, body = self.request("/quote?symbol=PETR4%2F", "t" * 40)
        self.assertEqual(status, 403)
        self.assertEqual(body["error"], "SYMBOL_NOT_ALLOWED")
        self.assertEqual(self.mt5.selected, [])

    def test_requires_bearer_token(self):
        self.assertEqual(self.request("/quote?symbol=PETR4")[0], 401)
        self.assertEqual(self.request("/quote?symbol=PETR4", "x" * 40)[0], 401)

    def test_rejects_symbol_outside_active_asset_allowlist(self):
        status, body = self.request("/quote?symbol=VIVT3", "t" * 40)
        self.assertEqual(status, 403)
        self.assertEqual(body["error"], "SYMBOL_NOT_ALLOWED")
        self.assertEqual(self.mt5.selected, [])

    def test_returns_quote_only_for_allowlisted_symbol(self):
        status, body = self.request("/quote?symbol=PETR4", "t" * 40)
        self.assertEqual(status, 200)
        self.assertEqual((body["symbol"], body["last"]), ("PETR4", 42.5))
        self.assertTrue(body["quotedAt"].endswith("Z"))
        self.assertEqual(self.mt5.selected, [("PETR4", True)])

    def test_uses_bounded_read_only_tick_history_if_live_tick_is_missing(self):
        mt5 = HistoricalOnlyMT5()
        service = QuoteService(self.service.env, mt5, lambda *_args, **_kwargs: FakeResponse([{"ticker": "PETR4"}]))
        quote = service.quote("PETR4")
        self.assertEqual(quote["last"], 41.0)
        self.assertEqual(mt5.requested_count, 5000)


if __name__ == "__main__":
    unittest.main()
