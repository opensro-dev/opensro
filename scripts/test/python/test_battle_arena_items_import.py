"""
===========================================================================

test_battle_arena_items_import.py - the Battle Arena coin's contract.

Behind SRO_BATTLE_ARENA the import stages the v1.696 arena coin
(ITEM_ETC_ARENA_COIN, TID 3/3/5/1) in its own itemdata shard under a
marker-kept identity, with the later client's English name, plus every
item the later store's goods package that the tree lacks (an item the
tree carries is left alone), and the store's two tab group captions
in the later client's English; a switch off reaps exactly what it
added. A miscast row refuses.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import pin_file  # noqa: E402
from content import battle_arena_items_import as arena_items  # noqa: E402
from cap110 import cap110_item_import as shared  # noqa: E402
from cap110 import cap110_items as items  # noqa: E402
from content import jupiter_import as jupiter  # noqa: E402
from content import later_items_import  # noqa: E402
from avatars import mall_avatar_import as avatars  # noqa: E402
from core import sro_pk2  # noqa: E402
from test_nasrun_import import archive_bytes, utf16  # noqa: E402
from test_styria_items_import import later_row, text_row  # noqa: E402

ON = {arena_items.FLAG: "on"}
OFF = {arena_items.FLAG: ""}
COIN = arena_items.ITEMS[0][0]
NATIVE_ID = 5000
# The fixture store: the Chinese good's item stands in the tree, the
# European good's does not.
CARRIED = "ITEM_CH_RING_09_A_RARE"
MISSING = "ITEM_EU_RING_10_A_RARE"
EU_ACCESSORY = ["3", "1", "12", "3"]
CAPTION_TEXT = {
	"SN_STORE_BATTLE_ARENA_CH_GROUP1": "Exchanging Battle arena reward for Chinese character",
	"SN_STORE_BATTLE_ARENA_EU_GROUP1": "Exchanging Battle arena reward for European character",
}


# ================
# store_rows
#
# The later store tables: one good per tab, each a one-item package.
# ================
def store_rows():
	goods = [["1", "11", tab, "PACKAGE_" + code, str(slot)]
		for slot, (tab, code) in enumerate(zip(arena_items.STORE_TABS, (CARRIED, MISSING)))]
	scraps = [["1", "11", "PACKAGE_" + code, code, "0"] for code in (CARRIED, MISSING)]
	return goods, scraps


# ================
# caption_rows
#
# The later textuisystem rows: service, text id, key, Korean, then
# English at column 9.
# ================
def caption_rows(symbols):
	return [["1", str(2533 + i), symbol, "", "0", "0", "0", "0", "0", CAPTION_TEXT[symbol]]
		for i, symbol in enumerate(symbols)]


# ================
# BattleArenaItemsImportTest
# ================
class BattleArenaItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 Media.pk2 with the coin, a decoy token and the
	# coin's name text, and an output tree with one native item.
	# ================
	def fixture(self, base, kind=None, missing_kind=None, captions=None):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = output / later_items_import.TEXT_ROOT
		text_root.mkdir(parents=True)
		later.mkdir()
		native.mkdir()
		coin = later_row(COIN, 27465, kind or arena_items.COIN_TYPE, "honor_medals.ddj")
		decoy = later_row("ITEM_ETC_SD_TOKEN_01", 27400, arena_items.COIN_TYPE, "token.ddj")
		carried = later_row(CARRIED, 5766, ["3", "1", "5", "3"], "ring_09.ddj")
		missing = later_row(MISSING, 42373, missing_kind or EU_ACCESSORY, "ring_10.ddj")
		goods, scraps = store_rows()
		self.media = archive_bytes({
			"itemdata.txt": utf16([["itemdata_27000.txt"]]),
			"itemdata_27000.txt": utf16([decoy, carried, missing, coin]),
			"textdata_object.txt": utf16([text_row(coin[items.NAME_KEY]), text_row(missing[items.NAME_KEY])]),
			"refshopgoods.txt": utf16(goods),
			"refscrapofpackageitem.txt": utf16(scraps),
			"textuisystem.txt": utf16([["textuisystem_2600.txt"]]),
			"textuisystem_2600.txt": utf16(caption_rows(arena_items.CAPTIONS if captions is None else captions)),
		})
		native_row = ["0"] * items.ITEM_COLUMNS
		native_row[0], native_row[1], native_row[2] = "1", str(NATIVE_ID), "ITEM_NATIVE_THING"
		native_ring = list(carried)
		native_ring[items.IDENTITY] = str(NATIVE_ID + 1)
		(text_root / "itemdata.txt").write_bytes(utf16([["itemdata_5000.txt"]]))
		(text_root / "itemdata_5000.txt").write_bytes(utf16([native_row, native_ring]))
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

		def copy_asset_closure(rows, native_root, output_root, archives, worn=True):
			return []

		with mock.patch.dict(os.environ, env), \
				mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
				mock.patch.object(shared, "copy_asset_closure", copy_asset_closure):
			return arena_items.add_battle_arena_items(native, output, later)

	# ================
	# shard_codes
	# ================
	def shard_codes(self, text_root):
		lines = (text_root / arena_items.ITEM_SHARD).read_bytes().decode("utf-16").splitlines()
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
	# The tree's textuisystem rows as key -> English (the built layout's
	# column 8).
	# ================
	def captions(self, text_root):
		lines = (text_root / later_items_import.UI_TABLE).read_bytes().decode("utf-16").splitlines()
		return {cells[1]: cells[8] for cells in (line.split("\t") for line in lines if line) if len(cells) > 8}

	# ================
	# test_on_stages_the_coin_and_the_missing_store_item
	# ================
	def test_on_stages_the_coin_and_the_missing_store_item(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			self.assertEqual(sorted(self.shard_codes(text_root)), sorted([COIN, MISSING]))
			self.assertNotIn(CARRIED, summary["items"])
			self.assertGreater(summary["items"][COIN], NATIVE_ID + 1)
			self.assertGreater(summary["items"][MISSING], NATIVE_ID + 1)
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt", arena_items.ITEM_SHARD])

	# ================
	# test_on_carries_the_store_captions
	# ================
	def test_on_carries_the_store_captions(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			captions = self.captions(text_root)
			for symbol in arena_items.CAPTIONS:
				self.assertEqual(captions[symbol], CAPTION_TEXT[symbol])
			self.assertEqual(captions["UIIT_NATIVE_A"], "Native A")
			self.assertEqual(sorted(summary["captions"]), sorted(arena_items.CAPTIONS))
			# A rebuild replaces its own rows rather than doubling them.
			self.run_import(later, native, output, ON)
			lines = (text_root / later_items_import.UI_TABLE).read_bytes().decode("utf-16").splitlines()
			self.assertEqual(len([line for line in lines if line]), 1 + len(arena_items.CAPTIONS))

	# ================
	# test_a_caption_the_later_client_lacks_refuses
	# ================
	def test_a_caption_the_later_client_lacks_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), captions=arena_items.CAPTIONS[:1])
			with self.assertRaisesRegex(ValueError, "no Battle Arena coin caption SN_STORE_BATTLE_ARENA_EU_GROUP1"):
				self.run_import(later, native, output, ON)

	# ================
	# test_a_miscast_store_item_refuses
	# ================
	def test_a_miscast_store_item_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), missing_kind=["3", "3", "1", "1"])
			with self.assertRaisesRegex(ValueError, f"row {MISSING} is not of type 3/1/5 or 3/1/12"):
				self.run_import(later, native, output, ON)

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
			self.assertFalse((text_root / arena_items.ITEM_SHARD).exists())
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt"])
			self.assertFalse((output / arena_items.MARKER).exists())
			self.assertEqual((text_root / later_items_import.NAME_TABLE).read_bytes(), names)
			self.assertEqual((text_root / later_items_import.UI_TABLE).read_bytes(), ui)

	# ================
	# test_a_miscast_coin_refuses
	# ================
	def test_a_miscast_coin_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), kind=["3", "3", "1", "1"])
			with self.assertRaisesRegex(ValueError, "Battle Arena coin row ITEM_ETC_ARENA_COIN is not of type 3/3/5/1"):
				self.run_import(later, native, output, ON)


if __name__ == "__main__":
	unittest.main()
