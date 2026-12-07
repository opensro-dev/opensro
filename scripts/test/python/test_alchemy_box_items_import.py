"""
===========================================================================

test_alchemy_box_items_import.py - the Alchemy box items' contract.

Behind SRO_ALCHEMY_BOX the import stages the v1.696 Advanced
Destroyer Rondo (ITEM_ETC_ARCHEMY_RONDO_04, TID 3/3/11/6) in its own
itemdata shard under a marker-kept identity, with the later client's
English name and its icon, and carries the box's tab, tip, help and
refusal captions into the tree's textuisystem in the later client's
English; a switch off reaps exactly what it added. A missing or
miscast row, or a caption the later client lacks, refuses.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import pin_file
from content import alchemy_box_items_import as box_items
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_items_import
from avatars import mall_avatar_import as avatars
from core import sro_pk2
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import later_row, text_row

ON = {box_items.FLAG: "on"}
OFF = {box_items.FLAG: ""}
RONDO = box_items.ITEMS[0][0]
NATIVE_ID = 5000


# ================
# caption_rows
#
# The later textuisystem rows: service, text id, key, Korean, then
# English at column 9, one per caption the import names.
# ================
def caption_rows(symbols):
	return [["1", str(4225 + i), symbol, "", "0", "0", "0", "0", "0", "English " + symbol]
		for i, symbol in enumerate(symbols)]


# ================
# AlchemyBoxItemsImportTest
# ================
class AlchemyBoxItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 Media.pk2 with the Advanced Destroyer Rondo, a
	# decoy rondo and the box's captions, and an output tree with
	# one native item and one native caption.
	# ================
	def fixture(self, base, kind=None, captions=None, drop_rondo=False):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		later.mkdir()
		pk2_fixture.native_client(native, {})
		rows = [later_row("ITEM_ETC_ARCHEMY_RONDO_01", 7465, box_items.RONDO_TYPE, "rondo_01.ddj")]
		if not drop_rondo:
			rows.append(later_row(RONDO, 44094, kind or box_items.RONDO_TYPE, "rondo_04.ddj"))
		self.media = archive_bytes({
			"itemdata.txt": utf16([["itemdata_44000.txt"]]),
			"itemdata_44000.txt": utf16(rows),
			"textdata_object.txt": utf16([text_row("SN_" + RONDO), text_row("SN_" + RONDO + "_TT_DESC")]),
			"textuisystem.txt": utf16([["textuisystem_4200.txt"]]),
			"textuisystem_4200.txt": utf16(caption_rows(box_items.CAPTIONS if captions is None else captions)),
		})
		native_row = ["0"] * items.ITEM_COLUMNS
		native_row[0], native_row[1], native_row[2] = "1", str(NATIVE_ID), "ITEM_NATIVE_THING"
		(text_root / "itemdata.txt").write_bytes(utf16([["itemdata_5000.txt"]]))
		(text_root / "itemdata_5000.txt").write_bytes(utf16([native_row]))
		(text_root / later_items_import.NAME_TABLE).write_bytes(
			utf16([["1", "SN_NATIVE_A", "", "", "", "", "", "", "Native A"]]))
		(text_root / later_items_import.UI_TABLE).write_bytes(
			utf16([["1", "UIIT_NATIVE_A", "", "", "", "Native A", "Native A", "Native A", "Native A", "Native A"]]))
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, later, native, output, env):
		data = self.media
		index = {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}

		def open_archives(stack, root, source):
			return {"Media": (data, index)}, {"Media": "fixture"}

		def copy_asset_closure(rows, variant, archives, worn=True):
			return []

		with mock.patch.dict(os.environ, env), \
				mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
				mock.patch.object(shared, "copy_asset_closure", copy_asset_closure):
			return box_items.add_alchemy_box_items(native, output, later)

	# ================
	# shard_codes
	# ================
	def shard_codes(self, text_root):
		lines = (text_root / box_items.ITEM_SHARD).read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[items.CODENAME] for line in lines if line]

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		lines = (text_root / "itemdata.txt").read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[0] for line in lines if line]

	# ================
	# captions
	#
	# The tree's textuisystem rows as key -> English (the built
	# layout's column 8).
	# ================
	def captions(self, text_root):
		lines = (text_root / later_items_import.UI_TABLE).read_bytes().decode("utf-16").splitlines()
		return {cells[1]: cells[8] for cells in (line.split("\t") for line in lines if line) if len(cells) > 8}

	# ================
	# test_on_stages_the_advanced_rondo_and_captions
	# ================
	def test_on_stages_the_advanced_rondo_and_captions(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			self.assertEqual(self.shard_codes(text_root), [RONDO])
			self.assertGreater(summary["items"][RONDO], NATIVE_ID)
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt", box_items.ITEM_SHARD])
			captions = self.captions(text_root)
			for symbol in box_items.CAPTIONS:
				self.assertEqual(captions[symbol], "English " + symbol)
			self.assertEqual(captions["UIIT_NATIVE_A"], "Native A")
			self.assertEqual(sorted(summary["captions"]), sorted(box_items.CAPTIONS))
			# A rebuild replaces its own rows rather than doubling them.
			self.run_import(later, native, output, ON)
			lines = (text_root / later_items_import.UI_TABLE).read_bytes().decode("utf-16").splitlines()
			self.assertEqual(len([line for line in lines if line]), 1 + len(box_items.CAPTIONS))

	# ================
	# test_off_reaps_exactly_the_import
	# ================
	def test_off_reaps_exactly_the_import(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			names = (text_root / later_items_import.NAME_TABLE).read_bytes()
			ui = (text_root / later_items_import.UI_TABLE).read_bytes()
			self.run_import(later, native, output, ON)
			self.assertEqual(self.run_import(later, native, output, OFF), {"enabled": False})
			self.assertFalse((text_root / box_items.ITEM_SHARD).exists())
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt"])
			self.assertFalse((output / box_items.MARKER).exists())
			self.assertEqual((text_root / later_items_import.NAME_TABLE).read_bytes(), names)
			self.assertEqual((text_root / later_items_import.UI_TABLE).read_bytes(), ui)

	# ================
	# test_a_missing_later_row_refuses
	# ================
	def test_a_missing_later_row_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), drop_rondo=True)
			with self.assertRaisesRegex(ValueError, "no Alchemy box row ITEM_ETC_ARCHEMY_RONDO_04"):
				self.run_import(later, native, output, ON)

	# ================
	# test_a_miscast_later_row_refuses
	# ================
	def test_a_miscast_later_row_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), kind=["3", "3", "11", "9"])
			with self.assertRaisesRegex(ValueError, "Alchemy box row ITEM_ETC_ARCHEMY_RONDO_04 is not of type 3/3/11/6"):
				self.run_import(later, native, output, ON)

	# ================
	# test_a_caption_the_later_client_lacks_refuses
	# ================
	def test_a_caption_the_later_client_lacks_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), captions=box_items.CAPTIONS[:-1])
			with self.assertRaisesRegex(ValueError, "no Alchemy box caption UIIT_MSG_TC_ERROR_NOT_RONDO_HONOR_ITEM"):
				self.run_import(later, native, output, ON)


if __name__ == "__main__":
	unittest.main()
