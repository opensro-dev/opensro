"""
===========================================================================

test_job_equipment_import.py - the job equipment's contract (#4575).

Behind SRO_JOB_EQUIPMENT the two imports stage the hunters' and thieves'
gear with its materials, and the recipes that make and dismantle it: without
SRO_CRAFTING or the socket stones, without the plain piece nobody can get,
and without the plain pieces themselves. The gear gets the type this game can
pack. A gear codename of another item type refuses. A switch off reaps exactly what it added.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_skill_fixtures as fixtures
import tempfile
import unittest
from pathlib import Path

from cap110 import cap110_items as items
from content import craft_recipes_import as craft
from content import job_equipment_import as jobs
from content import later_items_import
from test_craft_recipes_import import recipe_row
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables

WEAPON = "ITEM_TRADE_HUNTER_WEAPON_A_PA_MAGIC"
RING = "ITEM_TRADE_THIEF_RING_E_DA"
PLAIN = "ITEM_TRADE_HUNTER_WEAPON_A"
STONE = jobs.SHINING_STONES[0]
MAKE, DISMANTLE = "MK_RC_TRADE_HUNTER_WEAPON_A", jobs.DISMANTLE_RECIPES[0]
# Recipes the import leaves: a token's, and the same piece at a higher rank.
LEFT = ("MK_RC_TRADE_MATERIAL_LIGHTSTONE", "MK_RC_TRADE_HUNTER_WEAPON_A_2")
WEAPON_TAB, STONE_TAB = "3", "2"
MAKES = "SN_MAKES_"


# ================
# make_recipe
# ================
def make_recipe(code, tab, at):
	row = recipe_row(code, tab, str(at))
	row[craft.RESULT_MODE], row[craft.RECIPE_MAKES] = craft.ONE_RESULT, MAKES + code
	row[craft.MATERIAL_GROUPS[1]] = f"M_{code}_02" if code == DISMANTLE else items.UNUSED
	return row


# ================
# recipe_tables
#
# One piece's recipe, one that dismantles and two the import leaves.
# ================
def recipe_tables():
	codes = ((MAKE, WEAPON_TAB), (DISMANTLE, STONE_TAB), *((code, STONE_TAB) for code in LEFT))
	return (
		(craft.RECIPES, [make_recipe(code, tab, at) for at, (code, tab) in enumerate(codes, 1)]),
		(craft.MATERIALS, [
			["1", f"M_{MAKE}_01", PLAIN, "1"],
			["1", f"M_{MAKE}_01", STONE, "10"],
			["1", f"M_{DISMANTLE}_01", WEAPON, "1"],
			["1", f"M_{DISMANTLE}_02", jobs.DISMANTLER, "1"],
		]),
		(craft.RESULTS, [["1", f"R_{MAKE}", WEAPON, "1", "1.0"], ["1", f"R_{DISMANTLE}", STONE, "5", "1.0"]]),
		(craft.TEACHERS, []),
	)


# ================
# JobEquipmentImportTest
# ================
class JobEquipmentImportTest(unittest.TestCase):
	# ================
	# fixture
	# ================
	def fixture(self, base, weapon_type=("3", "4", "2", "1")):
		later, native, output, text_root = fixtures.variant_tree(base)
		rows = [
			later_row(WEAPON, 50001, list(weapon_type), "weapon.ddj"),
			later_row(RING, 50002, ["3", "4", "6", "3"], "ring.ddj"),
			later_row(PLAIN, 50003, jobs.MATERIAL_TYPE, "plain.ddj"),
		]
		rows += [later_row(code, 50010 + at, jobs.MATERIAL_TYPE, "stone.ddj") for at, code in enumerate(jobs.MATERIALS)]
		self.media = fixtures.later_media(rows, [MAKE, DISMANTLE, "MAKES_" + MAKE, "MAKES_" + DISMANTLE],
			captions=craft.CAPTIONS + jobs.CAPTIONS,
			extra_tables=recipe_tables())
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, roots, flag="on"):
		return fixtures.run_import(self.both_imports, jobs.FLAG, flag, self.media, roots[:3])

	# ================
	# both_imports
	#
	# The two passes in the variant builder's order.
	# ================
	def both_imports(self, *roots):
		return jobs.add_job_equipment(*roots), craft.add_craft_recipes(*roots)

	# ================
	# rows
	# ================
	def rows(self, roots, name):
		return tables.table_rows((roots[3] / name).read_bytes())

	# ================
	# test_on_stages_the_gear_and_its_materials
	# ================
	def test_on_stages_the_gear_and_its_materials(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.run_import(roots)
			staged = {row[items.CODENAME] for row in self.rows(roots, jobs.ITEM_SHARD)}
			self.assertEqual(staged, {WEAPON, RING, *jobs.MATERIALS})
			names = {row[1] for row in self.rows(roots, later_items_import.NAME_TABLE)}
			self.assertLessEqual({"SN_" + code for code in staged | {MAKE, DISMANTLE}} | {MAKES + MAKE}, names)
			words = {row[1] for row in self.rows(roots, later_items_import.UI_TABLE)}
			self.assertLessEqual({*craft.CAPTIONS, *jobs.CAPTIONS}, words)

	# ================
	# test_the_gear_gets_a_type_that_packs
	# ================
	def test_the_gear_gets_a_type_that_packs(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.run_import(roots)
			kinds = {row[items.CODENAME]: row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] for row in self.rows(roots, jobs.ITEM_SHARD)}
			self.assertEqual(kinds[WEAPON], ["3", "1", "8", "7"])
			self.assertEqual(kinds[RING], ["3", "1", "8", "20"])
			self.assertEqual(kinds[STONE], jobs.MATERIAL_TYPE)
		places = [jobs.staged_type(["3", "4", str(family), str(place)])[3]
			for family, count in enumerate((6, 1, 3) * 2, 1) for place in range(1, count + 1)]
		self.assertEqual(places, [str(place) for place in range(1, 21)])

	# ================
	# test_a_piece_costs_its_stones_alone
	# ================
	def test_a_piece_costs_its_stones_alone(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			_, summary = self.run_import(roots)
			self.assertEqual(summary["recipes"], 2)
			self.assertEqual([row[craft.RECIPE_CODE] for row in self.rows(roots, craft.RECIPES)], [MAKE, DISMANTLE])
			self.assertEqual(self.rows(roots, craft.MATERIALS), [
				["1", f"M_{MAKE}_01", STONE, "10"],
				["1", f"M_{DISMANTLE}_01", WEAPON, "1"],
				["1", f"M_{DISMANTLE}_02", jobs.DISMANTLER, "1"],
			])

	# ================
	# test_gear_of_another_type_refuses
	# ================
	def test_gear_of_another_type_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, f"is not of type 3/4: \\['{WEAPON}'\\]"):
				self.run_import(self.fixture(Path(root), weapon_type=("3", "1", "6", "2")))

	# ================
	# test_off_restores_the_tree
	# ================
	def test_off_restores_the_tree(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			before = fixtures.tree_files(roots[2])
			self.run_import(roots)
			self.assertNotEqual(fixtures.tree_files(roots[2]), before)
			self.run_import(roots, "off")
			self.assertEqual(fixtures.tree_files(roots[2]), before)


if __name__ == "__main__":
	unittest.main()
