"""
===========================================================================

test_beta_progression.py - isolate alts and preserve missing samples

===========================================================================
"""

import datetime as dt
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from scripts.analysis.beta_progression import HOUR, report


class BetaProgressionTest(unittest.TestCase):
    def test_cohort(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.seed(root)
            sample = report(root, HOUR, 9 * HOUR + 1)
            self.assertNotIn("private", json.dumps(sample))
            first = sample["firstSurviving"]
            self.assertEqual(first["connectedHoursTo90"]["p50"], 3.5)
            self.assertEqual(first["wallHoursTo90"]["p50"], 4)
            self.assertEqual(first["unspentSPAt90"]["p50"], 0)
            self.assertEqual(first["goldAt90"]["p50"], 5000000000)
            self.assertEqual(first["created"], 1)
            self.assertEqual(sample["alts"]["created"], 2)
            self.assertEqual(sample["alts"]["missingTiming"], 1)
            farm = sample["farmAfterFirst90"]
            self.assertEqual(farm["accounts"], 1)
            self.assertEqual(farm["characterHours"], 2)
            self.assertEqual(farm["perHour"]["gear"]["p50"], 1.5)
            self.assertEqual(farm["totalRare"], 1)
            self.assertEqual(farm["perHour"]["gross"]["p50"], 175)
            self.assertEqual(report(root, 3 * HOUR, 4 * HOUR)["firstSurviving"]["created"], 0)

    def seed(self, root):
        db = sqlite3.connect(root / "state.db")
        db.executescript("""
            CREATE TABLE characters(id,name_lower,record);
            CREATE TABLE economy_ledger_char_hours(hour_ms,char_id,reason,n,total);
            CREATE TABLE item_ledger_char_hours(hour_ms,char_id,door,item,total);
        """)
        start = dt.datetime.fromtimestamp(3600, dt.timezone.utc).isoformat()
        for actor, name in enumerate(("hero", "alt", "early"), 1):
            levels = {"60": 2*HOUR, "70": 3*HOUR, "80": 4*HOUR, "90": 5*HOUR} if actor < 3 else {}
            db.execute("INSERT INTO characters VALUES(?,?,?)", (actor, name, json.dumps({
                "accountId": "private", "createdAt": start, "levelReachedAt": levels})))
        for hour, n in [(4, 150), (6, 150), (7, 150), (8, 149), (9, 300)]:
            db.execute("INSERT INTO economy_ledger_char_hours VALUES(?,1,'monster_gold',?,150)", (hour*HOUR, n))
        db.execute("INSERT INTO economy_ledger_char_hours VALUES(?,1,'npc_sale',1,50)", (6*HOUR,))
        for door, item, count in [("pickup-item", "ITEM_EU_A_RARE", 1), ("cos-ground-item", "ITEM_CH_A", 2),
                                  ("shop", "ITEM_CH_B", 5), ("pickup-item", "ITEM_ETC", 3)]:
            db.execute("INSERT INTO item_ledger_char_hours VALUES(?,1,?,?,?)", (6*HOUR, door, item, count))
        db.commit()
        db.close()
        db = sqlite3.connect(root / "history.sqlite")
        db.executescript("""
            CREATE TABLE intervals(account,character,start,finish);
            CREATE TABLE events(account,character,at,kind,data);
        """)
        for a,b in [(0,2), (1,3), (3.5,6)]:
            db.execute("INSERT INTO intervals VALUES('private','Hero',?,?)", (a*HOUR,b*HOUR))
        db.execute("INSERT INTO intervals VALUES('other','alt',0,?)", (8*HOUR,))
        for extra in (0, 100000):
            fields = {"level":"90", "skillPoints":str(extra), "gold":"5000000000"}
            db.execute("INSERT INTO events VALUES('private','Hero',?,'character_level',?)",
                       (5*HOUR+extra, json.dumps({"fields": fields})))
        db.commit()
        db.close()
