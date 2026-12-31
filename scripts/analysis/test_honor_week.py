"""
===========================================================================

test_honor_week.py - the first-week report must neither pool alts nor hide zeros

===========================================================================
"""

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from scripts.analysis.honor_week import DAY, HOUR, day_start, identity, report, stamp, renewal_pace


class HonorWeekTest(unittest.TestCase):
    def test_premium_uses_a_single_wallet(self):
        rows = {1: [(0, 20)], 2: [(0, 20)], 3: [(0, 35)]}
        pace = renewal_pace({"a", "b", "c"}, {1: "a", 2: "a", 3: "b"}, rows, 7 * DAY)
        self.assertEqual(pace["on_28_day_pace"][140], 1)
        self.assertEqual(pace["best_character_recurring"]["zero"], 1)

    def test_scoped_report(self):
        with tempfile.TemporaryDirectory() as root:
            db = Path(root) / "state.db"
            connection = sqlite3.connect(db)
            connection.execute("""CREATE TABLE honor_ledger
                (seq INTEGER PRIMARY KEY,division,account_id,char_id,at_ms,source,ref,
                 balance_delta,weekly_delta,balance_after)""")
            start = day_start(1797074731741)
            owner = "do-not-export-this"
            rival = "9" * 32
            events = [
                (owner, 1, start-1, "attendance", "", 2, 2, 2),
                (owner, 1, start, "battlearena", "", 30, 30, 32),
                (owner, 2, start, "achievement-1", "", 30, 0, 30),
                (owner, 1, start+1, "shop", "mall1/x2/item/ITEM_A", -10, 0, 22),
                ("", 3, start, "achievement-2", "", 10, 0, 10),
                (owner, 1, start+DAY, "queue-duel", "settled/1/pvp-1/"+rival, 2, 0, 24),
                (owner, 1, start+DAY+1, "queue-duel", "settled/2/pvp-1/"+rival, 2, 0, 26),
                (owner, 1, start+DAY+2, "battlearena", "", 30, 30, 56),
                (owner, 1, start+DAY+3, "contested-caravan", "settled/3/thief-ai/"+rival, 2, 0, 58),
                ("late", 4, start+3*DAY-1, "achievement-2", "", 60, 0, 60),
                (owner, 1, start+3*DAY, "battlearena", "", 50, 50, 106),
            ]
            connection.executemany("INSERT INTO honor_ledger VALUES(NULL,'beta',?,?,?,?,?,?,?,?)", events)
            connection.commit()
            connection.close()
            folder = db.parent / "honor-observations"
            folder.mkdir()
            values = {"online": HOUR, "active": HOUR, "present": 0}
            data = {"minute": start//60000, "events": {"monitor/heartbeat": 1, "queue-duel/duplicate": 2},
                    "time": {identity(owner): values, identity("zero"): values}}
            (folder / (stamp(start)[:10]+".jsonl")).write_text(json.dumps(data)+"\n{", encoding="utf-8")
            output = report(db, "beta", start, start+3*DAY)
            self.assertNotIn(owner, json.dumps(output))
            self.assertNotIn(rival, json.dumps(output))
            self.assertNotIn(identity(owner), json.dumps(output))
            first = output["days"][0]
            self.assertEqual(first["earned"], 60)
            self.assertEqual(first["net"], 50)
            self.assertEqual(first["per_account_including_zero"]["active_1min"]["zero"], 1)
            self.assertEqual(first["per_earning_character"]["p100"], 30)
            self.assertEqual(first["price_reach_from_first_credit"]["all"][60]["reached"], 0)
            self.assertEqual(first["purchases"]["ITEM_A"]["packs"], 2)
            self.assertEqual(first["excluded_missing_account_delta"]["achievement-2"], 10)
            period = output["period"]
            self.assertEqual(period["coverage"]["bad_lines"], 1)
            self.assertEqual(period["observations"]["queue-duel/duplicate"], 2)
            self.assertEqual(period["payments_per_directed_rival"]["queue-duel"]["p100"], 2)
            self.assertEqual(period["weekly_score_added"], 60)
            self.assertEqual(period["coverage"]["unclassified_rivals"], 0)
            self.assertEqual(period["earning_sources"]["contested-caravan/thief-ai"]["points"], 2)
            self.assertEqual(period["payments_per_directed_rival"]["contested-caravan"]["n"], 0)
            goals = period["price_reach_from_first_credit"]["all"][60]
            self.assertEqual(goals["reached"], 2)
            self.assertEqual(goals["observed_48h"], 2)
            self.assertEqual(goals["reached_in_24h"], 0)
            self.assertEqual(goals["reached_in_48h"], 1)


if __name__ == "__main__":
    unittest.main()
