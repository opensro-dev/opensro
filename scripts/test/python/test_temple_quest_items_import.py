"""
===========================================================================

test_temple_quest_items_import.py - the Forgotten World quest items' contract.

Behind SRO_FORGOTTEN_WORLD_ENTRY (with SRO_CAP110_TEMPLE) the import
stages the 47 ITEM_QNO_FW_* rows, TID 3/3/9/0, in its own itemdata shard
under marker-kept identities with the later client's English names; a
switch off reaps exactly what it added, and is a no-op on a tree it
never touched. The entry switch without the temple switch refuses
before any archive opens, with the one error every entry layer shares.
A miscast row refuses. The layer runs after the entry content it
belongs to.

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
from content import god_import
from content import later_items_import
from content import temple_quest_items_import as quest_items
from core import pin_file
from core import sro_pk2
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import later_row, text_row
from variant import variant_later_layers

ON = {quest_items.FLAG: "on", god_import.TEMPLE_FLAG: "on"}
OFF = {quest_items.FLAG: "", god_import.TEMPLE_FLAG: ""}
ENTRY_ONLY = {quest_items.FLAG: "on", god_import.TEMPLE_FLAG: ""}
NATIVE_ID = 5000
# The fixture's later identities start here, as the v1.696 rows do
# near 46000.
LATER_ID = 46000
QUEST_COUNT = 47


# ================
# TempleQuestItemsImportTest
# ================
class TempleQuestItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 Media.pk2 with the 47 quest rows, a decoy quest
	# item of another band and every row's name text, and an output
	# tree with one native item and a name table.
	# ================
	def fixture(self, base, kind=None):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		later.mkdir()
		pk2_fixture.native_client(native, {})
		rows = [later_row(code, LATER_ID + i, quest_items.QUEST_ITEM_TYPE, "material_mark.ddj")
			for i, code in enumerate(quest_items.CODENAMES)]
		if kind:
			rows[0][items.TYPE_FIRST:items.TYPE_FOURTH + 1] = kind
		decoy = later_row("ITEM_QNO_AR_DECOY_1", LATER_ID - 1, quest_items.QUEST_ITEM_TYPE, "material_eye.ddj")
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
			return quest_items.add_temple_quest_items(native, output, later)

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root):
		lines = (text_root / quest_items.ITEM_SHARD).read_bytes().decode("utf-16").splitlines()
		return [line.split("\t") for line in lines if line]

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		lines = (text_root / "itemdata.txt").read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[0] for line in lines if line]

	# ================
	# test_the_list_is_the_quests_47_items
	# ================
	def test_the_list_is_the_quests_47_items(self):
		self.assertEqual(len(quest_items.CODENAMES), QUEST_COUNT)
		self.assertEqual(list(quest_items.CODENAMES), sorted(set(quest_items.CODENAMES)))
		for code in quest_items.CODENAMES:
			self.assertRegex(code, r"^ITEM_QNO_FW_(RB|BA|GS|RS)[12]_\d{3}_1$")

	# ================
	# test_on_stages_the_47_quest_items
	# ================
	def test_on_stages_the_47_quest_items(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			rows = self.shard_rows(text_root)
			self.assertEqual(sorted(row[items.CODENAME] for row in rows), list(quest_items.CODENAMES))
			for row in rows:
				self.assertEqual(row[items.TYPE_FIRST:items.TYPE_FOURTH + 1], quest_items.QUEST_ITEM_TYPE)
				self.assertGreater(int(row[items.IDENTITY]), NATIVE_ID)
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt", quest_items.ITEM_SHARD])
			names = (text_root / later_items_import.NAME_TABLE).read_bytes().decode("utf-16")
			self.assertIn("English SN_" + quest_items.CODENAMES[0], names)
			# A rebuild keeps every identity.
			again = self.run_import(later, native, output, ON)
			self.assertEqual(again["items"], summary["items"])

	# ================
	# test_entry_without_the_temple_refuses_before_reading
	# ================
	def test_entry_without_the_temple_refuses_before_reading(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			with self.assertRaisesRegex(ValueError, "SRO_FORGOTTEN_WORLD_ENTRY requires SRO_CAP110_TEMPLE"):
				self.run_import(later, native, output, ENTRY_ONLY)
			self.assertFalse(self.opened)
			self.assertFalse((text_root / quest_items.ITEM_SHARD).exists())

	# ================
	# test_off_reaps_exactly_the_import
	# ================
	def test_off_reaps_exactly_the_import(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			names = (text_root / later_items_import.NAME_TABLE).read_bytes()
			self.run_import(later, native, output, ON)
			self.assertEqual(self.run_import(later, native, output, OFF), {"enabled": False})
			self.assertFalse((text_root / quest_items.ITEM_SHARD).exists())
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt"])
			self.assertFalse((output / quest_items.MARKER).exists())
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
			first = quest_items.CODENAMES[0]
			with self.assertRaisesRegex(ValueError, f"Forgotten World quest item row {first} is not of type 3/3/9/0"):
				self.run_import(later, native, output, ON)

	# ================
	# test_the_layer_runs_after_the_entry_content
	# ================
	def test_the_layer_runs_after_the_entry_content(self):
		layers = variant_later_layers.LATER_LAYERS
		keys = [key for key, _ in layers]
		self.assertEqual(keys.index("templeTriggers") + 1, keys.index("templeQuestItems"))
		self.assertIs(layers[keys.index("templeQuestItems")][1], quest_items.add_temple_quest_items)
		self.assertNotIn("templeQuestItems", variant_later_layers.VSRO_LAYERS)


if __name__ == "__main__":
	unittest.main()
