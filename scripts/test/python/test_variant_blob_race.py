"""
===========================================================================

test_variant_blob_race.py - two writers of one blob both succeed

effect_between stores a step's files on several threads, and two files
with the same bytes race for the same blob. Windows refuses the second
rename onto a blob the first just placed; the blob already holds those
bytes (it is named by its sha), so the loser succeeds too. A refused
rename with no blob in place still fails.

===========================================================================
"""
import script_paths  # noqa: F401
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from variant import variant_blobs


class BlobRaceTest(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.root = Path(self.temp.name)
		self.source = self.root / "source.bin"
		self.source.write_bytes(b"same bytes")
		self.target = self.root / "blobs" / "sha"
		self.target.parent.mkdir()

	def tearDown(self):
		self.temp.cleanup()

	def test_a_rename_refused_after_another_writer_placed_the_blob_succeeds(self):
		real_replace = os.replace

		def first_writer_wins(staged, target):
			real_replace(self.source.with_name("winner"), target)
			raise PermissionError(5, "Access is denied")

		self.source.with_name("winner").write_bytes(b"same bytes")
		with mock.patch.object(variant_blobs.os, "replace", first_writer_wins):
			variant_blobs.copy_blob(self.source, self.target)
		self.assertEqual(self.target.read_bytes(), b"same bytes")
		self.assertEqual(sorted(path.name for path in self.target.parent.iterdir()), ["sha"])

	def test_a_refused_rename_with_no_blob_in_place_fails(self):
		def refuse(staged, target):
			raise PermissionError(5, "Access is denied")

		with mock.patch.object(variant_blobs.os, "replace", refuse):
			with self.assertRaises(PermissionError):
				variant_blobs.copy_blob(self.source, self.target)
		self.assertEqual(list(self.target.parent.iterdir()), [])


if __name__ == "__main__":
	unittest.main()
