"""
===========================================================================
test_shard_index.py - a later layer's shard lines in the tree's index

variant_tables.list_shard / unlist_shard / remove_shard keep
characterdata.txt and skilldata.txt true to the shards the variant tree
holds, the view every built-tree read follows since #4770 (#4843). The
native index is read through the tree (the client's archive), and a
change lands in the variant's own copy of it.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import tempfile
import unittest
from pathlib import Path

import pk2_fixture
from cap110 import cap110_monsters as monsters
from cap110 import cap110_skill_import as skill_import
from content import variant_tables
from core import game_tree

# The layer shard the tests list, and the one a later layer rebuilds.
LAYER_SHARD = "characterdata_120000.txt"
NEXT_SHARD = "characterdata_180000.txt"
CHARACTER_INDEX = "characterdata.txt"
SKILL_INDEX = "skilldata.txt"
# The pets' skill shard, listed by the step before the skill tier.
PET_SKILL_SHARD = "skilldata_131000.txt"
# A full v1.150 skilldata row; tree_skills reads no narrower one.
SKILL_COLUMNS = 118


# ================
# utf16
# ================
def utf16(rows):
	return b"\xff\xfe" + ("\r\n".join("\t".join(row) for row in rows) + "\r\n").encode("utf-16-le")


# ================
# skill_row
# ================
def skill_row(identity, code):
	return ["1", str(identity), "0", code] + ["0"] * (SKILL_COLUMNS - 4)


# ================
# open_variant
#
# A variant tree over a native client of files ({textdata name: bytes}).
# ================
def open_variant(root, files):
	native = pk2_fixture.native_client(Path(root) / "native", pk2_fixture.text_files(files))
	return game_tree.variant_tree(native, Path(root) / "out")


# ================
# index_rows
# ================
def index_rows(variant, index_name):
	return variant.read(pk2_fixture.text_path(index_name))


# ================
# ShardIndexTest
#
# A layer's character shard is listed in the tree's index, so the next
# layer's standing read (tree_characters, which follows the index since
# #4770) sees its kinds and never stages them again (#4843).
# ================
class ShardIndexTest(unittest.TestCase):
	NATIVE = {
		CHARACTER_INDEX: utf16([["characterdata_5000.txt"]]),
		"characterdata_5000.txt": utf16([["1", "1", "MOB_NATIVE"]]),
	}

	def lay_layer(self, variant):
		variant.write(pk2_fixture.text_path(LAYER_SHARD), utf16([["1", "50150", "MOB_SD_AKERU"]]))

	def codes(self, variant, own):
		return {row[2] for row in monsters.tree_characters(variant, own)}

	def test_a_listed_layer_stands_for_the_next_layer(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, self.NATIVE) as variant:
			self.lay_layer(variant)
			self.assertEqual(self.codes(variant, NEXT_SHARD), {"MOB_NATIVE"})
			variant_tables.list_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			self.assertEqual(self.codes(variant, NEXT_SHARD), {"MOB_NATIVE", "MOB_SD_AKERU"})
			# The layer's own rebuild still leaves its own rows out.
			self.assertEqual(self.codes(variant, LAYER_SHARD), {"MOB_NATIVE"})

	def test_listing_twice_keeps_one_line_in_place(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, self.NATIVE) as variant:
			self.lay_layer(variant)
			variant_tables.list_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			first = index_rows(variant, CHARACTER_INDEX)
			variant_tables.list_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			self.assertEqual(index_rows(variant, CHARACTER_INDEX), first)
			self.assertEqual(first, utf16([["characterdata_5000.txt"], [LAYER_SHARD]]))

	def test_removing_drops_the_shard_and_only_its_line(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, self.NATIVE) as variant:
			self.lay_layer(variant)
			variant_tables.list_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			variant_tables.remove_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			self.assertFalse(variant.exists(pk2_fixture.text_path(LAYER_SHARD)))
			self.assertEqual(index_rows(variant, CHARACTER_INDEX), utf16([["characterdata_5000.txt"]]))
			self.assertEqual(self.codes(variant, NEXT_SHARD), {"MOB_NATIVE"})

	def test_unlisting_a_tree_that_never_listed_writes_nothing(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, self.NATIVE) as variant:
			variant_tables.unlist_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			self.assertIsNone(variant.laid_file(pk2_fixture.text_path(CHARACTER_INDEX)))

	# ================
	# test_a_tree_without_the_index_refuses_to_list
	#
	# #4848: a fresh one-line index would hide every native shard, so a
	# tree without the index refuses the listing instead of creating one.
	# ================
	def test_a_tree_without_the_index_refuses_to_list(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, {}) as variant:
			self.lay_layer(variant)
			with self.assertRaises(SystemExit):
				variant_tables.list_shard(variant, CHARACTER_INDEX, LAYER_SHARD)
			self.assertIsNone(variant.laid_file(pk2_fixture.text_path(CHARACTER_INDEX)))


# ================
# SkillTierIndexTest
#
# The skill tier lists its shard beside the pets' (rel-758af8655): it once
# rewrote the index from the native one, which hid the pet skills from
# every later reader, so the monsters numbered over them. Its off path
# takes only its own line.
# ================
class SkillTierIndexTest(unittest.TestCase):
	NATIVE = {
		SKILL_INDEX: utf16([["skilldata_5000.txt"]]),
		"skilldata_5000.txt": utf16([skill_row(1, "SKILL_NATIVE")]),
	}

	def lay_pets(self, variant):
		variant.write(pk2_fixture.text_path(PET_SKILL_SHARD), utf16([skill_row(33856, "PSKILL_P_FOX_01_ATTACK01")]))
		variant_tables.list_shard(variant, SKILL_INDEX, PET_SKILL_SHARD)

	def lay_tier(self, variant):
		read_native = lambda name: variant.native.read(pk2_fixture.text_path(name))
		skill_import.lay_tier_shard(variant, read_native, utf16([skill_row(33857, "SKILL_CH_SWORD_CHAIN_E_2S_21")]))

	def test_the_tier_keeps_the_pet_shard_listed(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, self.NATIVE) as variant:
			self.lay_pets(variant)
			self.assertEqual(skill_import.tree_skill_ids(variant), {1, 33856})
			self.lay_tier(variant)
			self.assertEqual(index_rows(variant, SKILL_INDEX),
				utf16([["skilldata_5000.txt"], [PET_SKILL_SHARD], [skill_import.skills.OUTPUT_SHARD]]))
			self.assertEqual(skill_import.tree_skill_ids(variant), {1, 33856})
			self.assertEqual({row[1] for row in monsters.tree_skills(variant, None)}, {"1", "33856", "33857"})

	def test_the_tier_off_path_takes_only_its_line(self):
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, self.NATIVE) as variant:
			self.lay_pets(variant)
			self.lay_tier(variant)
			marker = Path(temp) / "marker.json"
			marker.write_text("{}", encoding="utf-8")
			skill_import.remove_skills(variant, marker, {})
			self.assertEqual(index_rows(variant, SKILL_INDEX), utf16([["skilldata_5000.txt"], [PET_SKILL_SHARD]]))
			self.assertFalse(variant.exists(pk2_fixture.text_path(skill_import.skills.OUTPUT_SHARD)))
			self.assertFalse(marker.exists())


# ================
# ShardCaseTest
#
# An index line names a file, and the tree folds file-name case: a shard
# named in another case is the same line, so a rerun never adds a second.
# ================
class ShardCaseTest(unittest.TestCase):
	def test_a_shard_in_another_case_is_the_same_line(self):
		native = {SKILL_INDEX: utf16([["skilldata_5000.txt"]])}
		listed = utf16([["skilldata_5000.txt"], ["SkillData_340000.txt"]])
		with tempfile.TemporaryDirectory() as temp, open_variant(temp, native) as variant:
			# An earlier build listed the shard in the variant's own index.
			variant.write(pk2_fixture.text_path(SKILL_INDEX), listed)
			variant_tables.list_shard(variant, SKILL_INDEX, "SKILLDATA_340000.txt")
			self.assertEqual(index_rows(variant, SKILL_INDEX), listed)
			variant_tables.unlist_shard(variant, SKILL_INDEX, "skilldata_340000.txt")
			self.assertEqual(index_rows(variant, SKILL_INDEX), native[SKILL_INDEX])


if __name__ == "__main__":
	unittest.main()
