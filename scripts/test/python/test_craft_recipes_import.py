"""
===========================================================================

test_craft_recipes_import.py - the socket stone recipes' contract (#4575).

Behind SRO_CRAFTING the import stages the socket stone recipes an NPC
teaches, their material and result groups, the Artisan's Magic Stone and
the window's words. The coin shops' stone is replaced by the ordinary one,
and a recipe nobody teaches or of another tab stays out. A build without
the stones refuses. A switch off reaps exactly what it added.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_fixtures
import later_skill_fixtures as fixtures
import tempfile
import unittest
from pathlib import Path

from cap110 import cap110_items as items
from content import craft_recipes_import as craft
from content import later_items_import
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables

ELEMENT = "ITEM_ETC_ARCHEMY_ELEMENT_EARTH_01"
STONE = "ITEM_ETC_SOCKET_STONE_HPI_A"
TAUGHT, UNTAUGHT, OTHER_TAB = "MK_RC_SOCKET_STONE_HPI_A", "MK_RC_SOCKET_STONE_GOLD_A", "MK_RC_RUIN_ELEMENT_UPPER"
RECIPE_COLUMNS = 33
IDENTITY = {TAUGHT: "21", UNTAUGHT: "1", OTHER_TAB: "170"}


# ================
# recipe_row
# ================
def recipe_row(code, tab, identity):
	row = [items.UNUSED] * RECIPE_COLUMNS
	row[0], row[1], row[craft.RECIPE_CODE], row[craft.RECIPE_NAME] = "1", identity, code, "SN_" + code
	row[craft.RECIPE_TAB] = tab
	row[craft.MATERIAL_GROUPS[0]], row[craft.MATERIAL_GROUPS[1]] = f"M_{code}_01", f"M_{code}_02"
	row[craft.RESULT_GROUP] = f"R_{code}"
	return row


# ================
# recipe_tables
#
# One taught recipe, one nobody teaches and one of another tab.
# ================
def recipe_tables(material_groups=True):
	codes = ((TAUGHT, "1"), (UNTAUGHT, "1"), (OTHER_TAB, "10"))
	groups = [["1", f"M_{code}_01", ELEMENT, "5"] for code, _ in codes]
	groups += [["1", f"M_{code}_02", craft.COIN_MATERIAL, "2"] for code, _ in codes if material_groups]
	return (
		(craft.RECIPES, [recipe_row(code, tab, IDENTITY[code]) for code, tab in codes]),
		(craft.MATERIALS, groups),
		(craft.RESULTS, [["1", f"R_{code}", STONE, "1", "1.0"] for code, _ in codes]),
		(craft.TEACHERS, [[npc, IDENTITY[code], code, "1", "21", "0", "SN_" + code, "UIIT_STT_ALCHEMY"]
			for code in (TAUGHT, OTHER_TAB) for npc in ("NPC_CH_ACCESSORY", "NPC_EU_ACCESSORY")]),
	)


# ================
# CraftRecipesImportTest
# ================
class CraftRecipesImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# The later client, and a build that already holds the element and, as
	# asked, the stone.
	# ================
	def fixture(self, base, stones=True, material_groups=True):
		later, native, output, text_root = fixtures.variant_tree(base)
		material = later_row(craft.MATERIAL, 33973, craft.MATERIAL_TYPE, "mk_material.ddj")
		self.media = fixtures.later_media([material], [TAUGHT], captions=craft.CAPTIONS,
			extra_tables=recipe_tables(material_groups))
		held = [ELEMENT] + [STONE] * stones
		rows = [later_row(code, 5100 + at, craft.MATERIAL_TYPE, "held.ddj") for at, code in enumerate(held)]
		later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": rows})
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, roots, flag="on"):
		return fixtures.run_import(craft.add_craft_recipes, craft.FLAG, flag, self.media, roots[:3])

	# ================
	# rows
	# ================
	def rows(self, roots, name):
		return tables.table_rows((roots[3] / name).read_bytes())

	# ================
	# test_on_stages_only_the_taught_recipes
	# ================
	def test_on_stages_only_the_taught_recipes(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			summary = self.run_import(roots)
			self.assertEqual(summary["recipes"], 1)
			self.assertEqual(self.rows(roots, craft.RECIPES), [recipe_row(TAUGHT, "1", IDENTITY[TAUGHT])])
			self.assertEqual(self.rows(roots, craft.RESULTS), [["1", f"R_{TAUGHT}", STONE, "1", "1.0"]])
			self.assertEqual([row[0] for row in self.rows(roots, craft.TEACHERS)], ["NPC_CH_ACCESSORY", "NPC_EU_ACCESSORY"])

	# ================
	# test_the_coin_stone_becomes_the_ordinary_one
	# ================
	def test_the_coin_stone_becomes_the_ordinary_one(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.run_import(roots)
			self.assertEqual(self.rows(roots, craft.MATERIALS), [
				["1", f"M_{TAUGHT}_01", ELEMENT, "5"], ["1", f"M_{TAUGHT}_02", craft.MATERIAL, "2"]])
			self.assertEqual([row[items.CODENAME] for row in self.rows(roots, craft.ITEM_SHARD)], [craft.MATERIAL])

	# ================
	# test_the_recipe_names_and_the_words_come_along
	# ================
	def test_the_recipe_names_and_the_words_come_along(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.run_import(roots)
			names = {row[1] for row in self.rows(roots, later_items_import.NAME_TABLE)}
			self.assertLessEqual({"SN_" + craft.MATERIAL, "SN_" + TAUGHT}, names)
			words = {row[1] for row in self.rows(roots, later_items_import.UI_TABLE)}
			self.assertLessEqual(set(craft.CAPTIONS), words)

	# ================
	# test_a_build_without_the_stones_refuses
	# ================
	def test_a_build_without_the_stones_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, f"needs SRO_SOCKET_ALCHEMY .*: the build has no {STONE}"):
				self.run_import(self.fixture(Path(root), stones=False))

	# ================
	# test_a_group_without_a_row_refuses
	# ================
	def test_a_group_without_a_row_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, f"groups without a row: \\['M_{TAUGHT}_02'\\]"):
				self.run_import(self.fixture(Path(root), material_groups=False))

	# ================
	# test_off_restores_the_tree
	# ================
	def test_off_restores_the_tree(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			before = fixtures.tree_files(roots[2])
			self.run_import(roots)
			self.assertNotEqual(fixtures.tree_files(roots[2]), before)
			self.assertFalse(self.run_import(roots, "off")["enabled"])
			self.assertEqual(fixtures.tree_files(roots[2]), before)


if __name__ == "__main__":
	unittest.main()
