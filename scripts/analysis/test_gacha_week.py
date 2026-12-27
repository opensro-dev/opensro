"""Exercise the seven-day report against synthetic item and sale ledgers."""
import json
import sqlite3
from pathlib import Path
import unittest

import gacha_week as audit

SUN = "ITEM_EVENT_CH_SWORD_09_C_RARE"
MOON = "ITEM_EU_W_CLOTHES_09_FA_B_RARE"
BOSS = "MOB_CH_TIGERWOMAN"
BOSS_REF = 1954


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

    def test_final_transfer_counts_outgoing_only(self):
        self.db.execute("""CREATE TABLE trade_history(account_id,other_account_id,items_given,
                         items_received,gold_paid,gold_received,kind,at_ms)""")
        item = json.dumps([dict(refObjId=4, finalTransfer=True, quantity=1)])
        self.db.executemany("INSERT INTO trade_history VALUES(?,?,?,?,?,?,'exchange',?)", [
            ("sender", "recipient", item, "[]", 0, 100, self.start),
            ("recipient", "sender", "[]", item, 100, 0, self.start),
            ("sender", "recipient", item, "[]", 0, 0, self.start),
            ("sender", "recipient", item, item, 0, 5, self.start),
            ("sender", "recipient", item, "[]", 0, 2, self.end)])
        self.db.execute("INSERT INTO item_ledger VALUES(?,?,?,?,?)",
                        (self.start, 1, "prize-sibling-claim", SUN, 1))
        result = audit.transfers(self.db, self.start, self.end)
        self.assertEqual(result["sibling_claims"], 1)
        self.assertEqual(result["direct"]["pieces"], 3)
        self.assertEqual(result["direct"]["gifts"], 1)
        self.assertEqual(result["direct"]["mixed_pieces"], 1)
        self.assertEqual(result["single_prize_median_gold"], 100)
        self.assertNotIn("recipient", json.dumps(result))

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
        self.assertFalse(result["attribution"]["available"])
        self.assertEqual(result["d9_redemptions"], {"Sun": 1})
        self.assertEqual(result["cards_spent"]["units"], 1)
        self.assertEqual(result["ground_cards"]["units"], 2)
        self.assertEqual(result["earned_d9"]["repeat_pairs"], 1)
        self.assertEqual(result["earned_d9"]["one_gold"], 1)
        self.assertEqual(result["earned_d9"]["unverified_event_sale"], 1)
        self.assertEqual(result["d9_gold"]["earned_Sun"]["median"], 1.5)
        self.assertEqual(result["d9_gold"]["ordinary_Moon"]["n"], 1)
        self.assertEqual(result["d9_gold"]["ordinary_Moon"]["days_below_review_level"], ["1970-01-01"])


    def test_partial_coverage_and_delayed_prize(self):
        # Exercise the actual boot DDL and join keys, including cross-division reuse.
        go = Path(__file__).resolve().parents[2] / "apps/server/internal/data/store/gacha_audit.go"
        schema = go.read_text(encoding="utf-8").split("const gachaAuditSchema = "+chr(96))[1].split(chr(96))[0]
        self.db.executescript(schema)
        sun = "ITEM_EVENT_EU_W_LIGHT_10_BA_C_RARE"
        self.db.executemany("INSERT INTO item_ledger VALUES(?,?,?,?,?)", [
            (self.start, 1, "gacha-roll", audit.CARD, -3),
            (self.start, 1, "gacha-exchange", sun, 4)])
        self.db.execute("INSERT INTO market_listings VALUES(?,?,?)",
                        (1, "private-seller", json.dumps({"rewardSale": True})))
        self.db.execute("INSERT INTO market_sales VALUES(?,?,?,?,?,?,?)",
                        (1, self.start, 100, 1, sun, "private-buyer", "gold"))
        def event(card, stage, stamp, source="", won=True, qty=1, division="A", ref=92, target=sun):
            self.db.execute("INSERT INTO gacha_card_events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                            (division, card, stage, stamp, 777, source, 11, ref, target, 250,
                             1000/32768, won, 92, sun, qty))
        event("a", "drop", self.start-3, "unique", ref=BOSS_REF, target=BOSS)
        event("a", "issue", self.start-2, "unique")
        event("e", "drop", self.start, "unique", ref=BOSS_REF, target=BOSS)
        event("f", "drop", self.end-1, "unique", ref=BOSS_REF, target=BOSS)
        event("g", "drop", self.start, "unique", ref=0, target="")
        event("h", "drop", self.end, "unique", ref=BOSS_REF, target=BOSS)
        event("a", "roll", self.start-1, qty=2)
        event("a", "redeem", self.start, qty=2)
        event("a", "issue", self.start, "attendance", division="B")
        event("b", "issue", self.start, "jewel-box")
        event("b", "roll", self.start, won=False)
        event("c", "roll", self.end-1)
        event("c", "redeem", self.end)
        event("d", "issue", self.start-1, "honor-mall")
        event("d", "redeem", self.end-1)
        result = audit.report(self.db, self.end)
        self.assertEqual(result["d10_redemptions"], {"Sun": 4})
        self.assertEqual(result["earned_d10"]["fees_removed"], 1)
        self.assertNotIn("days_below_review_level", result["d10_gold"]["earned_Sun"])
        data = result["attribution"]
        self.assertEqual(data["unique_cards_dropped"], 3)
        self.assertEqual(data["unique_cards_by_monster"], [
            dict(monster_ref=BOSS_REF, monster=BOSS, cards=2),
            dict(monster_ref=0, monster="unknown", cards=1)])
        self.assertEqual(data["untracked_seals"], {"d10_Sun": 1})
        self.assertEqual(data["issued"], {"jewel-box": 1, "attendance": 1})
        self.assertEqual(data["untracked_rolls"], 1)
        funding = data["seal_funding"]["d10_Sun"]
        self.assertEqual(funding["unique"]["redeemed_units"], 2)
        self.assertEqual(funding["jewel-box"]["wins"], 0)
        self.assertEqual(funding["unknown"]["expected_wins"], 1000/32768)
        late = audit.report(self.db, self.end + 1, hours=24)["attribution"]
        self.assertEqual(late["rolls"][0]["source"], "unknown")
        self.assertEqual(len(late["redemptions"]), 1)
        self.assertEqual(late["redemptions"][0]["missing_roll"], 1)
        self.assertEqual(data["unknown_rolls"], 1)
        self.assertEqual([(r["source"], r["wins"]) for r in data["rolls"]],
                         [("jewel-box", 0), ("unknown", 1)])
        self.assertEqual([(r["source"], r["units"], r["earlier_roll"], r["missing_roll"])
                          for r in data["redemptions"]], [("honor-mall", 1, 0, 1), ("unique", 2, 1, 0)])
        self.assertNotIn("private-", json.dumps(result))


if __name__ == "__main__":
    unittest.main()
