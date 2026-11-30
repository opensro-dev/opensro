"""
===========================================================================
test_temple_talisman_import.py - the Forgotten World talismans' contract.

Behind SRO_CAP110_TEMPLE the import stages the 32 native talismans
(TID 3/3/12/5) of the v1.696 client, the rows the v1.188 client carries
too, in their own itemdata shard under marker-kept identities, with the
later client's own English names, its one shared description and their
icon. The temple switch without its cap-110 monster pairing refuses with
the GOD layer's own error, before any archive is opened. A rebuild keeps
the identities and one copy of each text; a switch off reaps exactly
what the import added. A missing or miscast row refuses.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import later_fixtures  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402
from pathlib import Path  # noqa: E402
from unittest import mock  # noqa: E402

import cap110_item_import as shared  # noqa: E402
import cap110_items as items  # noqa: E402
import god_import  # noqa: E402
import god_rewards  # noqa: E402
import jupiter_import as jupiter  # noqa: E402
import later_items_import  # noqa: E402
import mall_avatar_import as avatars  # noqa: E402
import roc_rewards  # noqa: E402
import sro_pk2  # noqa: E402
import temple_talisman_import as talismans  # noqa: E402
import variant_later_layers  # noqa: E402
from test_nasrun_import import archive_bytes, utf16  # noqa: E402
from test_styria_items_import import later_row, text_row  # noqa: E402

ON = {talismans.FLAG: "on", god_import.SPEC.requires: "on"}
OFF = {talismans.FLAG: ""}
# The temple switch on without its cap-110 pairing, as god_import refuses
# it.
PAIRLESS = {talismans.FLAG: "on", god_import.SPEC.requires: ""}
CODES = [code for code, _ in talismans.ITEMS]
DESCRIPTION = "SN_ITEM_TALISMAN_TT_DESC"
NATIVE_ID = 5000


# ================
# TalismanImportTest
# ================
class TalismanImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A scratch world: a fake v1.696 Media.pk2 holding the 32
	# talisman rows, their names, the one description they share and
	# a decoy, and an output tree with one native item and a name
	# table.
	# ================
	def fixture(self, base, drop=None, mutate=None):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = output / later_items_import.TEXT_ROOT
		text_root.mkdir(parents=True)
		later.mkdir()
		native.mkdir()
		rows, texts = [], []
		for offset, (code, kind) in enumerate(talismans.ITEMS):
			if code == drop:
				continue
			row = later_row(code, 32944 + offset, kind, "talisman.ddj")
			# Every talisman names the one description the later client
			# authors once, as the native rows do.
			row[items.DESCRIPTION_KEY] = DESCRIPTION
			if mutate:
				mutate(row)
			rows.append(row)
			texts.append(text_row(row[items.NAME_KEY]))
		texts.append(text_row(DESCRIPTION))
		rows.append(later_row("ITEM_TALISMAN_EVENT_DECOY", 33999, talismans.TALISMAN_TYPE, "decoy.ddj"))
		self.media = archive_bytes({
			**later_fixtures.sharded("itemdata.txt", {"itemdata_35000.txt": rows}),
			"textdata_object.txt": utf16(texts),
		})
		native_row = ["0"] * items.ITEM_COLUMNS
		native_row[0], native_row[1], native_row[2] = "1", str(NATIVE_ID), "ITEM_NATIVE_THING"
		later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": [native_row]})
		(text_root / later_items_import.NAME_TABLE).write_bytes(
			utf16([["1", "SN_NATIVE_A", "", "", "", "", "", "", "Native A"]]))
		return later, native, output, text_root

	# ================
	# run_import
	#
	# One pass on the fixture's archive, the later client present
	# and pinned, the resource copy writing each icon as a later
	# file (its closure walk is the cap-110 import's, tested there).
	# ================
	def run_import(self, later, native, output, env):
		data = self.media
		index = {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}

		def open_archives(stack, root, source):
			self.assertIs(source, avatars.V1696_SOURCE)
			return {"Media": (data, index)}, {"Media": "fixture"}

		def copy_asset_closure(rows, native_root, output_root, archives, worn=True):
			self.assertFalse(worn)
			records = []
			for row in rows:
				path = "icon/" + row[items.ICON].replace("\\", "/")
				target = output_root / shared.FOLDERS["Media"] / path
				target.parent.mkdir(parents=True, exist_ok=True)
				target.write_bytes(b"icon")
				records.append({"archive": "Media", "path": path, "source": "later", "sha256": "x"})
			return records

		with mock.patch.dict(os.environ, env), \
				mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(jupiter, "require_v1696_pin", lambda root, names: None), \
				mock.patch.object(shared, "copy_asset_closure", copy_asset_closure):
			return talismans.add_temple_talismans(native, output, later)

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root):
		lines = (text_root / talismans.ITEM_SHARD).read_bytes().decode("utf-16").splitlines()
		return {row[items.CODENAME]: row for row in (line.split("\t") for line in lines if line)}

	# ================
	# names
	# ================
	def names(self, text_root):
		lines = (text_root / later_items_import.NAME_TABLE).read_bytes().decode("utf-16").splitlines()
		return {row[1]: row for row in (line.split("\t") for line in lines) if len(row) > 8}

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		lines = (text_root / "itemdata.txt").read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[0] for line in lines if line]

	# ================
	# test_on_stages_the_32_talismans
	# ================
	def test_on_stages_the_32_talismans(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			self.assertEqual(len(CODES), 32)
			self.assertEqual(sorted(summary["items"]), sorted(CODES))
			rows = self.shard_rows(text_root)
			self.assertEqual(sorted(rows), sorted(CODES))
			for code in CODES:
				self.assertEqual(rows[code][items.TYPE_FIRST:items.TYPE_FOURTH + 1], talismans.TALISMAN_TYPE)
				self.assertEqual(rows[code][items.ICON], "item\\etc\\talisman.ddj")
				self.assertEqual(rows[code][items.PLACEHOLDER_NAME], items.UNUSED)
				self.assertGreater(int(rows[code][items.IDENTITY]), NATIVE_ID)
				self.assertEqual(int(rows[code][items.IDENTITY]), summary["items"][code])
			self.assertEqual(self.manifest(text_root).count(talismans.ITEM_SHARD), 1)
			names = self.names(text_root)
			for code in CODES:
				self.assertIn("SN_" + code, names)
				self.assertEqual(names["SN_" + code][8], "English SN_" + code)
			# The one description every row names joins once, not 32
			# times.
			self.assertIn(DESCRIPTION, names)
			self.assertEqual(names[DESCRIPTION][8], "English " + DESCRIPTION)
			self.assertEqual(sorted(summary["texts"]), sorted(["SN_" + code for code in CODES] + [DESCRIPTION]))
			self.assertEqual(summary["absentDescriptions"], [])
			marker = json.loads((output / talismans.MARKER).read_text(encoding="utf-8"))
			self.assertEqual(marker["items"], summary["items"])
			# The reader god_rewards.add_rewards joins through finds
			# every staged talisman in the tree.
			installed = roc_rewards.installed_items(text_root)
			self.assertTrue(set(CODES) <= set(installed))

	# ================
	# test_the_layer_runs_immediately_before_god
	#
	# The rewards join reads the installed items, so the talisman layer
	# must run in the step just before the GOD layer.
	# ================
	def test_the_layer_runs_immediately_before_god(self):
		layers = variant_later_layers.LATER_LAYERS
		keys = [key for key, _ in layers]
		self.assertEqual(keys.index("templeTalismans") + 1, keys.index("god"))
		self.assertIs(layers[keys.index("templeTalismans")][1], talismans.add_temple_talismans)

	# ================
	# test_the_codenames_are_the_god_evidences_talismans
	#
	# The rows staged are exactly the ITEM_TALISMAN_* members the
	# committed rewards evidence names, so the join can keep every one.
	# ================
	def test_the_codenames_are_the_god_evidences_talismans(self):
		source = json.loads(god_rewards.SOURCE.read_text(encoding="utf-8"))
		members = {member["codename"] for group in source["groups"].values() for member in group
			if member["codename"].startswith("ITEM_TALISMAN_")}
		self.assertEqual(sorted(members), sorted(CODES))
		self.assertEqual(len(CODES), 32)

	# ================
	# test_the_pairing_refuses_before_any_archive
	#
	# The temple switch without its cap-110 pairing refuses with the GOD
	# layer's own error first, before an archive is opened.
	# ================
	def test_the_pairing_refuses_before_any_archive(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			with mock.patch.dict(os.environ, PAIRLESS), \
					mock.patch.object(avatars, "open_archives", side_effect=AssertionError("archive opened")):
				with self.assertRaisesRegex(ValueError, "SRO_CAP110_TEMPLE requires SRO_CAP110_MONSTERS"):
					talismans.add_temple_talismans(native, output, later)
			self.assertFalse((text_root / talismans.ITEM_SHARD).exists())
			self.assertFalse((output / talismans.MARKER).exists())

	# ================
	# test_a_rebuild_keeps_identities_and_bytes
	# ================
	def test_a_rebuild_keeps_identities_and_bytes(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			first = self.run_import(later, native, output, ON)
			shard = (text_root / talismans.ITEM_SHARD).read_bytes()
			names = (text_root / later_items_import.NAME_TABLE).read_bytes()
			second = self.run_import(later, native, output, ON)
			self.assertEqual(second["items"], first["items"])
			self.assertEqual((text_root / talismans.ITEM_SHARD).read_bytes(), shard)
			self.assertEqual((text_root / later_items_import.NAME_TABLE).read_bytes(), names)
			self.assertEqual(self.manifest(text_root).count(talismans.ITEM_SHARD), 1)

	# ================
	# test_off_reaps_exactly_the_import
	# ================
	def test_off_reaps_exactly_the_import(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			native_names = (text_root / later_items_import.NAME_TABLE).read_bytes()
			self.run_import(later, native, output, ON)
			icon = output / shared.FOLDERS["Media"] / "icon" / "item" / "etc" / "talisman.ddj"
			self.assertTrue(icon.exists())
			summary = self.run_import(later, native, output, OFF)
			self.assertEqual(summary, {"enabled": False})
			self.assertFalse((text_root / talismans.ITEM_SHARD).exists())
			self.assertNotIn(talismans.ITEM_SHARD, self.manifest(text_root))
			self.assertFalse((output / talismans.MARKER).exists())
			self.assertFalse(icon.exists())
			self.assertEqual((text_root / later_items_import.NAME_TABLE).read_bytes(), native_names)
			# The native item stands untouched beside the reap.
			self.assertIn(later_fixtures.archive_case("itemdata_5000.txt"), self.manifest(text_root))

	# ================
	# test_off_without_a_prior_import_changes_nothing
	# ================
	def test_off_without_a_prior_import_changes_nothing(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			before = {path.name: path.read_bytes() for path in text_root.iterdir()}
			summary = self.run_import(later, native, output, OFF)
			self.assertEqual(summary, {"enabled": False})
			after = {path.name: path.read_bytes() for path in text_root.iterdir()}
			self.assertEqual(after, before)

	# ================
	# test_a_missing_later_row_refuses
	# ================
	def test_a_missing_later_row_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root), drop=CODES[5])
			with self.assertRaisesRegex(ValueError, "no Forgotten World talisman row " + CODES[5]):
				self.run_import(later, native, output, ON)
			self.assertFalse((text_root / talismans.ITEM_SHARD).exists())

	# ================
	# test_a_miscast_later_row_refuses
	# ================
	def test_a_miscast_later_row_refuses(self):
		def miscast(row):
			if row[items.CODENAME] == CODES[0]:
				row[items.TYPE_FOURTH] = "1"

		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root), mutate=miscast)
			with self.assertRaisesRegex(ValueError, "is not of type 3/3/12/5"):
				self.run_import(later, native, output, ON)


if __name__ == "__main__":
	unittest.main()
