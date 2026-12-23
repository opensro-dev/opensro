"""
===========================================================================

test_socket_stone_items_import.py - the socket stones' contract.

Behind SRO_SOCKET_ALCHEMY the import stages the v1.696 socket stones
(54 rows, ITEM_ETC_SOCKET_STONE_<kind>_<grade>, TID 3/3/11/8) and the
two socket tools in their own itemdata shard under marker-kept identities, with the later
client's English names and every row's params intact: the kind label,
the equipment class and the granted-skill codenames the server socket
    10|rules will read (#3911). A stone miscast, or one whose name no text
table holds, refuses. A switch off reaps exactly what it added.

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
from content import socket_stone_items_import as socket_items
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_items_import
from avatars import mall_avatar_import as avatars
from core import sro_pk2
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import later_row, text_row

ON = {socket_items.FLAG: "on"}
OFF = {socket_items.FLAG: ""}
NATIVE_ID = 5000
# The stone the param test reads back: a weapon stone with the full
# five granted skills.
PARAM_STONE = "ITEM_ETC_SOCKET_STONE_HEAL_E"
MISCAST = "ITEM_ETC_SOCKET_STONE_MPI_A"
UNNAMED = "ITEM_ETC_SOCKET_STONE_HR_F"


# ================
# param_row
#
# The param stone as the later client authors it: the kind label, the
# weapon class and its five granted skills, at items.PARAM_FIRST on.
# ================
def param_row(code, identity):
	row = later_row(code, identity, socket_items.STONE_TYPE, "socket_stone_heal.ddj")
	cells = [
		("40", "SOCKET_STONE_HEAL_E"), ("1", "weapon"),
	] + [("0", f"SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_0{i}") for i in range(1, 6)]
	for i, (value, label) in enumerate(cells):
		row[items.PARAM_FIRST + 2 * i] = value
		row[items.PARAM_FIRST + 2 * i + 1] = label
	return row


# ================
# SocketStoneItemsImportTest
# ================
class SocketStoneItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 Media.pk2 holding every stone (miscast or unnamed
	# on request) plus a decoy token, their name texts, and an output
	# tree with one native item.
	# ================
	def fixture(self, base, miscast=None, unnamed=None):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		later.mkdir()
		pk2_fixture.native_client(native, {})
		rows = []
		for i, (code, authored) in enumerate(socket_items.SPEC.rows):
			if code == PARAM_STONE:
				rows.append(param_row(code, 26601))
				continue
			kind = ["3", "3", "1", "1"] if code == miscast else authored
			rows.append(later_row(code, 26000 + i, kind, "socket_stone.ddj"))
		rows.append(later_row("ITEM_ETC_SD_TOKEN_01", 27400, socket_items.STONE_TYPE, "token.ddj"))
		names = [["itemdata_30000.txt"]]
		texts = [text_row("SN_" + code) for code, _ in socket_items.SPEC.rows if code != unnamed]
		self.media = archive_bytes({
			"itemdata.txt": utf16(names),
			"itemdata_30000.txt": utf16(rows),
			"textdata_object.txt": utf16(texts),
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
			return socket_items.add_socket_stone_items(native, output, later)

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root):
		lines = (text_root / socket_items.ITEM_SHARD).read_bytes().decode("utf-16").splitlines()
		return [line.split("\t") for line in lines if line]

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		lines = (text_root / "itemdata.txt").read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[0] for line in lines if line]

	# ================
	# test_on_stages_every_stone
	# ================
	def test_on_stages_every_stone(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			want = sorted(code for code, _ in socket_items.SPEC.rows)
			self.assertEqual(sorted(r[items.CODENAME] for r in self.shard_rows(text_root)), want)
			self.assertEqual(sorted(summary["items"]), want)
			self.assertTrue(all(identity > NATIVE_ID for identity in summary["items"].values()))
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt", socket_items.ITEM_SHARD])

	# ================
	# test_on_keeps_the_stones_params
	#
	# The slice the server rules will read: kind label, equipment class
	# and granted-skill codenames survive staging verbatim.
	# ================
	def test_on_keeps_the_stones_params(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			self.run_import(later, native, output, ON)
			staged = next(r for r in self.shard_rows(text_root) if r[items.CODENAME] == PARAM_STONE)
			params = [staged[items.PARAM_FIRST + i] for i in range(14)]
			self.assertEqual(params, [
				"40", "SOCKET_STONE_HEAL_E", "1", "weapon",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_01",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_02",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_03",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_04",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_05",
			])

	# ================
	# test_a_miscast_stone_refuses
	# ================
	def test_a_miscast_stone_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), miscast=MISCAST)
			with self.assertRaisesRegex(ValueError, f"socket stone row {MISCAST} is not of type 3/3/11/8"):
				self.run_import(later, native, output, ON)

	# ================
	# test_a_stone_without_a_name_text_refuses
	#
	# The later Media text tables hold no stone names; an on-build
	# against a tree that lacks them stops here, never staging a
	# nameless item (where they are sourced is the next slice's first
	# question).
	# ================
	def test_a_stone_without_a_name_text_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), unnamed=UNNAMED)
			with self.assertRaisesRegex(ValueError, f"missing equipment names: \\['SN_{UNNAMED}'\\]"):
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
			self.assertFalse((text_root / socket_items.ITEM_SHARD).exists())
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt"])
			self.assertFalse((output / socket_items.MARKER).exists())
			self.assertEqual((text_root / later_items_import.NAME_TABLE).read_bytes(), names)
			self.assertEqual((text_root / later_items_import.UI_TABLE).read_bytes(), ui)


if __name__ == "__main__":
	unittest.main()
