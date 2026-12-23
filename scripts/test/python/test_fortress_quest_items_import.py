"""
===========================================================================
test_fortress_quest_items_import.py - the siege quests' scrolls (#4979)

On, the five scrolls and the five skills they use stage in the import's
own shards with their texts; a rebuild changes nothing. A client without
one of them refuses by name. Off, the tree is byte for byte what it was.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_skill_fixtures as fixtures
import tempfile
import unittest
from pathlib import Path

from cap110 import cap110_items as items
from content import fortress_quest_items_import as quests
from content import later_items_import
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables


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
		rows = [later_row(code, 27000 + at, kind, code.lower() + ".ddj") for at, (code, kind) in enumerate(scrolls)]
		self.media = fixtures.later_media(rows, skills)
		return fixtures.variant_tree(base)

	# ================
	# run_import
	# ================
	def run_import(self, later, native, output, flag="on"):
		return fixtures.run_import(quests.add_fortress_quest_items, quests.FLAG, flag, self.media, (later, native, output))

	# ================
	# codes
	# ================
	def codes(self, path, column):
		return sorted(row[column] for row in tables.table_rows(path.read_bytes()) if len(row) > column)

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
			before = fixtures.tree_files(output)
			self.run_import(later, native, output)
			staged = fixtures.tree_files(output)
			self.assertNotEqual(staged, before)
			self.run_import(later, native, output)
			self.assertEqual(fixtures.tree_files(output), staged)
			self.run_import(None, native, output, "")
			self.assertEqual(fixtures.tree_files(output), before)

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
