"""
===========================================================================

test_variant_rollback_folders.py - rollback moves a folder aside whole only when every file in it is undone

variant_reuse.stash_folders picks the content folders a rollback may
rename into the reuse folder in one move: each holds nothing but files
the undone steps added. A folder that also holds a file no undone step
added (an asset build's output, a file nobody recorded) is left for the
file-by-file stash, so that file stays where it is.

===========================================================================
"""
import script_paths  # noqa: F401
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from variant import variant_reuse


class StashFoldersTest(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name) / "variant"
		for relative in ("a/one", "a/two", "b/undone", "b/foreign", "c/d/deep", "top"):
			path = self.variant / "extracted" / relative
			path.parent.mkdir(parents=True, exist_ok=True)
			path.write_bytes(relative.encode())

	def tearDown(self):
		self.temp.cleanup()

	def test_only_folders_holding_nothing_else_move_whole(self):
		removed = {f"extracted/{relative}" for relative in ("a/one", "a/two", "b/undone", "c/d/deep", "top")}
		with mock.patch.object(variant_reuse, "STASH_FOLDER_MIN_FILES", 0):
			folders = variant_reuse.stash_folders(self.variant, removed, "extracted")
		self.assertEqual(folders, ["extracted/a", "extracted/c"])
		self.assertEqual(removed, {"extracted/b/undone", "extracted/top"})

	def test_a_small_set_moves_file_by_file(self):
		removed = {"extracted/a/one", "extracted/a/two"}
		self.assertEqual(variant_reuse.stash_folders(self.variant, removed, "extracted"), [])
		self.assertEqual(removed, {"extracted/a/one", "extracted/a/two"})


if __name__ == "__main__":
	unittest.main()
