"""
===========================================================================

test_temple_trigger_import.py - the committed projection and the off path

===========================================================================
"""
import json
import tempfile
import unittest
from pathlib import Path

import script_paths  # noqa: F401
import import_vsro_alexandria as tables
import later_fixtures
import temple_trigger_import as triggers


# ================
# TempleTriggerImportTest
# ================
class TempleTriggerImportTest(unittest.TestCase):
	# ================
	# test_source_closure
	# ================
	def test_source_closure(self):
		source = json.loads(triggers.SOURCE.read_text(encoding="utf-8"))
		self.assertEqual(source["format"], "opensro-temple-trigger-source-v1")
		self.assertEqual(sorted(int(world) for world in source["worlds"]), list(range(63, 85)))
		triggers_in_worlds = sum(len(rows) for rows in source["worlds"].values())
		self.assertEqual(triggers_in_worlds, 350)
		self.assertEqual(len(source["hives"]), 320)
		self.assertEqual(len(source["zones"]), 52)
		self.assertEqual(len(source["activeNests"]), 512)
		self.assertIn("UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", source["notices"])
		self.assertEqual(source["hives"]["679"], {"nests": [30121], "total": 1})
		self.assertEqual(source["zones"]["POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1"],
			{"id": 236, "structure": "STRUCTURE_GOD_BIG_GATE_TOGUI_1", "param1": 4, "param2": 2})
		hive = next(row for row in source["worlds"]["63"] if row["condition"] == {"kind": "HIVE_KILL", "hive": 679})
		self.assertEqual([action["nest"] for action in hive["actions"]], list(range(30115, 30121)))
		gate = next(row for row in source["worlds"]["63"] if row["id"] == 20)
		self.assertEqual([action["kind"] for action in gate["actions"]],
			["SWITCH_EVENTZONE", "MESSAGE_NOTIFY_WINDOW", "MESSAGE_SYSTEM_WINDOW"])
		self.assertEqual(gate["actions"][0]["zone"], "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1")
		self.assertEqual(gate["actions"][1]["text"], "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR")

	# ================
	# test_load_monster_rarity
	#
	# NUM_INPUT_1 of LOAD_MONSTER is the spawn rarity, not an unused
	# input: every shipped row holds its named monster's own
	# _RefObjCommon.Rarity (0, 1 or 6), as the v1.188 trace reads it
	# (trigger-load-monster-v1188.md claim 6).
	# ================
	def test_load_monster_rarity(self):
		source = json.loads(triggers.SOURCE.read_text(encoding="utf-8"))
		rows = [action for world in source["worlds"].values() for trigger in world
			for action in trigger["actions"] if action["kind"] == "LOAD_MONSTER"]
		self.assertEqual(len(rows), 8)
		for action in rows:
			self.assertIn(action["rarity"], (0, 1, 6), action["codeName"])
			self.assertEqual(action["rarity"], action["monsterRarity"], action["codeName"])
		by_name = {action["codeName"]: action["rarity"] for action in rows}
		self.assertEqual(by_name, {
			"MOB_GOD_GHOST_CURSE_A1": 0, "MOB_GOD_GHOST_CURSE_A2": 1,
			"MOB_GOD_GHOST_CURSE_A3": 6, "MOB_GOD_GHOST_CURSE_A4": 6,
			"MOB_GOD_GHOST_CURSE_B1": 0, "MOB_GOD_GHOST_CURSE_B2": 1,
			"MOB_GOD_GHOST_CURSE_B3": 6, "MOB_GOD_GHOST_CURSE_B4": 6,
		})

	# ================
	# test_off_path_removes_its_rows
	# ================
	def test_off_path_removes_its_rows(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output = base / "native", base / "out"
			text = output / triggers.TEXT_ROOT
			text.mkdir(parents=True)
			(text / "eventzonedata.txt").write_bytes(later_fixtures.utf16([
				["1", "1", "GATE_NATIVE", "TELEPORT", "0", "0", "0", "0", "0", "GATE_NATIVE", "xxx"],
				["1", "236", "POS_STRUCTURE_GOD_BIG_GATE_TOGUI_1", "OBJECT", "4", "2", "0", "0", "0",
					"STRUCTURE_GOD_BIG_GATE_TOGUI_1", "xxx"],
			]))
			later_fixtures.write_sharded(text, "characterdata.txt", {triggers.CHARACTER_SHARD: []})
			later_fixtures.write_sharded(text, "skilldata.txt", {triggers.SKILL_SHARD: []})
			(text / "textdataname.txt").write_bytes(later_fixtures.utf16([
				["1", "SN_NATIVE", "native", "", "", "", "", "", "", "native"],
				["1", "SN_STRUCTURE_BIG_GATE_01", "gate", "", "", "", "", "", "", "gate"],
			]))
			(text / "textuisystem.txt").write_bytes(later_fixtures.utf16([
				["1", "UIIT_NATIVE", "native", "", "", "", "", "", "Native", ""],
				["1", "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR", "door", "", "", "", "", "",
					"The blocked door has been opened.", ""],
			]))
			(text / "skilleffect.txt").write_bytes(later_fixtures.utf16([
				["#section", "characterinfo"], ["#section", "skillaniset"]]))
			(text / triggers.TRIGGER_FILE).write_text("{}\n", encoding="utf-8")
			ifo = output / triggers.ZONE_IFO
			ifo.parent.mkdir(parents=True, exist_ok=True)
			ifo.write_text("JMXVOBJI1000\n0\n", encoding="latin1")
			self.assertEqual(triggers.ZONE_IFO, "Data_extracted/navmesh/objectstring.god.portonly.ifo")
			asset = output / "Data_extracted" / "res" / "gate.bsr"
			asset.parent.mkdir(parents=True, exist_ok=True)
			asset.write_bytes(b"later")
			marker = {
				"zoneIds": [236],
				"nameSymbols": ["SN_STRUCTURE_BIG_GATE_01"],
				"uiTexts": ["UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR"],
				"assets": [{"source": "later", "archive": "Data", "path": "res/gate.bsr"}],
			}
			(output / triggers.MARKER).write_text(json.dumps(marker), encoding="utf-8")
			self.assertEqual(triggers.add_temple_triggers(None, native, output, {}), {"enabled": False})
			rows = [row for row in tables.table_rows((text / "eventzonedata.txt").read_bytes()) if len(row) > 1]
			self.assertEqual([row[1] for row in rows], ["1"])
			self.assertFalse((text / triggers.TRIGGER_FILE).exists())
			self.assertFalse((text / triggers.CHARACTER_SHARD).exists())
			self.assertFalse((text / triggers.SKILL_SHARD).exists())
			self.assertFalse(ifo.exists())
			self.assertFalse(asset.exists())
			self.assertFalse((output / triggers.MARKER).exists())
			self.assertEqual([row[1] for row in tables.table_rows((text / "textdataname.txt").read_bytes()) if len(row) > 1],
				["SN_NATIVE"])
			self.assertEqual([row[1] for row in tables.table_rows((text / "textuisystem.txt").read_bytes()) if len(row) > 1],
				["UIIT_NATIVE"])


if __name__ == "__main__":
	unittest.main()
