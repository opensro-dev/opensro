"""
===========================================================================

test_sro_overlay.py - an action sees the committed tree and writes only its own

sro_overlay.Overlay is the write boundary of an sro-build action: every read
under the action's root resolves overlay -> committed blob, every write lands
in the overlay, and the committed blobs are never opened for writing.

===========================================================================
"""
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sro_overlay  # noqa: E402


class OverlayView(unittest.TestCase):
	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		base = Path(self.temp.name)
		self.blobs = base / "blobs"
		self.blobs.mkdir()
		self.root = base / "view" / "extracted"
		self.root.mkdir(parents=True)
		self.overlay = base / "overlay"
		committed = {}
		for relative, data in {"Media/a.txt": b"alpha", "Media/sub/b.txt": b"beta", "Map/c.bin": b"\x00\x01"}.items():
			blob = self.blobs / hashlib.sha256(data).hexdigest()
			blob.write_bytes(data)
			os.chmod(blob, 0o444)
			committed[relative.casefold()] = (relative, str(blob))
		self.view = sro_overlay.Overlay(str(self.root), committed, str(self.overlay))
		self.view.install()

	def tearDown(self):
		self.view.uninstall()
		for blob in self.blobs.iterdir():
			os.chmod(blob, 0o666)
		self.temp.cleanup()

	def blob_bytes(self):
		return sorted(path.read_bytes() for path in self.blobs.iterdir())

	def test_reads_fall_through_to_the_committed_blobs(self):
		self.assertEqual((self.root / "Media" / "a.txt").read_bytes(), b"alpha")
		self.assertEqual((self.root / "media" / "SUB" / "b.txt").read_text(), "beta")
		self.assertTrue((self.root / "Media").is_dir())
		self.assertTrue(os.path.isfile(self.root / "Map" / "c.bin"))
		self.assertFalse((self.root / "Media" / "missing.txt").exists())
		with self.assertRaises(FileNotFoundError):
			(self.root / "missing.txt").read_bytes()

	def test_a_write_lands_in_the_overlay_only(self):
		(self.root / "Media" / "a.txt").write_bytes(b"changed")
		(self.root / "New" / "d.txt").parent.mkdir(parents=True, exist_ok=True)
		(self.root / "New" / "d.txt").write_text("delta")
		self.assertEqual((self.root / "Media" / "a.txt").read_bytes(), b"changed")
		self.assertEqual(self.blob_bytes(), sorted([b"alpha", b"beta", b"\x00\x01"]))
		self.assertEqual(sro_overlay._real["listdir"](self.root), [], "nothing is written into the real root")
		effect = {relative: Path(path).read_bytes() for relative, path in self.view.effect()}
		self.assertEqual(effect, {"Media/a.txt": b"changed", "New/d.txt": b"delta"})

	def test_an_append_starts_from_the_committed_bytes(self):
		with open(self.root / "Media" / "a.txt", "ab") as handle:
			handle.write(b"+more")
		self.assertEqual((self.root / "Media" / "a.txt").read_bytes(), b"alpha+more")
		self.assertEqual(self.blob_bytes(), sorted([b"alpha", b"beta", b"\x00\x01"]))

	def test_write_then_replace_is_one_overlay_file(self):
		partial = self.root / "Media" / "a.txt.partial"
		partial.write_bytes(b"atomic")
		os.replace(partial, self.root / "Media" / "a.txt")
		self.assertFalse(partial.exists())
		self.assertEqual([row[0] for row in self.view.effect()], ["Media/a.txt"])
		self.assertEqual((self.root / "Media" / "a.txt").read_bytes(), b"atomic")

	def test_a_removed_file_is_a_tombstone(self):
		(self.root / "Media" / "sub" / "b.txt").unlink()
		self.assertFalse((self.root / "Media" / "sub" / "b.txt").exists())
		self.assertFalse((self.root / "Media" / "sub").exists(), "a folder goes with its last file")
		self.assertEqual(self.view.effect(), [["Media/sub/b.txt", None]])
		self.assertEqual(self.blob_bytes(), sorted([b"alpha", b"beta", b"\x00\x01"]))

	def test_listings_merge_committed_and_overlay(self):
		(self.root / "Media" / "e.txt").write_bytes(b"e")
		self.assertEqual(sorted(os.listdir(self.root / "Media")), ["a.txt", "e.txt", "sub"])
		walked = sorted(
			os.path.relpath(os.path.join(folder, name), self.root).replace(os.sep, "/")
			for folder, _, names in os.walk(self.root) for name in names
		)
		self.assertEqual(walked, ["Map/c.bin", "Media/a.txt", "Media/e.txt", "Media/sub/b.txt"])

	def test_shutil_copy_into_the_root_is_an_overlay_write(self):
		outside = Path(self.temp.name) / "source.bin"
		outside.write_bytes(b"copied")
		shutil.copyfile(outside, self.root / "Map" / "copy.bin")
		self.assertEqual((self.root / "Map" / "copy.bin").read_bytes(), b"copied")
		self.assertIn(str(outside), self.view.reads)

	def test_an_isolated_action_cannot_start_a_child(self):
		with self.assertRaises(RuntimeError):
			subprocess.run([sys.executable, "-c", "0"])


if __name__ == "__main__":
	unittest.main()
