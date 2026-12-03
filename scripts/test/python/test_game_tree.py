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

	def test_a_missing_file_names_the_game_path(self):
		with self.assertRaisesRegex(FileNotFoundError, "Media/gone.txt"):
			self.tree().read("Media/gone.txt")

	def test_a_path_outside_the_resource_archives_is_refused(self):
		with self.assertRaisesRegex(ValueError, "Not a game path"):
			game_tree.split_game_path("Music/title.ogg")
		with self.assertRaisesRegex(ValueError, "Not a game path"):
			game_tree.split_game_path("Media")
		self.assertEqual(game_tree.split_game_path("data/", folder=True), ("Data", ""))


if __name__ == "__main__":
	unittest.main()
