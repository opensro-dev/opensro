"""
===========================================================================
test_cap110_quest_monsters.py - the monsters the Blue Berserk chains spawn.

They follow the quest switch and the max level at their chains' own band.

	py -3 -B -m unittest discover -s scripts/test/python

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import later_fixtures
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from cap110 import cap110_quest_monsters as quest_monsters
from cap110 import cap110_skill_effects as effects
from core import published_ids
from vsro import import_vsro_alexandria as tables
from test_hunting2_import import archive_bytes, skill_row


# ================
# later_row
#
# A later-client character row; the converter widens it to the v1.150 layout.
# ================
def later_row(code, service="1", skills=("31041", "31045")):
	row = ["0"] * 104
	row[0], row[1], row[2], row[3] = service, "23000", code, "korean"
	row[4], row[5] = "COS_GUARD", "SN_" + code
	row[83:83 + len(skills)] = skills
	return row


# ================
# write_client
#
# The VSRO client and the variant tree the quest monster pass reads: the
# later client's quest rows, their skills, effect rows and name texts,
# beside the tree's own native character row.
# ================
def write_client(base):
	native_row = ["0"] * 104
	native_row[1], native_row[2], native_row[5] = "100", "MOB_NATIVE", "SN_MOB_NATIVE"
	media = later_fixtures.sharded("characterdata.txt",
		{"characterdata_6000.txt": [later_row(code) for code in quest_monsters.MONSTERS]})
	media["skilldata.txt"] = later_fixtures.index("skilldata_6000.txt")
	media["skilldata_6000.txt"] = later_fixtures.utf16(
		[skill_row(31041, "MSKILL_QT_A"), skill_row(31045, "MSKILL_QT_B")])
	media["skilleffect.txt"] = later_fixtures.utf16(
		[["#section", "characterinfo"]] + [[code] + ["0"] * 12 for code in quest_monsters.MONSTERS]
		+ [["#section", "skillaniset"]])
	names = [["1", "SN_MOB_NATIVE", "Native"]] + [["1", "SN_" + code, code]
		for code in quest_monsters.MONSTERS]
	vsro, native, output = base / "vsro", base / "native", base / "out"
	vsro.mkdir()
	pk2_fixture.native_client(native, {})
	(vsro / "Media.pk2").write_bytes(archive_bytes(media))
	text_root = output / "Media_extracted" / tables.TEXTDATA
	text_root.mkdir(parents=True)
	later_fixtures.write_sharded(text_root, "characterdata.txt",
		{"characterdata_5000.txt": [native_row]})
	later_fixtures.write_sharded(text_root, "skilldata.txt", {"skilldata_5000.txt": []})
	(text_root / "textdataname.txt").write_bytes(later_fixtures.utf16(names))
	(text_root / "skilleffect.txt").write_bytes(later_fixtures.utf16(
		[["#section", "characterinfo"], ["#section", "skillaniset"]]))
	return vsro, native, output, text_root


# ================
# QuestMonstersTest
# ================
class QuestMonstersTest(unittest.TestCase):
	# ================
	# test_the_quest_switch_and_the_level_cap_decide
	# ================
	def test_the_quest_switch_and_the_level_cap_decide(self):
		on = {"SRO_CAP110_QUESTS": "on", "SRO_LEVEL_CAP": "110"}
		self.assertTrue(quest_monsters.enabled(on))
		self.assertFalse(quest_monsters.enabled({"SRO_CAP110_QUESTS": "on"}))
		self.assertFalse(quest_monsters.enabled({"SRO_CAP110_QUESTS": "on", "SRO_LEVEL_CAP": "90"}))
		self.assertFalse(quest_monsters.enabled({"SRO_LEVEL_CAP": "110"}))
		# The item switch is not the quest switch.
		self.assertFalse(quest_monsters.enabled({"SRO_CAP110_ITEMS": "on", "SRO_LEVEL_CAP": "110"}))
		self.assertFalse(quest_monsters.enabled({}))

	# ================
	# test_the_chains_own_band_floor_decides
	#
	# The monsters serve the level 95 and 100 chains: they import from
	# a max of 95 up (#5013), by either spelling of the max.
	# ================
	def test_the_chains_own_band_floor_decides(self):
		quests_on = {"SRO_CAP110_QUESTS": "on"}
		self.assertTrue(quest_monsters.enabled({**quests_on, "SRO_MAX_LEVEL": "95"}))
		self.assertTrue(quest_monsters.enabled({**quests_on, "SRO_LEVEL_CAP": "100"}))
		self.assertTrue(quest_monsters.enabled({**quests_on, "SRO_MAX_LEVEL": "140"}))
		self.assertFalse(quest_monsters.enabled({**quests_on, "SRO_MAX_LEVEL": "94"}))

	# ================
	# test_every_listed_monster_is_selected_converted
	# ================
	def test_every_listed_monster_is_selected_converted(self):
		later = {code: later_row(code) for code in quest_monsters.MONSTERS}
		refs = quest_monsters.select_monsters(later, set())
		self.assertEqual(sorted(refs), sorted(quest_monsters.MONSTERS))
		self.assertEqual(quest_monsters.needed_skills(refs), {31041, 31045})

	# ================
	# test_a_native_monster_keeps_its_native_row
	# ================
	def test_a_native_monster_keeps_its_native_row(self):
		later = {code: later_row(code) for code in quest_monsters.MONSTERS}
		refs = quest_monsters.select_monsters(later, {"MOB_QT_CH_TOMBSTONE_01"})
		self.assertNotIn("MOB_QT_CH_TOMBSTONE_01", refs)
		self.assertEqual(len(refs), len(quest_monsters.MONSTERS) - 1)

	# ================
	# test_a_monster_the_later_client_lacks_or_does_not_offer_refuses
	# ================
	def test_a_monster_the_later_client_lacks_or_does_not_offer_refuses(self):
		later = {code: later_row(code) for code in quest_monsters.MONSTERS}
		del later["MOB_QT_EU_SOLDIER_01_1"]
		with self.assertRaises(ValueError):
			quest_monsters.select_monsters(later, set())
		later = {code: later_row(code) for code in quest_monsters.MONSTERS}
		later["MOB_QT_EU_SOLDIER_01_1"] = later_row("MOB_QT_EU_SOLDIER_01_1", service="0")
		with self.assertRaises(ValueError):
			quest_monsters.select_monsters(later, set())

	# ================
	# test_removal_keeps_the_native_placeholder_rows
	# ================
	def test_removal_keeps_the_native_placeholder_rows(self):
		header = effects.SECTION_HEADER
		native = "\r\n".join([header + "\tskillaniset2", "0\tplaceholder\tMSKILL_X_ATTACK01\t0", "1\tother\tMSKILL_Y_ATTACK01\t0", ""])
		owned = "1\tadded\tMSKILL_X_ATTACK01\t0"
		with_owned = native.replace("1\tother", owned + "\r\n1\tother", 1)
		got = effects.remove_presentation(with_owned, {"MSKILL_X_ATTACK01"})
		self.assertIn("0\tplaceholder\tMSKILL_X_ATTACK01", got)
		self.assertIn("MSKILL_Y_ATTACK01", got)
		self.assertNotIn("added", got)

	# ================
	# test_the_shards_do_not_clash_with_the_monster_importer
	# ================
	def test_the_shards_do_not_clash_with_the_monster_importer(self):
		from cap110 import cap110_monsters as monsters
		self.assertNotEqual(quest_monsters.CHARACTER_SHARD, monsters.CHARACTER_SHARD)
		self.assertNotEqual(quest_monsters.SKILL_SHARD, monsters.SKILL_SHARD)
		self.assertNotEqual(quest_monsters.MARKER, monsters.MARKER)

	# ================
	# test_an_on_pass_lists_and_an_off_pass_unlists_the_shards
	#
	# #4848: the add path was never driven end to end, so its writes of
	# the characterdata/skilldata indexes went unread. On: the shards
	# land and both indexes name them. Off: remove_owned unlists them
	# and the index reads back native-only.
	# ================
	def test_an_on_pass_lists_and_an_off_pass_unlists_the_shards(self):
		with tempfile.TemporaryDirectory() as folder:
			vsro, native, output, text_root = write_client(Path(folder))
			env = {"SRO_CAP110_QUESTS": "on", "SRO_LEVEL_CAP": "110"}
			with mock.patch.dict(os.environ, env):
				summary = quest_monsters.add_quest_monsters(vsro, native, output)
			self.assertTrue(summary["enabled"])
			char_names = [row[0].lower() for row in tables.table_rows((text_root / "characterdata.txt").read_bytes()) if row]
			skill_names = [row[0].lower() for row in tables.table_rows((text_root / "skilldata.txt").read_bytes()) if row]
			self.assertEqual(char_names, ["characterdata_5000.txt", quest_monsters.CHARACTER_SHARD])
			self.assertEqual(skill_names, ["skilldata_5000.txt", quest_monsters.SKILL_SHARD])
			own_rows = tables.table_rows((text_root / quest_monsters.CHARACTER_SHARD).read_bytes())
			self.assertEqual(sorted(row[2] for row in own_rows), sorted(quest_monsters.MONSTERS))
			with mock.patch.dict(os.environ, {}, clear=True):
				summary = quest_monsters.add_quest_monsters(vsro, native, output)
			self.assertFalse(summary["enabled"])
			char_names = [row[0].lower() for row in tables.table_rows((text_root / "characterdata.txt").read_bytes()) if row]
			skill_names = [row[0].lower() for row in tables.table_rows((text_root / "skilldata.txt").read_bytes()) if row]
			self.assertEqual(char_names, ["characterdata_5000.txt"])
			self.assertEqual(skill_names, ["skilldata_5000.txt"])
			self.assertFalse((text_root / quest_monsters.CHARACTER_SHARD).exists())
			self.assertFalse((text_root / quest_monsters.SKILL_SHARD).exists())

	# ================
	# test_the_quest_monsters_keep_their_published_ids_on_a_fresh_staging
	#
	# #4019: a tree built from scratch numbered the eleven rows above its
	# own top (the released 640061 became 640074) because the step
	# allocated through allocate_identities, which knows no pin, and the
	# variant builder refused the moved released ids.
	# ================
	def test_the_quest_monsters_keep_their_published_ids_on_a_fresh_staging(self):
		pinned = {code: 640061 + index for index, code in enumerate(sorted(quest_monsters.MONSTERS))}
		with tempfile.TemporaryDirectory() as folder:
			base = Path(folder)
			pin = base / "pin.json"
			pin.write_text(json.dumps({"format": published_ids.PIN_FORMAT, "characters": pinned}), encoding="utf-8")
			vsro, native, output, text_root = write_client(base)
			env = {"SRO_CAP110_QUESTS": "on", "SRO_LEVEL_CAP": "110", published_ids.PIN_VARIABLE: str(pin)}
			with mock.patch.dict(os.environ, env):
				summary = quest_monsters.add_quest_monsters(vsro, native, output)
			self.assertTrue(summary["enabled"])
			rows = tables.table_rows((text_root / quest_monsters.CHARACTER_SHARD).read_bytes())
			self.assertEqual({row[2]: int(row[1]) for row in rows}, pinned)


if __name__ == "__main__":
	unittest.main()
