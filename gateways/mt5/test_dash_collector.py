import importlib.util
import sys
import types
import unittest
from datetime import datetime, timezone
from pathlib import Path

import numpy as np


fake_mt5 = types.ModuleType("MetaTrader5")
sys.modules.setdefault("MetaTrader5", fake_mt5)
spec = importlib.util.spec_from_file_location("dash_collector", Path(__file__).with_name("dash_collector.py"))
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


class DashCollectorTests(unittest.TestCase):
    def test_clock_skew_compensates_only_small_same_minute_future_ticks(self):
        now = int(datetime(2026, 12, 1, 12, 0, 10, tzinfo=timezone.utc).timestamp() * 1000)
        compensated = collector.quote_clock_decision(now, now + 2500)
        self.assertEqual((compensated["send"], compensated["exchange_at_ms"], compensated["reason"]),
                         (True, now, "CLOCK_COMPENSATED"))

        too_far = collector.quote_clock_decision(now, now + 2501)
        self.assertEqual((too_far["send"], too_far["reason"]), (False, "CLOCK_SKEW_TOO_LARGE"))

        before_boundary = int(datetime(2026, 12, 1, 12, 0, 59, tzinfo=timezone.utc).timestamp() * 1000)
        crossed_minute = collector.quote_clock_decision(before_boundary, before_boundary + 2000)
        self.assertEqual((crossed_minute["send"], crossed_minute["reason"]), (False, "CLOCK_MINUTE_BOUNDARY"))

    def test_clock_skips_old_ticks_beyond_1500_ms(self):
        now = int(datetime(2026, 12, 1, 12, 0, 10, tzinfo=timezone.utc).timestamp() * 1000)
        stale = collector.quote_clock_decision(now, now - 1501)
        self.assertEqual((stale["send"], stale["reason"]), (False, "QUOTE_STALE"))
        boundary_age = collector.quote_clock_decision(now, now - 1500)
        self.assertEqual((boundary_age["send"], boundary_age["reason"]), (True, "ON_TIME"))

    def test_initial_live_cursor_is_bounded_to_two_prior_minutes(self):
        first = int(datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc).timestamp() * 1000)
        now = int(datetime(2026, 12, 1, 12, 34, 56, tzinfo=timezone.utc).timestamp() * 1000)
        self.assertEqual(collector.initial_cursor_ms(now, first), now // 60_000 * 60_000 - 120_000)
        self.assertEqual(collector.initial_cursor_ms(first + 60_000, first), first)

    def test_session_cursor_starts_bounded_after_preopen_start_and_resets_on_day_change(self):
        first = int(datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc).timestamp() * 1000)
        last = first + 8 * 60 * 60 * 1000
        before_open = first - 15 * 60 * 1000
        live = first + 5 * 60 * 1000 + 20_000
        self.assertEqual(collector.session_cursor_ms(before_open, first, last), 0)
        self.assertEqual(collector.session_cursor_ms(live, first, last), live // 60_000 * 60_000 - 120_000)
        tomorrow = first + 24 * 60 * 60 * 1000 + 60_000
        self.assertEqual(collector.session_cursor_ms(tomorrow, first + 24 * 60 * 60 * 1000, last + 24 * 60 * 60 * 1000),
                         first + 24 * 60 * 60 * 1000)

    def test_reconnect_resumes_at_current_minute(self):
        now = int(datetime(2026, 12, 1, 12, 34, 56, tzinfo=timezone.utc).timestamp() * 1000)
        self.assertEqual(collector.reconnect_cursor_ms(now), now // 60_000 * 60_000)

    def test_aggregate_orders_ticks_and_calculates_m1_ohlcv_turnover(self):
        ticks = np.array([
            (1_000, 42005.0, 2), (61_000, 42015.0, 1), (2_000, 42010.0, 3),
            (62_000, 42000.0, 2), (63_000, 0.0, 9), (64_000, 42020.0, 0),
        ], dtype=[("time_msc", "i8"), ("last", "f8"), ("volume", "i8")])
        bars = collector.aggregate(ticks, 0, 120_000)
        self.assertEqual(len(bars), 2)
        self.assertEqual((bars[0]["open"], bars[0]["high"], bars[0]["low"], bars[0]["close"]), (42005, 42010, 42005, 42010))
        self.assertEqual((bars[0]["volume"], bars[0]["turnover"], bars[0]["_trades"]), (5, 210040, 2))
        self.assertEqual((bars[1]["open"], bars[1]["high"], bars[1]["low"], bars[1]["close"]), (42015, 42015, 42000, 42000))
        self.assertEqual((bars[1]["volume"], bars[1]["turnover"]), (3, 126015))
        for bar in bars:
            self.assertGreaterEqual(bar["turnover"], bar["low"] * bar["volume"])
            self.assertLessEqual(bar["turnover"], bar["high"] * bar["volume"])
            self.assertTrue(all(price % 5 == 0 for price in (bar["open"], bar["high"], bar["low"], bar["close"])))

    def test_quote_payload_matches_quote_contract_and_delay_window(self):
        current = {"bucketAt": "2026-11-30T12:01:00Z", "open": 42000, "high": 42010,
                   "low": 42000, "close": 42010, "volume": 3, "turnover": 126015.0}
        closed = [{"bucketAt": "2026-11-30T12:00:00Z", "open": 41995, "high": 42000,
                   "low": 41995, "close": 42000, "volume": 2, "turnover": 83995.0}]
        exchange_ms = int(datetime(2026, 11, 30, 12, 1, 5, tzinfo=timezone.utc).timestamp() * 1000)
        received_ms = exchange_ms + 1_000
        payload = collector.quote_payload("WINZ26", current, closed, 42010, exchange_ms, 123, received_ms)
        self.assertEqual(payload["provider"], "PROFITDLL_DAYTRADE")
        self.assertEqual(payload["bar"]["close"], payload["last"])
        self.assertEqual(collector.date_ms(payload["bar"]["bucketAt"]), exchange_ms // 60_000 * 60_000)
        self.assertEqual(payload["sequence"], 123)
        self.assertLessEqual(payload["sequence"], collector.quote_payload("WINZ26", current, closed, 42010, exchange_ms, 124, received_ms)["sequence"])
        self.assertEqual(payload["closedBars"], sorted(payload["closedBars"], key=lambda bar: bar["bucketAt"]))
        self.assertLess(collector.date_ms(payload["closedBars"][-1]["bucketAt"]), collector.date_ms(payload["bar"]["bucketAt"]))
        for bar in [payload["bar"], *payload["closedBars"]]:
            self.assertGreaterEqual(bar["turnover"], bar["low"] * bar["volume"])
            self.assertLessEqual(bar["turnover"], bar["high"] * bar["volume"])
            self.assertTrue(all(price % 5 == 0 for price in (bar["open"], bar["high"], bar["low"], bar["close"])))
        max_delay_ms = collector.CONFIG["data"]["maxDelayMs"]
        self.assertLessEqual(received_ms - exchange_ms, max_delay_ms)

    def test_contract_rolls_over_on_the_configured_date(self):
        day = lambda d: collector.instrument(datetime(2026, 12, d).date())
        self.assertEqual(day(14), ("WINZ26", "2026-12-16"))
        self.assertEqual(day(15), ("WING27", "2027-02-17"))


if __name__ == "__main__":
    unittest.main()
