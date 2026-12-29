"""
===========================================================================

later_skill_fixtures.py - a small client whose items bring skills along

Shared by the tests of the imports that stage later_skills_import's rows
before their items: a fake v1.696 Media archive with the given items and
skills, and a variant tree with one native kind, skill and item.

===========================================================================
"""
import later_fixtures
import os
import pk2_fixture
from unittest import mock

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import fortress_blessing_import as blessing
from content import later_items_import
from core import pin_file
from core import sro_pk2
from test_hunting2_import import skill_row
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import text_row

FIRST_LATER_ID = 32088
NATIVE_ID = 5000
SKILL_COLUMNS = 118
# The later client's longer texts hold bare line breaks and blank lines.
MORE_LINES = "\nsecond line\n\nafter a blank"
ENGLISH = 8
SECTIONS = utf16([["#section", "characterinfo"], ["#section", "skillaniset"]])


# ================
# named_skill_row
# ================
def named_skill_row(identity, code):
	row = skill_row(identity, code)
	row += ["xxx"] * (SKILL_COLUMNS - len(row))
	name, tooltip, study = blessing.SKILL_TEXT_COLUMNS
	row[name], row[tooltip], row[study] = "SN_" + code, blessing.NO_TEXT, blessing.NO_TEXT
	return row


# ================
# long_text_row
# ================
def long_text_row(symbol):
	row = text_row(symbol)
	row[ENGLISH] += MORE_LINES
	return row


# ================
# later_media
#
# The archive: the item rows, a skill per code, and a text of several
# lines for each but the symbols in unnamed. extra_tables are (name, rows)
# of further textdata tables.
# ================
def later_media(rows, skills, unnamed=(), captions=(), extra_tables=()):
	symbols = [row[items.NAME_KEY] for row in rows] + ["SN_" + code for code in skills]
	return archive_bytes({
		**later_fixtures.sharded("characterdata.txt", {"characterdata_6000.txt": []}),
		**later_fixtures.sharded("skilldata.txt", {
			"skilldata_6000.txt": [named_skill_row(FIRST_LATER_ID + at, code) for at, code in enumerate(skills)]}),
		**later_fixtures.sharded("itemdata.txt", {"itemdata_27000.txt": rows}),
		"textdata_object.txt": utf16([long_text_row(symbol) for symbol in symbols if symbol not in unnamed]),
		"textdata_equip&skill.txt": utf16([]),
		**later_fixtures.sharded("textuisystem.txt", {"textuisystem_4300.txt": [
			["1", str(4300 + at), symbol, "", "0", "0", "0", "0", "0", "English " + symbol]
			for at, symbol in enumerate(captions)]}),
		"skilleffect.txt": SECTIONS,
		**{name: utf16(table) for name, table in extra_tables},
	})


# ================
# variant_tree
#
# The directories of a build, its output holding the native tables.
# Returns the later client's root, the native root, the output and the
# output's text folder.
# ================
def variant_tree(base):
	later, native, output = base / "later", base / "native", base / "output"
	text_root = pk2_fixture.variant_text(output)
	text_root.mkdir(parents=True)
	later.mkdir()
	pk2_fixture.native_client(native, pk2_fixture.text_files({}))
	native_char = ["0"] * 104
	native_char[1], native_char[2], native_char[5] = "100", "MOB_CH_MANGNYANG", "SN_MOB_CH_MANGNYANG"
	native_item = ["0"] * items.ITEM_COLUMNS
	native_item[0], native_item[1], native_item[2] = "1", str(NATIVE_ID), "ITEM_NATIVE_THING"
	later_fixtures.write_sharded(text_root, "characterdata.txt", {"characterdata_5000.txt": [native_char]})
	later_fixtures.write_sharded(text_root, "skilldata.txt", {
		"skilldata_5000.txt": [skill_row(70, "SKILL_CH_SWORD_BASE_01")]})
	later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": [native_item]})
	(text_root / later_items_import.NAME_TABLE).write_bytes(
		utf16([["1", "SN_MOB_CH_MANGNYANG", "", "", "", "", "", "", "Mangyang"]]))
	(text_root / later_items_import.UI_TABLE).write_bytes(
		utf16([["1", "UIIT_NATIVE_A", "", "", "", "Native A", "Native A", "Native A", "Native A", "Native A"]]))
	(text_root / "skilleffect.txt").write_bytes(SECTIONS)
	return later, native, output, text_root


# ================
# run_import
#
# One import pass with its switch set to flag, reading media for the
# later client's archive. copy_assets stands in for the resource copy.
# ================
def run_import(add, switch, flag, media, roots, copy_assets=lambda *args, **kwargs: []):
	later, native, output = roots
	index = {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(media)}

	def open_archives(stack, root, source):
		return {"Media": (media, index)}, {"Media": "fixture"}

	with mock.patch.dict(os.environ, {switch: flag}), \
			mock.patch.object(avatars, "open_archives", open_archives), \
			mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
			mock.patch.object(shared, "copy_asset_closure", copy_assets):
		return add(native, output, later)


# ================
# tree_files
# ================
def tree_files(output):
	return {str(path.relative_to(output)): path.read_bytes() for path in output.rglob("*") if path.is_file()}
