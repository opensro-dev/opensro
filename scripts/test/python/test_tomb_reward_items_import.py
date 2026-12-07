"""
===========================================================================

test_tomb_reward_items_import.py - the tomb reward rings' contract.

Behind SRO_QINSHI_TOMB (default on) the import stages Baekryoung step
17's two degree-10 rings, ITEM_CH_RING_10_C and ITEM_EU_RING_10_C, each
with its own type word, in its own itemdata shard under marker-kept
identities with the later client's English names; a switch off reaps
exactly what it added, and is a no-op on a tree it never touched. A
miscast row refuses. The layer runs after the tomb generals' skills in
the tomb family's band.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_items_import
from content import tomb_reward_items_import as rings
from core import pin_file
from core import sro_pk2
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import later_row, text_row
from variant import variant_later_layers

ON = {rings.FLAG: "on"}
OFF = {rings.FLAG: "off"}
NATIVE_ID = 5000
# The fixture's later identities start here, as the v1.696 rows do
# near 46000.
LATER_ID = 46000
RING_CODES = [code for code, _ in rings.ITEMS]


# ================
# TombRewardItemsImportTest
# ================
class TombRewardItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 Media.pk2 with the two ring rows, a decoy degree-10
	# ring the spec does not name and every row's name text, and an
	# output tree with one native item and a name table.
	# ================
	def fixture(self, base, kind=None):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		later.mkdir()
		pk2_fixture.native_client(native, {})
		rows = [later_row(code, LATER_ID + i, list(kind_of), "ring_10.ddj")
			for i, (code, kind_of) in enumerate(rings.ITEMS)]
		if kind:
			rows[0][items.TYPE_FIRST:items.TYPE_FOURTH + 1] = kind
		decoy = later_row("ITEM_CH_RING_10_A", LATER_ID - 1, rings.CH_RING_TYPE, "ring_10.ddj")
		self.media = archive_bytes({
			"itemdata.txt": utf16([["itemdata_45000.txt"]]),
			"itemdata_45000.txt": utf16([decoy] + rows),
			"textdata_object.txt": utf16([text_row(row[items.NAME_KEY]) for row in rows]),
		})
		native_row = ["0"] * items.ITEM_COLUMNS
		native_row[0], native_row[1], native_row[2] = "1", str(NATIVE_ID), "ITEM_NATIVE_THING"
		(text_root / "itemdata.txt").write_bytes(utf16([["itemdata_5000.txt"]]))
		(text_root / "itemdata_5000.txt").write_bytes(utf16([native_row]))
		(text_root / later_items_import.NAME_TABLE).write_bytes(
			utf16([["1", "SN_NATIVE_A", "", "", "", "", "", "", "Native A"]]))
		return later, native, output, text_root

	# ================
	# run_import
	#
	# The layer against the fixture archive; opened records whether
	# any archive was opened.
	# ================
	def run_import(self, later, native, output, env):
		data = self.media
		index = {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}
		self.opened = False

		def open_archives(stack, root, source):
			self.opened = True
			return {"Media": (data, index)}, {"Media": "fixture"}

		def copy_asset_closure(rows, variant, archives, worn=True):
			return []

		with mock.patch.dict(os.environ, env), \
				mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
				mock.patch.object(shared, "copy_asset_closure", copy_asset_closure):
			return rings.add_tomb_reward_items(native, output, later)

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root):
		lines = (text_root / rings.ITEM_SHARD).read_bytes().decode("utf-16").splitlines()
		return [line.split("\t") for line in lines if line]

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		lines = (text_root / "itemdata.txt").read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[0] for line in lines if line]

	# ================
	# test_the_list_is_the_two_rings
	# ================
	def test_the_list_is_the_two_rings(self):
		self.assertEqual(RING_CODES, ["ITEM_CH_RING_10_C", "ITEM_EU_RING_10_C"])
		self.assertEqual(rings.SPEC.flag, "SRO_QINSHI_TOMB")
		self.assertEqual(rings.SPEC.item_shard, "itemdata_350000.txt")

	# ================
	# test_on_stages_the_two_rings
	# ================
	def test_on_stages_the_two_rings(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			rows = self.shard_rows(text_root)
			self.assertEqual(sorted(row[items.CODENAME] for row in rows), sorted(RING_CODES))
			for row in rows:
				kind = dict(rings.ITEMS)[row[items.CODENAME]]
				self.assertEqual(row[items.TYPE_FIRST:items.TYPE_FOURTH + 1], list(kind))
				self.assertGreater(int(row[items.IDENTITY]), NATIVE_ID)
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt", rings.ITEM_SHARD])
			names = (text_root / later_items_import.NAME_TABLE).read_bytes().decode("utf-16")
			self.assertIn("English SN_" + RING_CODES[0], names)
			# A rebuild keeps every identity.
			again = self.run_import(later, native, output, ON)
			self.assertEqual(again["items"], summary["items"])

	# ================
	# test_off_reaps_exactly_the_import
	# ================
	def test_off_reaps_exactly_the_import(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			names = (text_root / later_items_import.NAME_TABLE).read_bytes()
			self.run_import(later, native, output, ON)
			self.assertEqual(self.run_import(later, native, output, OFF), {"enabled": False})
			self.assertFalse((text_root / rings.ITEM_SHARD).exists())
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt"])
			self.assertFalse((output / rings.MARKER).exists())
			self.assertEqual((text_root / later_items_import.NAME_TABLE).read_bytes(), names)

	# ================
	# test_off_on_an_untouched_tree_changes_nothing
	# ================
	def test_off_on_an_untouched_tree_changes_nothing(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			before = {path: path.read_bytes() for path in text_root.iterdir()}
			self.assertEqual(self.run_import(later, native, output, OFF), {"enabled": False})
			self.assertFalse(self.opened)
			self.assertEqual({path: path.read_bytes() for path in text_root.iterdir()}, before)

	# ================
	# test_a_miscast_row_refuses
	# ================
	def test_a_miscast_row_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), kind=["3", "3", "1", "1"])
			with self.assertRaisesRegex(ValueError, "Qin-Shi tomb reward ring row ITEM_CH_RING_10_C is not of type 3/1/5/3"):
				self.run_import(later, native, output, ON)

	# ================
	# test_the_layer_runs_with_the_tomb_family
	# ================
	def test_the_layer_runs_with_the_tomb_family(self):
		layers = variant_later_layers.LATER_LAYERS
		keys = [key for key, _ in layers]
		self.assertEqual(keys.index("tombGeneralSkills") + 1, keys.index("tombRewardItems"))
		self.assertIs(layers[keys.index("tombRewardItems")][1], rings.add_tomb_reward_items)
		self.assertNotIn("tombRewardItems", variant_later_layers.VSRO_LAYERS)


if __name__ == "__main__":
	unittest.main()
