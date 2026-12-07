"""
===========================================================================

test_variant_blob_race.py - two writers of one blob both succeed

effect_between stores a step's files on several threads, and two files
with the same bytes race for the same blob. Windows refuses the second
rename onto a blob the first just placed; the blob already holds those
bytes (it is named by its sha), so the loser succeeds too. A refused
rename with no blob in place still fails.

A file that shares its inode joins the store with one link call, at the
blob's own name: a name already there is the blob, a missing folder is
made once, and a volume that refuses links gets a copy.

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


# ================
# BlobLinkTest
#
# The linked path of store_blob_file: the base step records about 72,000
# hard-linked native files, each of which paid a test, a mkdir, a staged
# link and a rename before (#5087).
# ================
class BlobLinkTest(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name) / "variant"
		self.variant.mkdir()
		self.native = Path(self.temp.name) / "native.bin"
		self.native.write_bytes(b"native bytes")
		self.linked = self.variant / "linked.bin"
		os.link(self.native, self.linked)
		variant_blobs._digests.update({"root": None, "map": {}, "dirty": False})

	def tearDown(self):
		self.temp.cleanup()

	# ================
	# stored
	# ================
	def stored(self):
		"""Store the linked file; returns its blob's path and the link calls made."""
		real_link = os.link
		with mock.patch.object(variant_blobs.os, "link", side_effect=real_link) as link:
			sha = variant_blobs.store_blob_file(self.variant, self.linked)
		return variant_blobs.blob_path(self.variant, sha), link.call_count

	def test_a_linked_file_joins_the_store_as_a_link_at_its_blobs_name(self):
		blob, _ = self.stored()
		self.assertTrue(os.path.samefile(blob, self.native))
		self.assertEqual([path.name for path in blob.parent.iterdir()], [blob.name])

	def test_the_first_blob_of_a_folder_makes_it_and_a_twin_becomes_the_same_file(self):
		_, first = self.stored()
		other = self.variant / "other.bin"
		other.write_bytes(b"native bytes")
		self.linked = other
		blob, again = self.stored()
		# The folder was missing once; the twin found the blob there and
		# took one more link, to become that file.
		self.assertEqual((first, again), (2, 2))
		self.assertTrue(os.path.samefile(blob, self.native))
		self.assertTrue(os.path.samefile(other, self.native))
		self.assertEqual(sorted(path.name for path in self.variant.iterdir() if path.is_file()), ["linked.bin", "other.bin"])

	def test_a_file_only_the_tree_holds_is_linked_not_copied(self):
		owned = self.variant / "owned.bin"
		owned.write_bytes(b"an importer wrote this")
		sha, relinked = variant_blobs.store_tree_file(self.variant, owned)
		self.assertFalse(relinked)
		self.assertTrue(os.path.samefile(variant_blobs.blob_path(self.variant, sha), owned))

	def test_a_volume_that_refuses_links_gets_a_copy(self):
		with mock.patch.object(variant_blobs.os, "link", side_effect=OSError(1, "Incorrect function")):
			sha = variant_blobs.store_blob_file(self.variant, self.linked)
		blob = variant_blobs.blob_path(self.variant, sha)
		self.assertEqual(blob.read_bytes(), b"native bytes")
		self.assertFalse(os.path.samefile(blob, self.native))
		self.assertEqual([path.name for path in blob.parent.iterdir()], [blob.name])

	def test_a_laid_link_never_takes_a_name_already_there_for_its_bytes(self):
		blob, _ = self.stored()
		target = self.variant / "laid.bin"
		target.write_bytes(b"other bytes")
		self.assertFalse(variant_blobs.link_tree_file(blob, target))
		variant_blobs.lay_blob(self.variant, blob.name, target)
		self.assertEqual(target.read_bytes(), b"native bytes")


if __name__ == "__main__":
	unittest.main()
