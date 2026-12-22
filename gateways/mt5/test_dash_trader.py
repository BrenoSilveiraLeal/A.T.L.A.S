"""Tests for the DASH day-trade robot. No MetaTrader needed: a fake terminal records every call."""
from __future__ import annotations

import json
import random
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "scripts" / "research"))

import dash_strategy as rule  # noqa: E402
import dash_trader as robot_module  # noqa: E402
import win_lab  # noqa: E402

UTC = timezone.utc
B3 = timezone(timedelta(hours=-3))
DAY = date(2026, 12, 22)


def random_day(seed: int, minutes: int = 5, drift: float = 0.0) -> list[tuple]:
    rnd, price, bars = random.Random(seed), 160000.0, []
    for minute in range(540, 18 * 60, minutes):
        o = price
        moves = [rnd.gauss(drift, 60) for _ in range(minutes)]
        path = [o]
        for m in moves:
            path.append(round((path[-1] + m) / 5) * 5)
        h, l, c = max(path), min(path), path[-1]
        bars.append((minute, o, h, l, c, 1))
        price = c
    return bars


class StrategyTest(unittest.TestCase):
    def test_reproduces_the_frozen_fixture(self):
        sample = json.loads((ROOT / "tests" / "fixtures" / "win-shadow-sample.json").read_text(encoding="utf-8"))
        for item in sample:
            bars = [tuple(b) for b in item["bars"]]
            trade = rule.simulate_day(bars, 5, conservative_gaps=False)
            self.assertIsNotNone(trade, item["day"])
            self.assertAlmostEqual(trade.gross(), item["gross"], places=6, msg=item["day"])

    def test_matches_research_strat_c_on_random_days(self):
        compared = 0
        for seed in range(300):
            bars = random_day(seed, 5, drift=random.Random(seed).choice([-8, 0, 8]))
            expected = win_lab.strat_c(bars, 5)
            trade = rule.simulate_day(bars, 5, conservative_gaps=False)
            self.assertEqual(len(expected), 1 if trade else 0, seed)
            if trade:
                compared += 1
                self.assertAlmostEqual(trade.gross(), expected[0], places=6, msg=seed)
        self.assertGreater(compared, 30)

    def test_no_trade_inside_range_or_with_missing_data(self):
        flat = [(m, 100000.0, 100010.0, 99990.0, 100000.0) for m in range(540, 1080)]
        self.assertIsNone(rule.signal(flat, 1))
        self.assertIsNone(rule.signal(flat[:30], 1))  # thin opening range
        up = [(m, o, h, l, (c + 500 if m == 629 else c)) for m, o, h, l, c in flat]
        self.assertEqual(rule.signal(up, 1).side, 1)
        self.assertIsNone(rule.simulate_day([b for b in up if b[0] != 630], 1))  # no 10:30 bar, no trade

    def test_gap_beyond_stop_fills_at_the_open(self):
        bars = [(m, 100000.0, 100010.0, 99990.0, 100000.0) for m in range(540, 630)]
        bars[-1] = (629, 100000.0, 100600.0, 100000.0, 100500.0)  # closes above the range: buy
        bars.append((630, 100500.0, 100520.0, 100480.0, 100500.0))
        bars.append((631, 100100.0, 100110.0, 100050.0, 100060.0))  # opens 405 points lower
        trade = rule.simulate_day(bars, 1)
        self.assertEqual(trade.exit_reason, "STOP_GAP")
        self.assertAlmostEqual(trade.exit, 100095.0)
        self.assertEqual(rule.simulate_day(bars, 1, conservative_gaps=False).exit_reason, "STOP")

    def test_stop_price_is_on_tick_and_never_wider(self):
        self.assertEqual(rule.stop_price(1, 100002.0), 99750.0)
        self.assertEqual(rule.stop_price(-1, 100002.0), 100255.0)
        self.assertEqual(rule.stop_price(1, 100000.0), 99750.0)

    def test_backtest_report(self):
        days = {date(2026, 1, 1) + timedelta(days=i): random_day(i, 5, drift=4) for i in range(60)}
        summary = rule.backtest(days, 2.0, 5).summary()
        self.assertEqual(summary["sessions"], 60)
        self.assertGreater(summary["trades"], 0)
        self.assertLessEqual(summary["worst_trade"], 0.0)
        self.assertIn("Fator de lucro", rule.format_report(summary))


class FakeMT5:
    TIMEFRAME_M1, TIMEFRAME_M5 = 1, 5
    ORDER_TYPE_BUY, ORDER_TYPE_SELL = 0, 1
    POSITION_TYPE_BUY, POSITION_TYPE_SELL = 0, 1
    TRADE_ACTION_DEAL, TRADE_ACTION_SLTP = 1, 6
    ORDER_TIME_DAY = 1
    ORDER_FILLING_FOK, ORDER_FILLING_IOC, ORDER_FILLING_RETURN = 0, 1, 2
    ACCOUNT_TRADE_MODE_DEMO, ACCOUNT_TRADE_MODE_REAL = 0, 2

    def __init__(self, bars, equity=5000.0, trade_mode=2, login="123", server="GenialInvestimentos-DayTrade"):
        self.bars, self.sent, self.positions, self.minute = bars, [], [], 600
        self.info = SimpleNamespace(login=int(login), server=server, currency="BRL", margin_mode=1, trade_mode=trade_mode,
                                    trade_allowed=True, trade_expert=True, equity=equity, margin_free=equity)
        self.broker_accepts_sl = True

    def price(self):
        rows = [b for b in self.bars if b[0] <= self.minute]
        return rows[-1][4] if rows else self.bars[0][1]

    def account_info(self):
        return self.info

    def symbol_select(self, symbol, enable):
        return True

    def symbol_info(self, symbol):
        return SimpleNamespace(point=1.0, filling_mode=3, trade_tick_size=5.0)

    def symbol_info_tick(self, symbol):
        p = self.price()
        return SimpleNamespace(bid=p, ask=p + 5)

    def copy_rates_from_pos(self, symbol, timeframe, start, count):
        base = datetime(DAY.year, DAY.month, DAY.day, tzinfo=UTC)
        rows = [b for b in self.bars if b[0] <= self.minute]
        return [{"time": int((base + timedelta(minutes=m)).timestamp()), "open": o, "high": h, "low": l, "close": c}
                for m, o, h, l, c in rows][-count:]

    def order_calc_margin(self, order_type, symbol, volume, price):
        return 150.0

    def positions_get(self, symbol=None):
        return tuple(self.positions)

    def order_send(self, request):
        self.sent.append(dict(request))
        if request["action"] == self.TRADE_ACTION_SLTP:
            self.positions[0].sl = request["sl"]
            return SimpleNamespace(retcode=10009, comment="ok")
        if "position" in request:
            self.positions = []
        else:
            self.positions = [SimpleNamespace(ticket=77, magic=request["magic"], price_open=request["price"],
                                              volume=request["volume"], sl=request["sl"] if self.broker_accepts_sl else 0.0,
                                              type=0 if request["type"] == 0 else 1)]
        return SimpleNamespace(retcode=10009, comment="done")

    def history_deals_get(self, start, end, group=None):
        return [SimpleNamespace(magic=robot_module.DASH_MAGIC, profit=-51.0, commission=-1.0, fee=0.0)]


def breakout_day() -> list[tuple]:
    bars = [(m, 100000.0, 100010.0, 99990.0, 100000.0) for m in range(540, 629)]
    bars.append((629, 100000.0, 100600.0, 100000.0, 100500.0))
    bars += [(m, 100500.0, 100520.0, 100480.0, 100500.0) for m in range(630, 1080)]
    return bars


class RobotTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def make(self, api, mode="observe", cost=None, paper=0, confirm=True):
        settings = robot_module.Settings(mode=mode, cost_per_round_trip=cost, cost_source="nota Genial" if cost else None,
                                         login="123", server="GenialInvestimentos-DayTrade",
                                         live_confirm="123:GenialInvestimentos-DayTrade" if confirm else None,
                                         data_dir=self.folder)
        store = robot_module.Store(self.folder)
        for i in range(paper):
            store.record({"kind": "paper", "event": "exit", "day": "2026-11-01", "net": 1.0})
        clock = lambda: datetime(DAY.year, DAY.month, DAY.day, api.minute // 60, api.minute % 60, tzinfo=B3)
        bot = robot_module.Robot(api, settings, store, now=clock)
        bot.symbol, bot.expires_on = "WING27", "2027-02-17"
        return bot, store

    def run_until(self, bot, api, last_minute):
        statuses = []
        for minute in range(600, last_minute + 1):
            api.minute = minute
            statuses.append(bot.step())
        return statuses

    def test_observe_never_sends_orders_and_records_paper(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api)
        statuses = self.run_until(bot, api, 1070)
        self.assertEqual(api.sent, [])
        self.assertIn("PAPER_ENTRY", statuses)
        exits = [e for e in store.entries() if e["event"] == "exit"]
        self.assertEqual(len(exits), 1)
        self.assertEqual(exits[0]["reason"], "FLAT")
        self.assertEqual(store.paper_trades(), 1)

    def test_live_is_blocked_without_cost_paper_record_or_capital(self):
        api = FakeMT5(breakout_day(), equity=100.0)
        bot, store = self.make(api, mode="live")
        statuses = self.run_until(bot, api, 640)
        self.assertIn("BLOCKED", statuses)
        self.assertEqual(api.sent, [])
        note = store.load_state(DAY)["notes"][-1]
        self.assertIn("costPerRoundTripBRL", note)
        self.assertIn("operações no modo observe", note)
        self.assertIn("Capital insuficiente", note)

    def test_live_refuses_another_account_and_demo(self):
        api = FakeMT5(breakout_day(), login="999", trade_mode=0)
        bot, _ = self.make(api, mode="live", cost=2.0, paper=30)
        self.run_until(bot, api, 640)
        self.assertEqual(api.sent, [])

    def test_live_enters_once_with_broker_stop_and_zeroes_at_1735(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api, mode="live", cost=2.0, paper=30)
        statuses = self.run_until(bot, api, 1070)
        entries = [r for r in api.sent if "position" not in r and r["action"] == api.TRADE_ACTION_DEAL]
        closes = [r for r in api.sent if "position" in r]
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["magic"], robot_module.DASH_MAGIC)
        self.assertEqual(entries[0]["volume"], 1.0)
        self.assertLess(entries[0]["sl"], entries[0]["price"])
        self.assertGreaterEqual(entries[0]["price"] - entries[0]["sl"], 250)
        self.assertEqual(len(closes), 1)
        self.assertIn("CLOSED", statuses)
        self.assertEqual(statuses.index("CLOSED"), 1055 - 600)  # 17:35
        exit_entry = [e for e in store.entries() if e.get("kind") == "live" and e["event"] == "exit"][0]
        self.assertEqual(exit_entry["reason"], "FLAT")
        self.assertAlmostEqual(exit_entry["net"], -52.0)

    def test_live_closes_if_broker_rejects_the_stop(self):
        api = FakeMT5(breakout_day())
        api.broker_accepts_sl = False
        original = api.order_send

        def refuse_sltp(request):
            if request["action"] == api.TRADE_ACTION_SLTP:
                api.sent.append(dict(request))
                return SimpleNamespace(retcode=10016, comment="invalid stops")
            return original(request)

        api.order_send = refuse_sltp
        bot, store = self.make(api, mode="live", cost=2.0, paper=30)
        self.run_until(bot, api, 632)
        self.assertEqual(api.positions, [])
        self.assertTrue(store.halt_file.exists())

    def test_loss_caps_block_the_next_entry(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api, mode="live", cost=2.0, paper=30)
        store.record({"kind": "live", "event": "exit", "day": "2026-12-05", "net": -280.0})
        self.run_until(bot, api, 640)
        self.assertEqual(api.sent, [])
        self.assertIn("mês", store.load_state(DAY)["notes"][-1])

    def test_stop_file_closes_the_position(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api, mode="live", cost=2.0, paper=30)
        self.run_until(bot, api, 640)
        self.assertEqual(len(api.positions), 1)
        store.stop_file.write_text("parar", encoding="utf-8")
        api.minute = 641
        self.assertEqual(bot.step(), "STOPPED")
        self.assertEqual(api.positions, [])

    def test_unknown_margin_blocks_live(self):
        api = FakeMT5(breakout_day())
        api.order_calc_margin = lambda *args: 0.0
        bot, store = self.make(api, mode="live", cost=2.0, paper=30)
        self.run_until(bot, api, 640)
        self.assertEqual(api.sent, [])
        self.assertIn("margem do contrato", store.load_state(DAY)["notes"][-1])

    def test_report_summarises_paper_days(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api)
        self.run_until(bot, api, 1070)
        text = robot_module.report_text(store)
        self.assertIn("Pregões acompanhados: 1", text)
        self.assertIn("Simuladas (observe): 1 operações", text)

    def test_end_of_day_keeps_candles_and_reviews(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api)
        statuses = self.run_until(bot, api, 1075)
        self.assertIn("ARCHIVED", statuses)
        self.assertEqual(api.sent, [])
        self.assertTrue(list((self.folder / "candles").glob("2026-12-22-WING27-M1.csv")))
        day = json.loads(store.days_file.read_text(encoding="utf-8").splitlines()[0])
        self.assertEqual(day["side"], 1)
        self.assertIn("Revisão", (self.folder / "revisao.txt").read_text(encoding="utf-8"))
        self.assertFalse(store.halt_file.exists())
        # the saved candles feed the same backtest
        days = rule.load_csv(str(next((self.folder / "candles").glob("*.csv"))))
        self.assertEqual(len(rule.backtest(days, 2.0, 1).trades), 1)

    def test_review_pauses_real_money_when_worse_than_history(self):
        store = robot_module.Store(self.folder)
        with store.days_file.open("w", encoding="utf-8") as handle:
            for i in range(14):
                handle.write(json.dumps({"day": f"2027-01-{i + 1:02d}", "side": 1, "net": -54.0}) + "\n")
        text, below = robot_module.review_text(store)
        self.assertTrue(below)
        self.assertIn("ALERTA", text)

    def test_late_start_skips_the_day(self):
        api = FakeMT5(breakout_day())
        bot, store = self.make(api, mode="live", cost=2.0, paper=30)
        api.minute = 700
        self.assertEqual(bot.step(), "DONE_FOR_TODAY")
        self.assertEqual(api.sent, [])

    def test_default_config_is_observe_and_safe(self):
        settings = robot_module.Settings.load(env={})
        self.assertEqual(settings.mode, "observe")
        self.assertIsNone(settings.cost_per_round_trip)
        self.assertLessEqual(settings.planned_loss(), settings.max_loss_per_trade)


if __name__ == "__main__":
    unittest.main()
