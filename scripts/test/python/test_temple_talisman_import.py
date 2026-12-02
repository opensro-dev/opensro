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
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_fixtures  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import tempfile  # noqa: E402
import unittest  # noqa: E402
from pathlib import Path  # noqa: E402
from unittest import mock  # noqa: E402

from cap110 import cap110_item_import as shared  # noqa: E402
from cap110 import cap110_items as items  # noqa: E402
from core import pin_file  # noqa: E402
from content import god_import  # noqa: E402
from content import god_rewards  # noqa: E402
from content import jupiter_import as jupiter  # noqa: E402
from content import later_items_import  # noqa: E402
from avatars import mall_avatar_import as avatars  # noqa: E402
from content import roc_rewards  # noqa: E402
from core import sro_pk2  # noqa: E402
from content import temple_talisman_import as talismans  # noqa: E402
from variant import variant_later_layers  # noqa: E402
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
# The four theme code names, in the book's own ID order. The item rows
# name the theme their slot belongs to (collectionbook_item.txt).
THEME_CODES = (
	"THEME_GOD_TOGUI_RED_BLOOD",
	"THEME_GOD_FLAME_BURNING_ABYSS",
	"THEME_GOD_WRECK_GREEN_DEEP_SEE",
	"THEME_GOD_WRECK_BLAME_SEE",
)


# ================
# book_theme_rows / book_item_rows
#
# The client's own Collection Book tables: four themes of eight, the
# items in the import's order.
# ================
def book_theme_rows():
	return [
		["1", str(theme), code, "", "SN_" + code, "SN_" + code + "_TT_DESC", "8"]
		for theme, code in enumerate(THEME_CODES, 1)
	]


def book_item_rows():
	rows = []
	for index, (code, _) in enumerate(talismans.ITEMS):
		theme, slot = index // 8 + 1, index % 8 + 1
		rows.append([
			"1", code, "", THEME_CODES[theme - 1], str(theme), str(slot),
			"SN_" + code + "_TT_DESC_STORY", "icon\\item\\etc\\talisman_%02d.ddj" % index,
		])
	return rows


# ================
# caption_row
#
# One raw v1.696 textuisystem row: the key at column 2 and the English
# at 9 (later_mall_goods.later_label_texts reads the raw shard).
# ================
def caption_row(index, key):
	cells = ["1", str(4600 + index), key, ""] + [""] * 13
	cells[9] = "English " + key
	return cells



# ================
# TalismanImportTest
# ================
class TalismanImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A scratch world: a fake v1.696 Media.pk2 holding the 32
	# talisman rows, their names, the one description they share and
	# a decoy, the book's themes/items/texts and the window's
	# captions, and an output tree with one native item and a name
	# table.
	# ================
	def fixture(self, base, drop=None, mutate=None, mutate_book=None):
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
		book_themes, book_items = book_theme_rows(), book_item_rows()
		if mutate_book:
			mutate_book(book_themes, book_items)
		story_texts = [text_row(row[6]) for row in book_items]
		theme_texts = [text_row(row[4]) for row in book_themes] + [text_row(row[5]) for row in book_themes]
		captions = [caption_row(index, key) for index, key in enumerate(talismans.UI_SYMBOLS)]
		self.media = archive_bytes({
			**later_fixtures.sharded("itemdata.txt", {"itemdata_35000.txt": rows}),
			"textdata_object.txt": utf16(texts + theme_texts + story_texts),
			"textuisystem.txt": utf16(captions),
			talismans.BOOK_THEME_TABLE: utf16(book_themes),
			talismans.BOOK_ITEM_TABLE: utf16(book_items),
		})
		(later / "Media.pk2").write_bytes(self.media)
		native_row = ["0"] * items.ITEM_COLUMNS
		native_row[0], native_row[1], native_row[2] = "1", str(NATIVE_ID), "ITEM_NATIVE_THING"
		later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": [native_row]})
		(text_root / later_items_import.NAME_TABLE).write_bytes(
			utf16([["1", "SN_NATIVE_A", "", "", "", "", "", "", "Native A"]]))
		(text_root / later_items_import.UI_TABLE).write_bytes(
			utf16([["1", "UIIT_NATIVE_LABEL", "Native", "", "", "", "", "", "", "Native label"]]))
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

		def copy_resource_closure(seeds, native_root, output_root, archives, posture=None):
			records = []
			for archive, path in seeds:
				target = output_root / shared.FOLDERS[archive] / path
				target.parent.mkdir(parents=True, exist_ok=True)
				target.write_bytes(b"art")
				records.append({"archive": archive, "path": path, "source": "later", "sha256": "x"})
			return records

		with mock.patch.dict(os.environ, env), \
				mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
				mock.patch.object(shared, "copy_asset_closure", copy_asset_closure), \
				mock.patch.object(shared, "copy_resource_closure", copy_resource_closure):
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
	# catalog
	# ================
	def catalog(self, output):
		return json.loads((output / talismans.BOOK_CATALOG).read_text(encoding="utf-8"))

	# ================
	# ui_rows
	# ================
	def ui_rows(self, text_root):
		lines = (text_root / later_items_import.UI_TABLE).read_bytes().decode("utf-16").splitlines()
		return {row[1]: row for row in (line.split("\t") for line in lines) if len(row) > 1}

	# ================
	# test_on_stages_the_collection_book
	#
	# The four themes and 32 items in the client's data file, the
	# theme/story texts, the eight captions, the big icons and the
	# underbar icon. The catalog's themes complete at 8 and its item
	# order is the import's own.
	# ================
	def test_on_stages_the_collection_book(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertEqual(summary["catalog"], talismans.BOOK_CATALOG)
			catalog = self.catalog(output)
			self.assertEqual(catalog["format"], "opensro-collection-book-v1")
			self.assertEqual([theme["id"] for theme in catalog["themes"]], [1, 2, 3, 4])
			self.assertEqual([theme["codeName"] for theme in catalog["themes"]], list(THEME_CODES))
			self.assertEqual([theme["completeNum"] for theme in catalog["themes"]], [8, 8, 8, 8])
			self.assertEqual(catalog["themes"][0]["nameKey"], "SN_THEME_GOD_TOGUI_RED_BLOOD")
			self.assertEqual(catalog["themes"][0]["descKey"], "SN_THEME_GOD_TOGUI_RED_BLOOD_TT_DESC")
			self.assertEqual([item["codeName"] for item in catalog["items"]], CODES)
			for index, item in enumerate(catalog["items"]):
				self.assertEqual((item["themeId"], item["slot"]), (index // 8 + 1, index % 8 + 1))
				self.assertEqual(item["storyKey"], "SN_" + item["codeName"] + "_TT_DESC_STORY")
				self.assertEqual(item["bigIcon"], "icon/item/etc/talisman_%02d.ddj" % index)
			self.assertEqual(catalog["underbarIcon"], talismans.UNDERBAR_ICON)
			names = self.names(text_root)
			for code in THEME_CODES:
				self.assertIn("SN_" + code, names)
				self.assertIn("SN_" + code + "_TT_DESC", names)
			for code in CODES:
				self.assertIn("SN_" + code + "_TT_DESC_STORY", names)
			ui = self.ui_rows(text_root)
			for symbol in talismans.UI_SYMBOLS:
				self.assertIn(symbol, ui)
				self.assertEqual(ui[symbol][8], "English " + symbol)
			staged = {record["path"] for record in summary["assets"]}
			self.assertIn(talismans.UNDERBAR_ICON, staged)
			for index in range(len(CODES)):
				self.assertIn("icon/item/etc/talisman_%02d.ddj" % index, staged)

	# ================
	# test_the_book_refuses_a_repeated_slot
	#
	# The reference validation (finding section 1) needs one row per
	# theme slot; a duplicate refuses before anything is staged.
	# ================
	def test_the_book_refuses_a_repeated_slot(self):
		def repeated(themes, items):
			items[1][5] = items[0][5]

		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root), mutate_book=repeated)
			with self.assertRaisesRegex(ValueError, "not themes 1..4 at slots 1..8 once"):
				self.run_import(later, native, output, ON)
			self.assertFalse((text_root / talismans.ITEM_SHARD).exists())
			self.assertFalse((output / talismans.BOOK_CATALOG).exists())

	# ================
	# test_the_book_refuses_a_foreign_codename
	# ================
	def test_the_book_refuses_a_foreign_codename(self):
		def foreign(themes, items):
			items[0][1] = "ITEM_TALISMAN_NOT_IN_THE_IMPORT"

		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root), mutate_book=foreign)
			with self.assertRaisesRegex(ValueError, "do not name exactly the 32 talisman codenames"):
				self.run_import(later, native, output, ON)
			self.assertFalse((text_root / talismans.ITEM_SHARD).exists())

	# ================
	# test_off_reaps_the_book
	# ================
	def test_off_reaps_the_book(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			native_ui = (text_root / later_items_import.UI_TABLE).read_bytes()
			self.run_import(later, native, output, ON)
			big_icon = output / shared.FOLDERS["Media"] / "icon" / "item" / "etc" / "talisman_00.ddj"
			underbar = output / shared.FOLDERS["Media"] / talismans.UNDERBAR_ICON
			self.assertTrue(big_icon.exists())
			self.assertTrue(underbar.exists())
			self.run_import(later, native, output, OFF)
			self.assertFalse((output / talismans.BOOK_CATALOG).exists())
			self.assertFalse(big_icon.exists())
			self.assertFalse(underbar.exists())
			self.assertEqual((text_root / later_items_import.UI_TABLE).read_bytes(), native_ui)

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
			self.assertEqual(sorted(summary["texts"]), sorted(
				["SN_" + code for code in CODES] + [DESCRIPTION]
				+ ["SN_" + code for code in THEME_CODES]
				+ ["SN_" + code + "_TT_DESC" for code in THEME_CODES]
				+ ["SN_" + code + "_TT_DESC_STORY" for code in CODES]))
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
	# test_an_overlapping_output_refuses_before_reaping
	#
	# A path mistake must not delete a file: the overlap refusal comes
	# before the off path's reap, so the recorded catalog stays.
	# ================
	def test_an_overlapping_output_refuses_before_reaping(self):
		with tempfile.TemporaryDirectory() as root:
			base = Path(root)
			native = base / "native"
			output = native / "nested"
			output.mkdir(parents=True)
			catalog = output / talismans.BOOK_CATALOG
			catalog.parent.mkdir(parents=True)
			catalog.write_text("{}", encoding="utf-8")
			(output / talismans.MARKER).write_text(
				json.dumps({"catalog": talismans.BOOK_CATALOG}), encoding="utf-8")
			with mock.patch.dict(os.environ, OFF):
				with self.assertRaisesRegex(ValueError, "output must be separate from native extraction"):
					talismans.add_temple_talismans(native, output, base / "later")
			self.assertTrue(catalog.exists())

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
