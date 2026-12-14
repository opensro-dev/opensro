"""Exercise the seven-day report against synthetic item and sale ledgers."""
import json
import sqlite3
import unittest

import gacha_week as audit

SUN = "ITEM_EVENT_CH_SWORD_09_C_RARE"
MOON = "ITEM_EU_W_CLOTHES_09_FA_B_RARE"


class GachaReport(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE market_sales(listing_id,at_ms,price,fee,codename,buyer_account,currency);
            CREATE TABLE market_listings(id,seller_account,item);
            CREATE TABLE item_ledger(at_ms,char_id,door,item,count);
            CREATE TABLE item_ledger_char_hours(hour_ms,char_id,door,item,total);
        """)
        self.start = audit.RESET
        self.end = self.start + 7 * audit.DAY

    def test_completed_days_and_no_identities(self):
        self.db.executemany("INSERT INTO item_ledger VALUES(?,?,?,?,?)", [
            (self.start - 1, 1, "gacha-roll", audit.CARD, -1),
            (self.start, 2, "gacha-roll", audit.CARD, -1),
            (self.end, 1, "gacha-exchange", SUN, 1),
            (self.end - 1, 2, "gacha-exchange", SUN, 1)])
        self.db.execute("INSERT INTO item_ledger_char_hours VALUES(?,?,?,?,?)",
                        (self.start, 2, "cos-ground-item", audit.CARD, 2))
        for i, label in enumerate([SUN, SUN, MOON, SUN]):
            self.db.execute("INSERT INTO market_listings VALUES(?,?,?)",
                            (i, "private-seller", json.dumps({"rewardSale": i < 2})))
            self.db.execute("INSERT INTO market_sales VALUES(?,?,?,?,?,?,?)",
                            (i, self.start, i + 1, 0, label, "private-buyer", "gold"))
        result = audit.report(self.db, self.end + 1)
        self.assertNotIn("private-", json.dumps(result))
        self.assertEqual(result["d9_redemptions"], {"Sun": 1})
        self.assertEqual(result["cards_spent"]["units"], 1)
        self.assertEqual(result["ground_cards"]["units"], 2)
        self.assertEqual(result["earned_d9"]["repeat_pairs"], 1)
        self.assertEqual(result["earned_d9"]["one_gold"], 1)
        self.assertEqual(result["earned_d9"]["unverified_event_sale"], 1)
        self.assertEqual(result["d9_gold"]["earned_Sun"]["median"], 1.5)
        self.assertEqual(result["d9_gold"]["ordinary_Moon"]["n"], 1)
        self.assertEqual(result["d9_gold"]["ordinary_Moon"]["days_below_review_level"], ["1970-01-01"])


if __name__ == "__main__":
    unittest.main()
