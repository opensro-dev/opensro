"""
===========================================================================

test_daily_quest_tables.py - the daily quests' client rows (#6167)

Port-only, custom. The importer stages, from the server's daily-quest
table, one questdata row, one questcontentsdata row and the quest's
texts per daily; a rebuild restages without duplicates; a removed row
leaves; the off path restores every table; a quest id the tree already
uses refuses the build.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import json
import tempfile
import unittest
from pathlib import Path

import later_fixtures
from content import daily_quest_tables as dailies
from content import later_world_import

CODE = "QSP_PORT_DAILY_T"
OTHER = "QSP_PORT_DAILY_U"
NATIVE_QUEST = ["1", "3", "QNO_CH_SMITH_1", "0", "k", "SN_QNO_CH_SMITH_1", "xxx", "xxx", "xxx", "xxx", "xxx"]
NATIVE_CONTENTS = ["QNO_CH_SMITH_1", "k", "0", "xxx", "1", "SN_CON_QNO_CH_SMITH_1"] + ["xxx"] * 7
NATIVE_TEXT = ["1", "SN_QNO_CH_SMITH_1", "k", "", "", "", "", "", "Smith", "", ""]
TEXTS = {"title": "Daily: T", "objective": "Hunt (%d/5)", "offer": "Go.", "complete": "Done.",
	"inventoryFull": "Full.", "countLimit": "Tomorrow.", "rewardTitle": "Daily: T", "rewardBody": "Hunt five."}


# ================
# table_row
# ================
def table_row(code, identity):
	return {"codename": code, "id": identity, "enabled": True, "npc": "NPC_CH_DAYMISSION", "minLevel": 1,
		"objective": {"kind": "kill", "monsters": ["MOB_CH_MANGNYANG"], "count": 5},
		"rewards": {"exp": 1, "skillPoints": 1, "honor": 1}, "text": dict(TEXTS)}


# ================
# DailyQuestTablesTest
# ================
class DailyQuestTablesTest(unittest.TestCase):
	# ================
	# setUp
	#
	# A variant tree holding one native quest, and a daily table beside it.
	# ================
	def setUp(self):
		temp = tempfile.TemporaryDirectory()
		self.addCleanup(temp.cleanup)
		base = Path(temp.name)
		self.native, self.output = base / "native", base / "out"
		pk2_fixture.native_client(self.native, {})
		self.text = pk2_fixture.variant_text(self.output)
		self.text.mkdir(parents=True)
		(self.text / "questdata.txt").write_bytes(later_fixtures.utf16([NATIVE_QUEST]))
		(self.text / "questcontentsdata.txt").write_bytes(later_fixtures.utf16([NATIVE_CONTENTS]))
		(self.text / "textquest.txt").write_bytes(later_fixtures.utf16([NATIVE_TEXT]))
		self.before = {name: self.rows(name) for name in dailies.TABLES}
		self.table = base / "daily-quests.json"
		self.write_table([table_row(CODE, 30002), table_row(OTHER, 30003)])

	def write_table(self, rows):
		self.table.write_text(json.dumps({"quests": rows}), encoding="utf-8")

	def rows(self, name):
		return dailies.tables.table_rows((self.text / name).read_bytes())

	def add(self):
		with later_world_import.open_variant("test", self.native, self.output) as variant:
			return dailies.add_daily_quests(variant, self.table)

	def remove(self):
		with later_world_import.open_variant("test", self.native, self.output) as variant:
			dailies.remove_daily_quests(variant)

	# ================
	# test_road_contracts_stage_once_and_roll_back
	# ================
	def test_road_contracts_stage_once_and_roll_back(self):
		self.table = dailies.TABLE_PATH
		self.add()
		self.add()
		chapters = [row for row in self.rows("questdata.txt") if row[2].startswith("QSP_PORT_ROAD_")]
		self.assertEqual(sorted(int(row[3]) for row in chapters), list(range(90, 100)))
		self.remove()
		self.assertEqual({name: self.rows(name) for name in self.before}, self.before)

	# ================
	# test_add_stages_rows_and_texts
	# ================
	def test_add_stages_rows_and_texts(self):
		summary = self.add()
		self.assertEqual(summary["quests"], [CODE, OTHER])
		quests = {row[2]: row for row in self.rows("questdata.txt")}
		self.assertEqual(quests[CODE], ["1", "30002", CODE, "1", CODE, "SN_" + CODE, "SN_PAY_" + CODE, "xxx",
			"SN_PAYCON_" + CODE, "xxx", "xxx"])
		self.assertEqual(quests["QNO_CH_SMITH_1"], NATIVE_QUEST)
		contents = {row[0]: row for row in self.rows("questcontentsdata.txt")}
		self.assertEqual(contents[CODE], [CODE, CODE, "3", "xxx", "1", "SN_CON_" + CODE + "_1"] + ["xxx"] * 7)
		text = {row[1]: row[8] for row in self.rows("textquest.txt")}
		talk = "SN_TALK_" + CODE
		want = {"SN_" + CODE: "Daily: T", "SN_CON_" + CODE + "_1": "Hunt (%d/5)", talk + "_01": "Go.",
			talk + "_05": "Full.", talk + "_06": "Done.", talk + "_CL": "Tomorrow.",
			"SN_PAY_" + CODE: "Daily: T", "SN_PAYCON_" + CODE: "Hunt five."}
		for key, english in want.items():
			self.assertEqual(text.get(key), english, key)
		self.assertEqual(text["SN_QNO_CH_SMITH_1"], "Smith")

	# ================
	# test_rebuild_does_not_duplicate
	# ================
	def test_rebuild_does_not_duplicate(self):
		self.add()
		first = {name: self.rows(name) for name in dailies.TABLES}
		self.add()
		self.assertEqual({name: self.rows(name) for name in dailies.TABLES}, first)

	# ================
	# test_removed_row_leaves
	# ================
	def test_removed_row_leaves(self):
		self.add()
		self.write_table([table_row(CODE, 30002)])
		self.add()
		self.assertNotIn(OTHER, {row[2] for row in self.rows("questdata.txt")})
		self.assertNotIn(OTHER, {row[0] for row in self.rows("questcontentsdata.txt")})
		self.assertNotIn("SN_" + OTHER, {row[1] for row in self.rows("textquest.txt")})

	# ================
	# test_remove_restores
	# ================
	def test_remove_restores(self):
		self.add()
		self.remove()
		self.assertEqual({name: self.rows(name) for name in dailies.TABLES}, self.before)
		self.assertFalse((self.output / dailies.MARKER).exists())

	# ================
	# test_id_collision_refuses
	# ================
	def test_id_collision_refuses(self):
		self.write_table([table_row(CODE, 3)])
		with self.assertRaisesRegex(ValueError, "id 3"):
			self.add()

	# ================
	# test_job_required_text_is_staged_only_with_its_row
	# ================
	def test_job_required_text_is_staged_only_with_its_row(self):
		job = table_row(OTHER, 30003)
		job["objective"] = {"kind": "jobwar"}
		job["text"]["jobRequired"] = "Join again."
		self.write_table([table_row(CODE, 30002), job])
		self.add()
		text = {row[1]: row[8] for row in self.rows("textquest.txt")}
		self.assertEqual(text.get("SN_TALK_" + OTHER + "_07"), "Join again.")
		self.assertNotIn("SN_TALK_" + CODE + "_07", text)
		self.assertEqual(len(dailies.symbols(CODE, TEXTS)), 8)

	# ================
	# test_shipped_table_carries_the_mock
	# ================
	def test_shipped_table_carries_the_mock(self):
		codes = [row["codename"] for row in dailies.read_table(dailies.TABLE_PATH)]
		self.assertIn("QSP_PORT_DAILY_CH_MANGNYANG", codes)


if __name__ == "__main__":
	unittest.main()
