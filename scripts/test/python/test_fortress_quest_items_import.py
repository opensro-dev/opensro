"""
===========================================================================
test_fortress_quest_items_import.py - the siege quests' scrolls (#4979)

On, the five scrolls and the five skills they use stage in the import's
own shards with their texts; a rebuild changes nothing. A client without
one of them refuses by name. Off, the tree is byte for byte what it was.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_fixtures
import os
import pk2_fixture
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import fortress_quest_items_import as quests
from content import later_items_import
from core import pin_file
from core import sro_pk2
from test_hunting2_import import skill_row
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import later_row, text_row
from vsro import import_vsro_alexandria as tables

FIRST_LATER_ID = 32088
NATIVE_ID = 5000


# ================
# scroll_skill_row
# ================
def scroll_skill_row(at, code):
	row = skill_row(FIRST_LATER_ID + at, code)
	row += ["xxx"] * (118 - len(row))
	name, tooltip, study = quests.blessing.SKILL_TEXT_COLUMNS
	row[name], row[tooltip], row[study] = "SN_" + code, quests.blessing.NO_TEXT, quests.blessing.NO_TEXT
	return row


# ================
# FortressQuestItemsImportTest
# ================
class FortressQuestItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 client with the scrolls and skills given (all of them
	# by default) and a variant tree with one native skill and item.
	# ================
	def fixture(self, base, scrolls=quests.ITEMS, skills=quests.SKILLS):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		later.mkdir()
		pk2_fixture.native_client(native, pk2_fixture.text_files({}))
		rows = [later_row(code, 27000 + at, kind, code.lower() + ".ddj") for at, (code, kind) in enumerate(scrolls)]
		texts = [text_row(row[items.NAME_KEY]) for row in rows] + [text_row("SN_" + code) for code in skills]
		sections = utf16([["#section", "characterinfo"], ["#section", "skillaniset"]])
		self.media = archive_bytes({
			**later_fixtures.sharded("characterdata.txt", {"characterdata_6000.txt": []}),
			**later_fixtures.sharded("skilldata.txt", {
				"skilldata_6000.txt": [scroll_skill_row(at, code) for at, code in enumerate(skills)]}),
			**later_fixtures.sharded("itemdata.txt", {"itemdata_27000.txt": rows}),
			"textdata_object.txt": utf16(texts),
			"textdata_equip&skill.txt": utf16([]),
			"skilleffect.txt": sections,
		})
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
		(text_root / "skilleffect.txt").write_bytes(sections)
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, later, native, output, flag="on"):
		data = self.media
		index = {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}

		def open_archives(stack, root, source):
			return {"Media": (data, index)}, {"Media": "fixture"}

		with mock.patch.dict(os.environ, {quests.FLAG: flag}), \
				mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
				mock.patch.object(shared, "copy_asset_closure", lambda *args, **kwargs: []):
			return quests.add_fortress_quest_items(native, output, later)

	# ================
	# codes
	# ================
	def codes(self, path, column):
		return sorted(row[column] for row in tables.table_rows(path.read_bytes()) if len(row) > column)

	# ================
	# files
	# ================
	def files(self, output):
		return {str(path.relative_to(output)): path.read_bytes() for path in output.rglob("*") if path.is_file()}

	# ================
	# test_on_stages_the_scrolls_their_skills_and_the_texts
	# ================
	def test_on_stages_the_scrolls_their_skills_and_the_texts(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			self.run_import(later, native, output)
			self.assertEqual(self.codes(text_root / quests.ITEM_SHARD, items.CODENAME),
				sorted(code for code, _ in quests.ITEMS))
			self.assertEqual(self.codes(text_root / quests.SKILL_SHARD, 3), sorted(quests.SKILLS))
			names = self.codes(text_root / later_items_import.NAME_TABLE, 1)
			for code in quests.SKILLS:
				self.assertIn("SN_" + code, names)

	# ================
	# test_a_rebuild_changes_nothing_and_off_restores_the_tree
	# ================
	def test_a_rebuild_changes_nothing_and_off_restores_the_tree(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root))
			before = self.files(output)
			self.run_import(later, native, output)
			staged = self.files(output)
			self.assertNotEqual(staged, before)
			self.run_import(later, native, output)
			self.assertEqual(self.files(output), staged)
			self.run_import(None, native, output, "")
			self.assertEqual(self.files(output), before)

	# ================
	# test_a_missing_scroll_or_skill_refuses_by_name
	# ================
	def test_a_missing_scroll_or_skill_refuses_by_name(self):
		for missing, short in (
			(quests.ITEMS[-1][0], {"scrolls": quests.ITEMS[:-1]}),
			(quests.SKILLS[-1], {"skills": quests.SKILLS[:-1]}),
		):
			with self.subTest(missing), tempfile.TemporaryDirectory() as root:
				later, native, output, _ = self.fixture(Path(root), **short)
				with self.assertRaisesRegex((ValueError, SystemExit), missing):
					self.run_import(later, native, output)


if __name__ == "__main__":
	unittest.main()
