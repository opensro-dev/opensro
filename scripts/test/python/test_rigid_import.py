"""
===========================================================================

test_rigid_import.py - the Rigid L2 summon scrolls' staging (#3785)

Pins the committed extraction the import stages (the monster link,
family type, required level and cooltime the server's use path
reads), the authored name rows (the only part of the layer no game
source carries), and the item shard's stage/reap round trip.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
from content import alexandria_npcs as characters
import later_fixtures
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import rigid_import as rigid
from core import sro_pk2

# The scrolls' drop model and icon, by game path.
MODEL = "Data/res/item/etc/drop_scroll.bsr"
ICON = "Media/icon/item/etc/e050729_summon_scroll.ddj"


# ================
# utf16
# ================
def utf16(rows):
	return b"\xff\xfe" + "".join("\t".join(row) + "\r\n" for row in rows).encode("utf-16-le")


# ================
# pk2
#
# A test archive holding files at nested paths ({"a/b.txt": bytes}),
# the shape test_later_world_import.py builds with the same writer.
# ================
# RigidScrollRowsTest
# ================
class RigidScrollRowsTest(unittest.TestCase):
	# ================
	# test_every_scroll_row_carries_its_use_path_inputs
	#
	# The v1.188 use path reads the monster from parameter 1's
	# description and the 600000 ms family cooltime from parameter
	# 4; the family type and required level ride the common fields.
	# ================
	def test_every_scroll_row_carries_its_use_path_inputs(self):
		rows = {row[rigid.ITEM_CODE]: row for row in rigid.scroll_rows()}
		self.assertEqual(set(rows), set(rigid.SCROLLS))
		for code, row in rows.items():
			monster, _display = rigid.SCROLLS[code]
			self.assertEqual(len(row), 160)
			self.assertEqual(row[9:13], ["3", "3", "3", "23"])
			self.assertEqual(row[rigid.ITEM_REQ_LEVEL], "90")
			self.assertEqual(row[118], "-1")
			self.assertEqual(row[119], monster)
			self.assertEqual(row[124], "600000")
			self.assertEqual(row[125], "COOLTIME:0x000000F1")
			self.assertEqual(row[53], "item\\etc\\drop_scroll.bsr")
			self.assertEqual(row[54], "item\\etc\\e050729_summon_scroll.ddj")

	# ================
	# test_no_staged_parameter_is_below_the_none_value
	#
	# The item loaders refuse a parameter below -1; the extraction's
	# two damaged unused slots (URUCHI p5 -257, IVY p18 -65537) stage
	# as -1, and every other slot stays as extracted.
	# ================
	def test_no_staged_parameter_is_below_the_none_value(self):
		raw = {entry["codename"]: entry["row"]
			for entry in json.loads(rigid.ROWS_FILE.read_text(encoding="utf-8"))["rows"]}
		rows = {row[rigid.ITEM_CODE]: row for row in rigid.scroll_rows()}
		self.assertEqual(raw["ITEM_RIGID_URUCHI_L2_SUMMON_SCROLL"][126], "-257")
		self.assertEqual(raw["ITEM_RIGID_IVY_L2_SUMMON_SCROLL"][152], "-65537")
		for code, row in rows.items():
			for k in range(rigid.PARAM_SLOTS):
				self.assertGreaterEqual(int(row[rigid.PARAM_FIRST + 2 * k]), -1, f"{code} parameter {k + 1}")
			changed = [i for i, (a, b) in enumerate(zip(raw[code], row)) if a != b]
			expected = {"ITEM_RIGID_URUCHI_L2_SUMMON_SCROLL": [126], "ITEM_RIGID_IVY_L2_SUMMON_SCROLL": [152]}
			self.assertEqual(changed, expected.get(code, []), code)

	# ================
	# test_an_unused_slot_keeps_a_real_value
	#
	# Retail unused slots hold 0, 1, 50 and 100; only a negative
	# value other than -1 is damage.
	# ================
	def test_an_unused_slot_keeps_a_real_value(self):
		row = ["0"] * rigid.ITEM_COLUMNS
		for k in range(rigid.PARAM_SLOTS):
			row[rigid.PARAM_FIRST + 2 * k], row[rigid.PARAM_FIRST + 2 * k + 1] = "-1", "xxx"
		row[120], row[122], row[128], row[129] = "50", "-9", "-3", "MOB_X"
		fixed = rigid.unused_parameters(row)
		self.assertEqual((fixed[120], fixed[122], fixed[128]), ("50", "-1", "-3"))

	# ================
	# test_the_uruchi_name_symbol_keeps_the_extraction_spelling
	#
	# The ISRO-R row names SN_..._SUMNON_SCROLL (one M short); the
	# staged texts follow the row, so the name resolves.
	# ================
	def test_the_uruchi_name_symbol_keeps_the_extraction_spelling(self):
		rows = {row[rigid.ITEM_CODE]: row for row in rigid.scroll_rows()}
		self.assertEqual(rows["ITEM_RIGID_URUCHI_L2_SUMMON_SCROLL"][rigid.ITEM_NAME],
			"SN_ITEM_RIGID_URUCHI_L2_SUMNON_SCROLL")


# ================
# RigidAuthoredTextsTest
# ================
class RigidAuthoredTextsTest(unittest.TestCase):
	# ================
	# test_texts_cover_every_symbol_the_rows_name
	# ================
	def test_texts_cover_every_symbol_the_rows_name(self):
		rows = rigid.scroll_rows()
		texts = rigid.authored_texts(rows)
		named = [row[rigid.ITEM_NAME] for row in rows] + [row[rigid.ITEM_DESC] for row in rows]
		self.assertEqual(sorted(named), sorted(row[1] for row in texts))
		by_symbol = {row[1]: row for row in texts}
		for row in rows:
			monster, display = rigid.SCROLLS[row[rigid.ITEM_CODE]]
			self.assertEqual(by_symbol[row[rigid.ITEM_NAME]][5], rigid.ITEM_NAME_TEXT)
			self.assertIn(display, by_symbol[row[rigid.ITEM_DESC]][5])


# ================
# RigidKindNamesTest
#
# The three kinds v1.696 names in Korean only take their English from
# this layer's staged rows, never from the retail completion catalog:
# a catalog key the tree lacks failed every build without the v1.696
# client (#4466).
# ================
class RigidKindNamesTest(unittest.TestCase):
	def test_a_placeholder_english_cell_takes_the_layer_name(self):
		texts = [["1", "SN_MOB_AM_IVY_L2", "금강급", "", "", "", "", "", "0", "", ""],
			["1", "SN_MOB_EU_KERBEROS_L2", "태백급", "", "", "", "", "", "Shipped", "", ""],
			["1", "SN_OTHER", "x", "", "", "", "", "", "", "", ""]]
		rigid.later_world_import.fill_layer_english(texts, rigid.KIND_NAMES)
		english = characters.TEXT_ENGLISH_COLUMN
		self.assertEqual(texts[0][english], rigid.KIND_NAMES["SN_MOB_AM_IVY_L2"])
		self.assertEqual(texts[1][english], "Shipped", "a shipped translation stays")
		self.assertEqual(texts[2][english], "", "a symbol the layer does not name is untouched")

	def test_every_name_is_a_staged_kind_and_none_is_in_the_retail_catalog(self):
		self.assertEqual(set(rigid.KIND_NAMES), {"SN_" + code for code in rigid.KINDS} - {"SN_MOB_TQ_BLACKSNAKE_L3"})
		catalog = json.loads((Path(rigid.__file__).parents[1] / "build" / "shared" / "englishCompletions" / "textdataname.json")
			.read_text(encoding="utf-8"))
		self.assertEqual(set(rigid.KIND_NAMES) & set(catalog), set())
		for name in rigid.KIND_NAMES.values():
			self.assertRegex(name, r"^[A-Za-z][A-Za-z -]+$")


# ================
# table
#
# A textdata table's rows as the variant reads it.
# ================
def table(variant, name):
	return rigid.tables.table_rows(variant.read(pk2_fixture.text_path(name)))


# ================
# RigidItemStagingTest
# ================
class RigidItemStagingTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A native client holding the scrolls' icon and, with model, their
	# drop model (the shipped party summon scroll's own assets), and the
	# variant's textdata seeded as the earlier build stages leave it.
	# ================
	def fixture(self, model=True):
		native = {
			**pk2_fixture.text_files(later_fixtures.sharded("itemdata.txt", {"itemdata_5000.txt": []})),
			ICON: b"JMXVDDJ 0101",
		}
		if model:
			native[MODEL] = b"JMXVRES 0109" + bytes(256)
		variant = pk2_fixture.scratch_variant(self, native)
		pk2_fixture.lay_tables(variant, {
			"itemdata.txt": later_fixtures.index("itemdata_5000.txt"),
			"textdataname.txt": utf16([["1", "SN_NATIVE", "x", "", "", "Native", "", "", "", "", ""]]),
		})
		self.enterContext(mock.patch.object(rigid.item_import, "resource_dependencies",
			lambda requests: [[] for _ in requests]))
		return variant

	# ================
	# archives
	#
	# The empty archives add_rigid builds from the layer's declared
	# set: the staging runs against whatever the declaration names,
	# so a declaration that drops an archive fails here (it dropped
	# Data once, and the real build died at the model closure).
	# ================
	def archives(self):
		return {name: (b"", {}) for name in rigid.ARCHIVES}

	# ================
	# test_stage_then_reap_round_trip
	# ================
	def test_stage_then_reap_round_trip(self):
		variant = self.fixture()
		summary = rigid.add_items(variant, self.archives(), {})
		shard_rows = table(variant, rigid.ITEM_SHARD)
		self.assertEqual(len(shard_rows), 8)
		ids = [int(row[rigid.ITEM_ID]) for row in shard_rows]
		self.assertEqual(len(set(ids)), 8)
		self.assertEqual({row[rigid.ITEM_CODE] for row in shard_rows}, set(rigid.SCROLLS))
		manifest = [row[0] for row in table(variant, "itemdata.txt") if row]
		self.assertEqual(manifest, [later_fixtures.archive_case("itemdata_5000.txt"), rigid.ITEM_SHARD])
		names = variant.read(pk2_fixture.text_path("textdataname.txt")).decode("utf-16")
		for symbol in summary["itemSymbols"]:
			self.assertIn(symbol, names)
		self.assertIn("SN_NATIVE", names)

		again = rigid.add_items(variant, self.archives(), summary)
		self.assertEqual(again["items"], summary["items"])
		manifest = [row[0] for row in table(variant, "itemdata.txt") if row]
		self.assertEqual(manifest.count(rigid.ITEM_SHARD), 1)

		rigid.reap_items(variant, again)
		self.assertFalse(variant.exists(pk2_fixture.text_path(rigid.ITEM_SHARD)))
		manifest = [row[0] for row in table(variant, "itemdata.txt") if row]
		self.assertEqual(manifest, [later_fixtures.archive_case("itemdata_5000.txt")])
		names = variant.read(pk2_fixture.text_path("textdataname.txt")).decode("utf-16")
		self.assertIn("SN_NATIVE", names)
		for symbol in summary["itemSymbols"]:
			self.assertNotIn(symbol, names)

	# ================
	# test_the_item_closure_resolves_the_drop_model_from_the_data_archive
	#
	# The scrolls' drop model is a Data record, not a Media one: with
	# the model absent from the native tree the closure must take it
	# from the layer's Data archive, enrol it in the marker and reap
	# it (T5145: declared as Media alone, the layer died here).
	# ================
	def test_the_item_closure_resolves_the_drop_model_from_the_data_archive(self):
		variant = self.fixture(model=False)
		data = pk2_fixture.archive_bytes({"res/item/etc/drop_scroll.bsr": b"JMXVRES 0109" + bytes(64)})
		index = {rigid.item_import.normalized_path(entry.path): entry
			for entry in sro_pk2.read_directory(data)}
		archives = self.archives()
		archives["Data"] = (data, index)
		summary = rigid.add_items(variant, archives, {})
		self.assertTrue(variant.exists(MODEL))
		self.assertEqual([record["path"] for record in summary["itemResources"]],
			["res/item/etc/drop_scroll.bsr"])
		rigid.reap_items(variant, summary)
		self.assertFalse(variant.exists(MODEL))


# ================
# RigidOffPathTest
# ================
class RigidOffPathTest(unittest.TestCase):
	# ================
	# test_without_the_later_root_nothing_is_staged
	# ================
	def test_without_the_later_root_nothing_is_staged(self):
		with tempfile.TemporaryDirectory() as temp:
			native, out = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			text_root = pk2_fixture.variant_text(out)
			text_root.mkdir(parents=True)
			summary = rigid.add_rigid(native, out, env={})
			self.assertFalse(summary["enabled"])
			self.assertFalse((text_root / rigid.ITEM_SHARD).exists())
			self.assertFalse((text_root / rigid.CHARACTER_SHARD).exists())


if __name__ == "__main__":
	unittest.main()
