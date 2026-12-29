"""
===========================================================================

test_later_gear_import.py - the 12th degree gear's contract (#4574).

SRO_MAX_ITEM_DEGREE=12 on top of SRO_CAP110_ITEMS stages what Awaken Stones
make of 11th degree gear, with its worn models and without its links to gear
no build has. Any other value stages nothing and reaps a previous import.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_skill_fixtures as fixtures
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_gear_import as gear
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables

SWORD, BOOTS = "ITEM_CH_SWORD_12_A_RARE", "ITEM_EU_W_CLOTHES_12_FA_C_RARE"
SWORD_TYPE, BOOTS_TYPE = ["3", "1", "6", "2"], ["3", "1", "9", "6"]
# Gear of the later client an upgrade never makes: (code, class).
OTHERS = (
	("ITEM_CH_SWORD_12_A", 34), ("ITEM_CH_SWORD_12_SET_A_RARE", 34), ("ITEM_CH_SWORD_11_A_RARE", 31),
	("ITEM_CH_SWORD_13_A_RARE", 37))
MODEL = "item\\china\\weapon\\sword_12.bsr"
RACES = {"ITEM_CH": "0", "ITEM_EU": "1"}
SOCKETS = "3"
STRENGTHENER = "ITEM_ETC_ARCHEMY_ENHANCER_WE_12_S"


# ================
# piece
#
# One equipment row as the later client writes it: a worn model, links to
# the next degree and a strengthening item, and its socket count.
# ================
def piece(code, identity, kind, item_class):
	row = later_row(code, identity, kind, "gear.ddj")
	row[items.CLASS], row[items.RACE] = str(item_class), RACES[code[:7]]
	row[items.MODEL] = MODEL
	for column in range(items.PARAM_FIRST, items.PARAM_LAST, items.PARAM_STRIDE):
		row[column:column + items.PARAM_STRIDE] = ["-1", items.UNUSED]
	row[items.PARAM_FIRST:items.PARAM_FIRST + 4] = ["1", code.replace("_12_", "_13_"), "1", STRENGTHENER]
	row[items.PARAM_LAST], row[items.PARAM_LAST + 1] = SOCKETS, "sockets"
	return row


# ================
# LaterGearImportTest
# ================
class LaterGearImportTest(unittest.TestCase):
	# ================
	# fixture
	# ================
	def fixture(self, base):
		later, native, output, text_root = fixtures.variant_tree(base)
		rows = [piece(SWORD, 36000, SWORD_TYPE, 34), piece(BOOTS, 36001, BOOTS_TYPE, 36)]
		rows += [piece(code, 36010 + at, SWORD_TYPE, item_class) for at, (code, item_class) in enumerate(OTHERS)]
		self.media = fixtures.later_media(rows, [])
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, roots, degree="12", cap110="on", **options):
		with mock.patch.dict(os.environ, {shared.FLAG: cap110}):
			return fixtures.run_import(gear.add_later_gear, items.MAX_DEGREE_ENV, degree, self.media, roots[:3], **options)

	# ================
	# test_twelve_stages_what_the_upgrades_make
	# ================
	def test_twelve_stages_what_the_upgrades_make(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.assertEqual(set(self.run_import(roots)["items"]), {SWORD, BOOTS})
			rows = {row[items.CODENAME]: row for row in tables.table_rows((roots[3] / gear.ITEM_SHARD).read_bytes())}
			self.assertEqual(set(rows), {SWORD, BOOTS})
			sword = rows[SWORD]
			self.assertEqual(sword[items.MODEL], MODEL)
			self.assertEqual(sword[items.PARAM_FIRST:items.PARAM_FIRST + 4], ["-1", items.UNUSED] * 2)
			self.assertEqual(sword[items.PARAM_LAST], SOCKETS)

	# ================
	# test_worn_models_come_along
	# ================
	def test_worn_models_come_along(self):
		asked = {}

		def copy_assets(rows, variant, archives, worn=True):
			asked.update((row[items.CODENAME], worn) for row in rows)
			return []

		with tempfile.TemporaryDirectory() as root:
			self.run_import(self.fixture(Path(root)), copy_assets=copy_assets)
		self.assertEqual(asked, {SWORD: True, BOOTS: True})

	# ================
	# test_any_other_setting_restores_the_tree
	# ================
	def test_any_other_setting_restores_the_tree(self):
		for degree, cap110 in (("", "on"), ("11", "on"), ("10", "on"), ("12", "off")):
			with self.subTest(degree=degree, cap110=cap110), tempfile.TemporaryDirectory() as root:
				roots = self.fixture(Path(root))
				before = fixtures.tree_files(roots[2])
				self.run_import(roots)
				self.assertNotEqual(fixtures.tree_files(roots[2]), before)
				self.assertFalse(self.run_import(roots, degree, cap110)["enabled"])
				self.assertEqual(fixtures.tree_files(roots[2]), before)


if __name__ == "__main__":
	unittest.main()
