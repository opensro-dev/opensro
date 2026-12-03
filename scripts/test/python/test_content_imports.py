"""
===========================================================================

test_content_imports.py - the marker rule on synthetic trees

No game data is read: a temporary extracted/ root holds the named
marker files, and the rule answers from them alone.

===========================================================================
"""
import tempfile
import unittest
from pathlib import Path
from unittest import mock
import os

import script_paths  # noqa: F401
from variant import content_imports


# ================
# with_markers
# ================
def with_markers(test, files, folders=()):
	with tempfile.TemporaryDirectory() as temp:
		root = Path(temp)
		for name in files:
			(root / name).write_text("{}", encoding="utf-8")
		for name in folders:
			(root / name).mkdir()
		test(root)


# ================
# ContentImportsTest
# ================
class ContentImportsTest(unittest.TestCase):
	# ================
	# test_a_native_extraction_lists_no_imports
	# ================
	def test_a_native_extraction_lists_no_imports(self):
		def check(root):
			self.assertEqual(content_imports.content_imports(root), [])
		with_markers(check, [".opensro-preparation.json"], [".opensro-arabia-originals", "Media_extracted"])

	# ================
	# test_each_import_marker_names_its_import_sorted
	# ================
	def test_each_import_marker_names_its_import_sorted(self):
		def check(root):
			self.assertEqual(content_imports.content_imports(root), ["battle-arena", "styria"])
		with_markers(check, [".opensro-styria.json", ".opensro-battle-arena.json",
			".opensro-preparation.json", "notes.json"], [".opensro-arabia-originals"])

	# ================
	# test_a_root_no_build_made_yet_lists_no_imports
	# ================
	def test_a_root_no_build_made_yet_lists_no_imports(self):
		with tempfile.TemporaryDirectory() as temp:
			self.assertEqual(content_imports.content_imports(Path(temp) / "extracted"), [])

	# ================
	# test_require_native_tree_passes_on_a_native_tree
	# ================
	def test_require_native_tree_passes_on_a_native_tree(self):
		def check(root):
			content_imports.require_native_tree(self, root)
		with_markers(check, [".opensro-preparation.json"])

	# ================
	# test_require_native_tree_skips_naming_the_imports
	# ================
	def test_require_native_tree_skips_naming_the_imports(self):
		def check(root):
			with self.assertRaises(unittest.SkipTest) as caught:
				content_imports.require_native_tree(self, root)
			self.assertIn("battle-arena, styria", str(caught.exception))
			self.assertIn("SRO_REQUIRE_GAME_DATA=1", str(caught.exception))
		with_markers(check, [".opensro-styria.json", ".opensro-battle-arena.json"])

	# ================
	# test_require_native_tree_fails_when_required
	# ================
	def test_require_native_tree_fails_when_required(self):
		def check(root):
			with mock.patch.dict(os.environ, {content_imports.REQUIRE_ENV: "1"}):
				with self.assertRaises(AssertionError) as caught:
					content_imports.require_native_tree(self, root)
			self.assertIn("styria", str(caught.exception))
			self.assertIn("requires matching data", str(caught.exception))
		with_markers(check, [".opensro-styria.json"])


if __name__ == "__main__":
	unittest.main()
