"""
===========================================================================

test_temple_entry_import.py - bounded import and reference-remap contracts

===========================================================================
"""
import script_paths  # noqa: F401
import pk2_fixture
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import later_fixtures
from content import later_tables
from cap110 import cap110_monsters as cap110
from test_hunting2_import import later_row, skill_row

from content import temple_entry_import as entry
from build.import_temple_entry_evidence import FW_DROP_PAIRS, forgotten_world_drop


# ================
# TempleEntryImportTest
# ================
class TempleEntryImportTest(unittest.TestCase):
	# ================
	# test_closed_roster
	# ================
	def test_closed_roster(self):
		self.assertEqual(len(set(entry.KINDS)), 21)
		self.assertEqual(len(set(entry.HOLES)), 22)
		self.assertEqual({item for _, item in FW_DROP_PAIRS}, set(entry.HOLES))
		for monster, item in FW_DROP_PAIRS:
			self.assertTrue(forgotten_world_drop(monster, item))
			self.assertFalse(forgotten_world_drop(monster + "_OTHER", item))
			self.assertFalse(forgotten_world_drop(monster, item + "_OTHER"))

	# ================
	# test_off_and_pairing
	# ================
	def test_off_and_pairing(self):
		with tempfile.TemporaryDirectory() as temp:
			native, output = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			output.mkdir()
			self.assertEqual(entry.add_temple_entry(None, native, output, {}), {"enabled": False})
			with self.assertRaisesRegex(ValueError, "requires SRO_CAP110_TEMPLE"):
				entry.add_temple_entry(None, native, output, {entry.FLAG: "on"})

	# ================
	# test_extracted_source_closure
	# ================
	def test_extracted_source_closure(self):
		source = json.loads(entry.SOURCE.read_text(encoding="utf-8"))
		self.assertEqual({(row["monster"], row["item"]) for row in source["fixed"]}, FW_DROP_PAIRS)
		self.assertEqual(set(source["tactics"]), set(entry.KINDS[:7]) | {"MOB_GOD_GHOST_ENVY_A1"})
		# forgotten-world-envy-aggression-v1188.md claim 3: the Envy kinds'
		# original reference is aggressive with a 400 sight range.
		envy = source["tactics"]["MOB_GOD_GHOST_ENVY_A1"]
		self.assertEqual(envy["AggressType"], 0)
		self.assertEqual(envy["SightRange"], 400)
		for row in source["fixed"]:
			grade = int(row["item"].rsplit("_", 1)[1])
			self.assertAlmostEqual(row["probability"], (0.3, 0.2, 0.2, 0.1)[grade - 1])


	# ================
	# test_cooldown_setting
	#
	# The shard's named length wins; unset and out-of-range words keep
	# the native 300 minutes (#5690), as the keeper's parser does.
	# ================
	def test_cooldown_setting(self):
		self.assertEqual(entry.cooldown_ms({}), entry.NATIVE_COOLTIME_MS)
		self.assertEqual(entry.cooldown_ms({entry.COOLDOWN_FLAG: "30"}), 30 * 60 * 1000)
		self.assertEqual(entry.cooldown_ms({entry.COOLDOWN_FLAG: " 45 "}), 45 * 60 * 1000)
		self.assertEqual(entry.cooldown_ms({entry.COOLDOWN_FLAG: "300"}), entry.NATIVE_COOLTIME_MS)
		for word in ("0", "301", "thirty", "1.5"):
			self.assertEqual(entry.cooldown_ms({entry.COOLDOWN_FLAG: word}), entry.NATIVE_COOLTIME_MS)

	# ================
	# test_on_rebuild_and_off
	#
	# Exercise real table staging and remapping through the archive-reader
	# boundary; resource bytes and pin checking belong to their own suites.
	# ================
	def test_on_rebuild_and_off(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			pk2_fixture.native_client(native, {})
			text = pk2_fixture.variant_text(output)
			text.mkdir(parents=True)
			later.mkdir()
			for table in ("characterdata", "skilldata", "itemdata"):
				later_fixtures.write_sharded(text, table + ".txt", {table + "_5000.txt": []})
			(text / "textdataname.txt").write_bytes(later_fixtures.utf16([]))
			(text / "textuisystem.txt").write_bytes(later_fixtures.utf16([]))
			(text / "skilleffect.txt").write_bytes(later_fixtures.utf16([
				["#section", "characterinfo"], ["#section", "skillaniset"]]))
			kinds, skills, names = [], [], []
			for index, code in enumerate(entry.KINDS):
				row = later_row(code, "SN_" + code, 35, identity=36034 + index)
				row[0], row[52] = "1", "quest\\red_ins_quest_teleport.bsr"
				if index < 7:
					row[89] = str(32101 + index)
					skill = skill_row(32101 + index, "MSKILL_ENTRY_" + str(index))
					skill[69] = str(cap110.SUMMON_TAG)
					skill[70:78] = [str(36048 + index), "1", "4", "6", str(36048 + index), "1", "1", "1"]
					skills.append(skill)
				kinds.append(row)
				names.append(["1", "SN_" + code, code, "", "", "", "", "", "", code])
			holes = []
			for index, code in enumerate(entry.HOLES):
				row = ["0"] * 160
				row[0:3] = ["1", str(35883 + index), code]
				row[4:7] = ["xxx", "SN_" + code, "SN_" + code + "_DESC"]
				row[9:13] = entry.HOLE_TYPE
				row[52:55] = ["xxx", "item\\etc\\drop.bsr", "item\\etc\\hole.ddj"]
				row[133], row[136], row[137] = "INS_QUEST_TELEPORT", "18000000", "COOLTIME:0x00000071"
				holes.append(row)
				for symbol in row[5:7]:
					names.append(["1", symbol, code, "", "", "", "", "", "", code])
			for table, rows in (("characterdata", kinds), ("skilldata", skills), ("itemdata", holes)):
				later_fixtures.write_sharded(later, table + ".txt", {table + "_40000.txt": rows})
			(later / "textdata_object.txt").write_bytes(later_fixtures.utf16(names))
			for name in ("textdata_equip&skill.txt", "textdata_new.txt"):
				(later / name).write_bytes(later_fixtures.utf16([]))
			(later / "skilleffect.txt").write_bytes(later_fixtures.utf16(
				[["#section", "characterinfo"]] + [[code] + ["0"] * 12 for code in entry.KINDS]
				+ [["#section", "skillaniset"]]))
			(later / "textuisystem.txt").write_bytes(later_fixtures.utf16([
				["1", next(iter(entry.UI_SYMBOLS)), "town", "", "", "", "", "", "Outside town", ""]]))
			read = later_tables.Archive.tree(later)
			on = {entry.FLAG: "on", "SRO_CAP110_TEMPLE": "on"}
			with mock.patch.object(entry.tables, "require_vsro_pin"), \
				mock.patch.object(entry.avatars, "open_archives", return_value=({"Media": (None, None)}, {})), \
				mock.patch.object(entry.later_tables.Archive, "media", return_value=read), \
				mock.patch.object(entry.shared, "copy_asset_closure", return_value=[]), \
				mock.patch.object(entry.shared, "copy_resource_closure", return_value=[]) as closure:
				first = entry.add_temple_entry(base, native, output, on)
				second = entry.add_temple_entry(base, native, output, on)
				# A named cooldown rewrites the staged Holes' COOLTIME and
				# an out-of-range word keeps the native length (#5690); the
				# closing native pass restores the rows the asserts below
				# read.
				entry.add_temple_entry(base, native, output, {**on, entry.COOLDOWN_FLAG: "30"})
				cooled = entry.tables.table_rows((text / entry.ITEM_SHARD).read_bytes())
				entry.add_temple_entry(base, native, output, {**on, entry.COOLDOWN_FLAG: "301"})
				refused = entry.tables.table_rows((text / entry.ITEM_SHARD).read_bytes())
				entry.add_temple_entry(base, native, output, on)
			# The pillars' models are seeded under Data's res/ folder, where the
			# archive keeps them; a bare model column path misses.
			self.assertIn({("Data", "res/quest/red_ins_quest_teleport.bsr")},
				[call.args[0] for call in closure.call_args_list])
			self.assertEqual(first["characters"], second["characters"])
			self.assertEqual(first["items"], second["items"])
			self.assertEqual(len(first["characters"]), 21)
			self.assertEqual(len(first["items"]), 22)
			self.assertEqual(first["uiTexts"], sorted(entry.UI_SYMBOLS))
			self.assertEqual(first["uiTexts"], second["uiTexts"])
			self.assertEqual(entry.tables.table_rows((text / "textuisystem.txt").read_bytes())[0][8], "Outside town")
			staged_holes = entry.tables.table_rows((text / entry.ITEM_SHARD).read_bytes())
			for row in staged_holes:
				self.assertEqual(row[136:138], ["18000000", "COOLTIME:0x00000071"])
			for row in cooled:
				self.assertEqual(row[136:138], ["1800000", "COOLTIME:0x00000071"])
			for row in refused:
				self.assertEqual(row[136:138], ["18000000", "COOLTIME:0x00000071"])
			staged = entry.tables.table_rows((text / entry.SKILL_SHARD).read_bytes())
			self.assertEqual(len(staged), 7)
			for index, row in enumerate(staged):
				self.assertEqual(int(row[70]), first["characters"][entry.KINDS[14 + index]])
				self.assertEqual(row[71:78], ["1", "4", "6", row[70], "1", "1", "1"])
			self.assertEqual(len(json.loads((text / entry.REWARDS_FILE).read_text())["Fixed"]), 22)
			entry.add_temple_entry(None, native, output, {})
			self.assertEqual(entry.tables.table_rows((text / "textuisystem.txt").read_bytes()), [])
			for name in (entry.ITEM_SHARD, entry.CHARACTER_SHARD, entry.SKILL_SHARD,
				entry.REWARDS_FILE, "temple-entry-tactics.txt"):
				self.assertFalse((text / name).exists(), name)


if __name__ == "__main__":
	unittest.main()
