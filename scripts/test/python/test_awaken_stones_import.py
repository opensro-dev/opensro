"""
===========================================================================

test_awaken_stones_import.py - the Awaken Stones' contract (#4574).

Behind SRO_AWAKEN_STONES the import stages the upgrades whose both pieces
the build holds, under the build's ids, the stones of their degrees, the
upgrade chances and the page's words. A build without gear to upgrade to
refuses. A switch off reaps exactly what it added.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_fixtures
import later_skill_fixtures as fixtures
import tempfile
import unittest
from pathlib import Path

from cap110 import cap110_items as items
from content import awaken_stones_import as awaken
from content import later_items_import
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables

SWORD, NEXT_SWORD = "ITEM_CH_SWORD_11_A", "ITEM_CH_SWORD_12_A_RARE"
LAST_SWORD = "ITEM_CH_SWORD_13_A_RARE"
SWORD_TYPE = ["3", "1", "6", "2"]
# Each piece: its id in the later client, its id in the build, its class.
PIECES = {SWORD: (24000, 5100, 31), NEXT_SWORD: (36000, 5101, 34), LAST_SWORD: (38000, 5102, 37)}
# No item table names this id.
UNKNOWN_ID = "39999"
STAGED_STONES = {f"{stem}_{gear}_11" for stem in (awaken.ORDINARY, awaken.SPECIAL) for gear in awaken.GEAR_TYPES}


# ================
# piece
# ================
def piece(code, identity):
	row = later_row(code, identity, SWORD_TYPE, "sword.ddj")
	row[items.CLASS] = str(PIECES[code][2])
	return row


# ================
# upgrade
# ================
def upgrade(source, result, service="1", plus="0"):
	return [service, str(PIECES[source][0]), "7", result, plus]


# ================
# AwakenStonesImportTest
# ================
class AwakenStonesImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# The later client, and a build holding the named pieces.
	# ================
	def fixture(self, base, held=(SWORD, NEXT_SWORD)):
		later, native, output, text_root = fixtures.variant_tree(base)
		later_stones = [later_row(code, 35000 + at, kind, "awaken_we.ddj")
			for at, (code, kind) in enumerate(awaken.stones((11, 12)))]
		next_id, last_id = str(PIECES[NEXT_SWORD][0]), str(PIECES[LAST_SWORD][0])
		self.media = fixtures.later_media(
			later_stones + [piece(code, later_id) for code, (later_id, _, _) in PIECES.items()], [],
			captions=awaken.CAPTIONS,
			extra_tables=(
				(awaken.GEAR, [
					upgrade(SWORD, next_id, plus="3"), upgrade(NEXT_SWORD, last_id),
					upgrade(SWORD, last_id, service="0"), upgrade(SWORD, UNKNOWN_ID)]),
				(awaken.CHANCES, [["1", "magic", "1", "ordinary", "30"], ["8", "plus", "11", "other", "20"]]),
			))
		later_fixtures.write_sharded(text_root, "itemdata.txt", {
			"itemdata_5000.txt": [piece(code, PIECES[code][1]) for code in held]})
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, roots, flag="on"):
		return fixtures.run_import(awaken.add_awaken_stones, awaken.FLAG, flag, self.media, roots[:3])

	# ================
	# rows
	# ================
	def rows(self, roots, name):
		return tables.table_rows((roots[3] / name).read_bytes())

	# ================
	# test_on_stages_the_upgrades_the_build_can_make
	# ================
	def test_on_stages_the_upgrades_the_build_can_make(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			summary = self.run_import(roots)
			self.assertEqual(summary["upgrades"], 1)
			self.assertEqual(self.rows(roots, awaken.GEAR), [["1", "5100", "7", "5101", "3"]])
			self.assertEqual(self.rows(roots, awaken.CHANCES), [["1", "magic", "1", "ordinary", "30"]])
			self.assertEqual({row[items.CODENAME] for row in self.rows(roots, awaken.ITEM_SHARD)}, STAGED_STONES)
			words = {row[1] for row in self.rows(roots, later_items_import.UI_TABLE)}
			self.assertLessEqual(set(awaken.CAPTIONS), words)

	# ================
	# test_a_higher_degree_brings_its_stones
	# ================
	def test_a_higher_degree_brings_its_stones(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root), held=tuple(PIECES))
			self.assertEqual(self.run_import(roots)["upgrades"], 2)
			self.assertEqual(len(self.rows(roots, awaken.ITEM_SHARD)), 2 * len(STAGED_STONES))

	# ================
	# test_the_high_stones_have_their_own_types
	# ================
	def test_the_high_stones_have_their_own_types(self):
		rows = dict(awaken.stones((14, 15, 16)))
		self.assertEqual(rows["ITEM_ETC_AWAKEN_SH_14"][-1], "14")
		self.assertEqual(rows["ITEM_MALL_SPECIAL_AWAKEN_WE_14"][-1], "15")
		self.assertEqual(rows["ITEM_ETC_AWAKEN_WE_15"][-1], "19")
		self.assertEqual(rows["ITEM_ETC_AWAKEN_WE_16"][-1], "20")
		self.assertNotIn("ITEM_MALL_SPECIAL_AWAKEN_WE_15", rows)

	# ================
	# test_a_build_without_the_next_degree_refuses
	# ================
	def test_a_build_without_the_next_degree_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, "no gear to upgrade to.*SRO_MAX_ITEM_DEGREE"):
				self.run_import(self.fixture(Path(root), held=(SWORD,)))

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
