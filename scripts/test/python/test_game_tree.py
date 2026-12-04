"""
===========================================================================

test_game_tree.py - a game path reads from the first layer that holds it

The Python twin of gameTree.test.mjs: a synthetic Media.pk2
(test_client_preparation.sample_archive) read in place, overlays that
stand in for its files (the first wins), ASCII-only case folding, and a
listing that merges the layers in their stored case.

	py -3 -B -m unittest discover -s scripts/test/python

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from core import game_tree
from core import sro_paths
from test_client_preparation import sample_archive


# ================
# GameTreeTests
# ================
class GameTreeTests(unittest.TestCase):

	def tree(self, overlays=None):
		"""A tree over a scratch Media.pk2 and one folder per overlay ({name: {relative: text}})."""
		root = Path(self.enterContext(tempfile.TemporaryDirectory()))
		(root / "Media.pk2").write_bytes(sample_archive())
		folders = []
		for name, files in (overlays or {}).items():
			folders.append(root / name)
			for relative, text in files.items():
				target = root / name / relative
				target.parent.mkdir(parents=True, exist_ok=True)
				target.write_text(text, encoding="utf-8")
		tree = game_tree.GameTree(root, folders)
		self.addCleanup(tree.close)
		return tree

	def test_a_game_path_reads_the_archive_whatever_its_ascii_case(self):
		tree = self.tree()
		self.assertEqual(tree.read("media/readme.txt"), b"hello")
		self.assertEqual(tree.read("MEDIA\\Nested\\DEEP.BIN"), b"deep bytes")
		self.assertEqual(tree.read("Media/텍스쳐/검.DDJ"), b"\x01\x02\x03")
		self.assertFalse(tree.exists("Media/nested/missing.bin"))

	def test_an_overlay_stands_in_and_the_first_wins(self):
		tree = self.tree({"first": {"Media/Readme.txt": "first"},
			"second": {"media/README.TXT": "second", "Media/new.txt": "new"}})
		self.assertEqual(tree.read("Media/Readme.TXT"), b"first")
		self.assertEqual(tree.read("Media/NEW.txt"), b"new")
		self.assertEqual(tree.digest("Media/nested/deep.bin"), hashlib.sha256(b"deep bytes").hexdigest())

	def test_a_listing_merges_the_layers_in_their_stored_case(self):
		tree = self.tree({"variant": {"Media/nested/Added.bin": "added", "Media/nested/DEEP.bin": "changed"}})
		self.assertEqual(tree.files("media/nested"), ["Media/nested/Added.bin", "Media/nested/DEEP.bin"])
		self.assertEqual(tree.files("Media"), [
			"Media/nested/Added.bin", "Media/nested/DEEP.bin", "Media/Readme.TXT", "Media/텍스쳐/검.ddj"])

	def test_an_extracted_tree_overlays_its_archives_as_archive_extracted(self):
		root = Path(self.enterContext(tempfile.TemporaryDirectory()))
		(root / "Media.pk2").write_bytes(sample_archive())
		laid = root / "extracted" / "Media_extracted" / "Readme.TXT"
		laid.parent.mkdir(parents=True)
		laid.write_bytes(b"extracted")
		tree = game_tree.GameTree(root, [game_tree.Overlay(root / "extracted", game_tree.extracted_layout)])
		self.addCleanup(tree.close)
		self.assertEqual(tree.read("media/readme.txt"), b"extracted")
		self.assertEqual(tree.read("Media/nested/deep.bin"), b"deep bytes")

	def test_a_variant_root_reads_the_archives_of_its_native_client(self):
		staging = Path(self.enterContext(tempfile.TemporaryDirectory()))
		client = staging / "client"
		client.mkdir()
		(client / "Media.pk2").write_bytes(sample_archive())
		variant = staging / "variant"
		stamp = variant / ".state" / "variant-stamp.json"
		stamp.parent.mkdir(parents=True)
		stamp.write_text(json.dumps({"inputs": {"arguments": {"native": "@staging/client/extracted"}}}), encoding="utf-8")
		self.assertEqual(sro_paths.game_archive_root(variant), client.resolve())
		self.assertEqual(sro_paths.game_archive_root(client), client)

	def test_a_variant_root_stamped_with_the_client_itself_reads_its_archives(self):
		# Stamps since #5204 lane G record the native client, not its
		# extracted tree: the recorded folder holds the archives itself.
		staging = Path(self.enterContext(tempfile.TemporaryDirectory()))
		client = staging / "client"
		client.mkdir()
		(client / "Media.pk2").write_bytes(sample_archive())
		variant = staging / "variant"
		stamp = variant / ".state" / "variant-stamp.json"
		stamp.parent.mkdir(parents=True)
		stamp.write_text(json.dumps({"inputs": {"arguments": {"native": "@staging/client"}}}), encoding="utf-8")
		self.assertEqual(sro_paths.game_archive_root(variant), client.resolve())

	def test_a_missing_file_names_the_game_path(self):
		with self.assertRaisesRegex(FileNotFoundError, "Media/gone.txt"):
			self.tree().read("Media/gone.txt")

	def test_a_path_outside_the_resource_archives_is_refused(self):
		with self.assertRaisesRegex(ValueError, "Not a game path"):
			game_tree.split_game_path("Music/title.ogg")
		with self.assertRaisesRegex(ValueError, "Not a game path"):
			game_tree.split_game_path("Media")
		# A marker's path never climbs out of its archive or its overlay.
		for climbing in ("Map/../../native/keep.txt", "Data/./res/a.bsr", "Media/icon//a.ddj"):
			with self.assertRaisesRegex(ValueError, "leaves its folder"):
				game_tree.split_game_path(climbing)
		self.assertEqual(game_tree.split_game_path("data/", folder=True), ("Data", ""))


# ================
# VariantTreeTests
# ================
class VariantTreeTests(unittest.TestCase):

	def variant(self, own=None):
		"""A variant over a scratch Media.pk2 holding own ({relative under root: bytes})."""
		root = Path(self.enterContext(tempfile.TemporaryDirectory()))
		(root / "Media.pk2").write_bytes(sample_archive())
		for relative, data in (own or {}).items():
			target = root / "variant" / relative
			target.parent.mkdir(parents=True, exist_ok=True)
			target.write_bytes(data)
		tree = game_tree.VariantTree(root / "variant", root)
		self.addCleanup(tree.close)
		return tree

	def test_a_file_the_variant_never_wrote_reads_the_archive(self):
		tree = self.variant()
		self.assertEqual(tree.read("Media/readme.txt"), b"hello")
		self.assertIsNone(tree.laid_file("Media/readme.txt"))

	def test_a_write_lands_under_the_case_the_archive_stores(self):
		tree = self.variant()
		target = tree.write("MEDIA/readme.txt", b"changed")
		# Compared as text: the folder's own comparison may ignore case.
		self.assertEqual(target.relative_to(tree.root).as_posix(), "Media_extracted/Readme.TXT")
		self.assertEqual(tree.read("Media/README.txt"), b"changed")
		self.assertEqual(tree.native.read("Media/readme.txt"), b"hello")

	def test_a_write_replaces_the_variants_own_file_where_it_lies(self):
		tree = self.variant({"Media_extracted/Added.TXT": b"first"})
		target = tree.write("Media/added.txt", b"second")
		self.assertEqual(target.relative_to(tree.root).as_posix(), "Media_extracted/Added.TXT")
		self.assertEqual(tree.files("Media"), [
			"Media/Added.TXT", "Media/nested/deep.bin", "Media/Readme.TXT", "Media/텍스쳐/검.ddj"])

	def test_removing_the_variants_file_reads_the_archive_again(self):
		tree = self.variant()
		tree.write("Media/readme.txt", b"changed")
		tree.remove("Media/readme.txt")
		self.assertEqual(tree.read("Media/readme.txt"), b"hello")
		tree.write("Media/new.txt", b"new")
		tree.remove("Media/new.txt")
		self.assertFalse(tree.exists("Media/new.txt"))

	def test_a_file_only_the_archive_holds_cannot_be_removed(self):
		with self.assertRaisesRegex(ValueError, "shipped by the native archive"):
			self.variant().remove("Media/readme.txt")

	# ================
	# test_dropping_puts_native_bytes_back_and_the_rest_leaves
	#
	# A reap takes a step's change back: a path the native archive holds
	# (a replaced sector) reads its native bytes again; a file only the
	# step added leaves; a path nobody laid is quiet.
	# ================
	def test_dropping_puts_native_bytes_back_and_the_rest_leaves(self):
		tree = self.variant()
		tree.write("Media/readme.txt", b"changed")
		tree.write("Media/added.txt", b"added")
		for game_path in ("Media/readme.txt", "Media/added.txt", "Media/never.txt"):
			tree.drop(game_path)
		self.assertEqual(tree.read("Media/readme.txt"), b"hello")
		self.assertFalse(tree.exists("Media/added.txt"))
		self.assertFalse(tree.exists("Media/never.txt"))


if __name__ == "__main__":
	unittest.main()
