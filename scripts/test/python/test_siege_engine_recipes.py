"""
===========================================================================

test_siege_engine_recipes.py - the catapult's and the ram's recipes (#4982).

Behind SRO_FORTRESS_SIEGE_ENGINES the craft import stages the two recipe
scrolls, the five materials and the two recipes, and nothing of the other
settings. It refuses a later client with one recipe and a build without the
summon scrolls they make. A switch off reaps exactly what it added.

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
from content import siege_engine_recipes as siege
from test_craft_recipes_import import recipe_row
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables

SIEGE_TAB, STONE_TAB = "9", "1"
STONE_RECIPE = "MK_RC_SOCKET_STONE_HPI_A"
SCROLLS = {siege.RECIPES[0]: "ITEM_COS_P_FORTRESS_CATAPULT", siege.RECIPES[1]: "ITEM_COS_P_FORTRESS_BATTERING"}
SCROLL_TYPE = ["3", "3", "3", "2"]


# ================
# siege_recipe
#
# The later client's recipes need one group of materials.
# ================
def siege_recipe(code, identity):
	row = recipe_row(code, SIEGE_TAB, identity)
	row[craft.MATERIAL_GROUPS[1]] = items.UNUSED
	return row


# ================
# recipe_tables
# ================
def recipe_tables(recipes):
	rows = [recipe_row(STONE_RECIPE, STONE_TAB, "21")] + [siege_recipe(code, str(133 + at)) for at, code in enumerate(recipes)]
	return (
		(craft.RECIPES, rows),
		(craft.MATERIALS, [["1", f"M_{code}_01", material, "10"] for code in recipes for material in siege.MATERIALS]),
		(craft.RESULTS, [["1", f"R_{code}", SCROLLS[code], "1", "1.0"] for code in recipes]),
		(craft.TEACHERS, [["NPC_CH_ACCESSORY", "21", STONE_RECIPE, "1", "21", "0", "SN_" + STONE_RECIPE, "UIIT_STT_ALCHEMY"]]),
	)


# ================
# SiegeEngineRecipesTest
# ================
class SiegeEngineRecipesTest(unittest.TestCase):
	# ================
	# fixture
	# ================
	def fixture(self, base, recipes=siege.RECIPES, scrolls=True):
		later, native, output, text_root = fixtures.variant_tree(base)
		rows = [later_row(code, 35656 + at, kind, "siege.ddj") for at, (code, kind) in enumerate(siege.ROWS)]
		self.media = fixtures.later_media(rows, siege.RECIPES, captions=craft.CAPTIONS, extra_tables=recipe_tables(recipes))
		held = [later_row(code, 33749 + at, SCROLL_TYPE, "held.ddj") for at, code in enumerate(SCROLLS.values()) if scrolls]
		later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": held})
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, roots, flag="on"):
		return fixtures.run_import(craft.add_craft_recipes, siege.FLAG, flag, self.media, roots[:3])

	# ================
	# codes
	# ================
	def codes(self, roots, name, column):
		return [row[column] for row in tables.table_rows((roots[3] / name).read_bytes())]

	# ================
	# test_on_stages_the_recipes_and_what_they_need
	# ================
	def test_on_stages_the_recipes_and_what_they_need(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.assertEqual(self.run_import(roots)["recipes"], 2)
			self.assertEqual(self.codes(roots, craft.RECIPES, craft.RECIPE_CODE), list(siege.RECIPES))
			self.assertEqual(set(self.codes(roots, craft.ITEM_SHARD, items.CODENAME)), {code for code, _ in siege.ROWS})
			self.assertEqual(self.codes(roots, craft.MATERIALS, craft.GROUP_ITEM), [*siege.MATERIALS, *siege.MATERIALS])
			self.assertEqual(self.codes(roots, craft.RESULTS, craft.GROUP_ITEM), list(SCROLLS.values()))
			self.assertEqual(self.codes(roots, craft.TEACHERS, craft.TEACHER_RECIPE), [])

	# ================
	# test_one_recipe_without_the_other_refuses
	# ================
	def test_one_recipe_without_the_other_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, "1 of the 2 siege engine recipes"):
				self.run_import(self.fixture(Path(root), recipes=siege.RECIPES[:1]))

	# ================
	# test_a_build_without_the_scrolls_refuses
	# ================
	def test_a_build_without_the_scrolls_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, f"{siege.FLAG} needs SRO_PETS: the build has no ITEM_COS_P_FORTRESS"):
				self.run_import(self.fixture(Path(root), scrolls=False))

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
