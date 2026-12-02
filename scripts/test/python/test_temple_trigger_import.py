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
from content import alexandria_npcs as characters
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
import later_fixtures
from content import later_tables
from content import later_world_import as later
from content import temple_trigger_import as triggers


# ================
# attendant_archive
#
# One synthetic VSRO characterdata table: the two attendant rows in the
# 104-column later layout and the NPC class the server admits.
# ================
def attendant_archive(rows):
	data = {"characterdata.txt": later_fixtures.utf16(rows)}
	return later_tables.Archive(lambda name: data[name], lambda name: name in data, "fixture")


# ================
# vsro_character_row
# ================
def vsro_character_row(ref_id, code):
	row = ["0"] * 104
	row[triggers.characters.SERVICE_COLUMN] = "1"
	row[triggers.characters.ID_COLUMN] = str(ref_id)
	row[triggers.characters.CODENAME_COLUMN] = code
	row[triggers.characters.NAME_KEY_COLUMN] = "SN_" + code
	row[triggers.characters.CHAR_BIT_COLUMN] = "1"
	row[triggers.characters.TID_COLUMNS[0]] = "1"
	row[triggers.characters.TID_COLUMNS[1]] = "2"
	row[triggers.characters.TID_COLUMNS[2]] = "2"
	row[triggers.characters.SCALE_COLUMN] = "100"
	row[triggers.characters.MODEL_COLUMN] = "npc\\attendant.bsr"
	return row


# ================
# vsro_text_row
# ================
def vsro_text_row(symbol):
	return ["1", symbol, "korean", "", "chinese", "german", "japanese", "English", "x", "y", "z"]


# ================
# staging_fixture
#
# A textdata tree the trigger importer stages into, and the synthetic
# client it reads: a native character and skill shard, the gate and
# attendant rows, and their name rows.
# ================
def staging_fixture(base):
	native, output = base / "native", base / "out"
	text = output / triggers.TEXT_ROOT
	text.mkdir(parents=True)
	later_fixtures.write_sharded(text, "characterdata.txt", {"characterdata_native.txt": []})
	later_fixtures.write_sharded(text, "skilldata.txt", {"skilldata_native.txt": []})
	(text / "textdataname.txt").write_bytes(later_fixtures.utf16([
		["1", "SN_NATIVE", "native", "", "", "", "", "", "Native", ""],
	]))
	(text / "textuisystem.txt").write_bytes(later_fixtures.utf16([
		["1", "UIIT_NATIVE", "native", "", "", "", "", "", "Native", ""],
	]))
	(text / "skilleffect.txt").write_bytes(later_fixtures.utf16([
		["#section", "characterinfo"], ["#section", "skillaniset"],
	]))
	data = {
		"characterdata.txt": later_fixtures.utf16([
			vsro_character_row(36099, "STRUCTURE_GOD_TEST"),
			vsro_character_row(36033, "NPC_FWORLD_RECALL_PARTY"),
			vsro_character_row(36032, "NPC_INS_EXIT_TELEPORT"),
		]),
		"textdata_object.txt": later_fixtures.utf16([
			vsro_text_row("SN_STRUCTURE_GOD_TEST"),
			vsro_text_row("SN_NPC_FWORLD_RECALL_PARTY"),
			vsro_text_row("SN_NPC_INS_EXIT_TELEPORT"),
		]),
		"skilldata.txt": later_fixtures.index("skilldata_1.txt"),
		"skilldata_1.txt": later_fixtures.utf16([]),
		"skilleffect.txt": later_fixtures.utf16([
			["#section", "characterinfo"], ["#section", "skillaniset"],
		]),
	}
	read = later_tables.Archive(lambda name: data[name], lambda name: name in data, "fixture")
	return native, output, text, read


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
	# test_attendant_source_closure
	# ================
	def test_attendant_source_closure(self):
		source = json.loads(triggers.ATTENDANT_SOURCE.read_text(encoding="utf-8"))
		self.assertEqual(source["format"], triggers.ATTENDANT_FORMAT)
		self.assertEqual(sorted(int(world) for world in source["worlds"]), list(range(63, 85)))
		self.assertEqual(sum(len(rows) for rows in source["worlds"].values()), 132)
		counts = {}
		for rows in source["worlds"].values():
			for row in rows:
				counts[row["codeName"]] = counts.get(row["codeName"], 0) + 1
		self.assertEqual(counts, {"NPC_FWORLD_RECALL_PARTY": 92, "NPC_INS_EXIT_TELEPORT": 40})
		self.assertEqual(source["worlds"]["63"][0]["nest"], 30044)
		self.assertEqual(source["worlds"]["63"][0]["region"], 32484)

	# ================
	# test_model_seeds_sit_under_res
	#
	# The attendants' and gates' model column names a path relative to the
	# archive's res/ folder; the closure seed must carry the prefix, or the
	# walk misses every model.
	# ================
	def test_model_seeds_sit_under_res(self):
		rows = [vsro_character_row(36032, "NPC_INS_EXIT_TELEPORT")]
		self.assertEqual(triggers.shared.character_model_seeds(rows, triggers.characters.MODEL_COLUMN),
			{("Data", "res/npc/attendant.bsr")})

	# ================
	# test_attendant_refs_select_the_two_kinds
	# ================
	def test_attendant_refs_select_the_two_kinds(self):
		read = attendant_archive([
			vsro_character_row(36033, "NPC_FWORLD_RECALL_PARTY"),
			vsro_character_row(36032, "NPC_INS_EXIT_TELEPORT"),
		])
		refs = triggers.attendant_refs(later_tables.characters(read))
		self.assertEqual(sorted(refs), sorted(triggers.ATTENDANT_KINDS))
		self.assertEqual(int(refs["NPC_FWORLD_RECALL_PARTY"][triggers.characters.ID_COLUMN]), 36033)
		missing = attendant_archive([vsro_character_row(36033, "NPC_FWORLD_RECALL_PARTY")])
		with self.assertRaisesRegex(ValueError, "missing v1.188 attendant NPC row"):
			triggers.attendant_refs(later_tables.characters(missing))
		monster = vsro_character_row(36032, "NPC_INS_EXIT_TELEPORT")
		monster[triggers.characters.TID_COLUMNS[2]] = "1"
		with self.assertRaisesRegex(ValueError, "missing v1.188 attendant NPC row"):
			triggers.attendant_refs(later_tables.characters(attendant_archive([monster])))

	# ================
	# test_attendant_staging_and_off_removes_it
	#
	# Stage the two attendant rows beside a gate through the real
	# stage_kinds: the gate keeps the id a gate-only clean allocation
	# gives it, the attendants allocate after it, and the off path
	# removes the shard, names, model and placement file through the
	# marker with both switches off.
	# ================
	def test_attendant_staging_and_off_removes_it(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, text, read = staging_fixture(base)
			gate = "STRUCTURE_GOD_TEST"
			refs = triggers.attendant_refs(later_tables.characters(read))
			refs[gate] = characters.convert_character(vsro_character_row(36099, gate))
			staged = later.stage_kinds("attendants", read, refs, text, {},
				triggers.CHARACTER_SHARD, triggers.SKILL_SHARD, lambda code: code == gate,
				allocation_order=[gate])
			gate_id = int(refs[gate][1])
			self.assertEqual(gate_id, cap110.allocate_characters(set(), [gate], {}, {})[gate])
			for code in triggers.ATTENDANT_KINDS:
				self.assertGreater(int(refs[code][1]), gate_id)
			self.assertTrue((text / triggers.CHARACTER_SHARD).exists())
			self.assertIn(triggers.CHARACTER_SHARD.lower(),
				[row[0].lower() for row in tables.table_rows((text / "characterdata.txt").read_bytes()) if row])
			names = [row[1] for row in tables.table_rows((text / "textdataname.txt").read_bytes()) if len(row) > 1]
			self.assertIn("SN_NPC_FWORLD_RECALL_PARTY", names)
			self.assertIn("SN_NPC_INS_EXIT_TELEPORT", names)

			(text / triggers.ATTENDANT_FILE).write_bytes(triggers.ATTENDANT_SOURCE.read_bytes())
			asset = output / "Data_extracted" / "res" / "attendant.bsr"
			asset.parent.mkdir(parents=True, exist_ok=True)
			asset.write_bytes(b"later")
			marker = {**staged, "assets": [{"source": "later", "archive": "Data", "path": "res/attendant.bsr"}]}
			(output / triggers.MARKER).write_text(json.dumps(marker), encoding="utf-8")

			env = {"SRO_FORGOTTEN_WORLD_ENTRY": "off", "SRO_CAP110_TEMPLE": "off"}
			self.assertEqual(triggers.add_temple_triggers(None, native, output, env), {"enabled": False})
			self.assertFalse((text / triggers.CHARACTER_SHARD).exists())
			self.assertNotIn(triggers.CHARACTER_SHARD.lower(),
				[row[0].lower() for row in tables.table_rows((text / "characterdata.txt").read_bytes()) if row])
			names = [row[1] for row in tables.table_rows((text / "textdataname.txt").read_bytes()) if len(row) > 1]
			self.assertNotIn("SN_NPC_FWORLD_RECALL_PARTY", names)
			self.assertNotIn("SN_NPC_INS_EXIT_TELEPORT", names)
			self.assertFalse((text / triggers.ATTENDANT_FILE).exists())
			self.assertFalse(asset.exists())
			self.assertFalse((output / triggers.MARKER).exists())

	# ================
	# test_attendants_allocate_after_the_gates
	#
	# The ordering helper the staging uses: a clean allocation with and
	# without the attendants gives the gate kinds the same ids, and the
	# attendants take ids after them.
	# ================
	def test_attendants_allocate_after_the_gates(self):
		gates = ["STRUCTURE_GOD_ALPHA", "STRUCTURE_GOD_OMEGA"]
		attendants = list(triggers.ATTENDANT_KINDS)
		without = later.allocation_codes(sorted(gates), sorted(gates))
		with_attendants = later.allocation_codes(sorted(gates + attendants), sorted(gates))
		self.assertEqual(with_attendants[:len(gates)], without)
		self.assertEqual(sorted(with_attendants[len(gates):]), sorted(attendants))
		clean = cap110.allocate_characters(set(), without, {}, {})
		staged = cap110.allocate_characters(set(), with_attendants, {}, {})
		self.assertEqual({code: staged[code] for code in gates}, clean)
		last_gate = max(clean.values())
		for code in attendants:
			self.assertGreater(staged[code], last_gate)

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
			(text / triggers.ATTENDANT_FILE).write_text("{}\n", encoding="utf-8")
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
			self.assertFalse((text / triggers.ATTENDANT_FILE).exists())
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
