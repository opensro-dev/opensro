"""
===========================================================================

test_import_vsro_item_glow.py - the item glow importer's archive pin

No game data: the entry point must refuse a client that is not the pinned
VSRO one before any table is read.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
from core import pin_file
from core import sro_pk2
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vsro import import_vsro_item_glow as importer


class MainPinTests(unittest.TestCase):
	def setUp(self):
		pin_file.forget_verified_archives()
		self.root = tempfile.TemporaryDirectory()
		self.addCleanup(self.root.cleanup)
		self.vsro = Path(self.root.name)

	def run_main(self):
		argv = ["import_vsro_item_glow.py", "--vsro-root", str(self.vsro)]
		with patch.object(sys, "argv", argv):
			importer.main()

	def test_main_refuses_a_client_that_is_not_the_pinned_one(self):
		(self.vsro / "Media.pk2").write_bytes(b"some other client")
		with self.assertRaisesRegex(SystemExit, "does not match its pin"):
			self.run_main()

	def test_main_refuses_a_missing_archive(self):
		with self.assertRaisesRegex(SystemExit, "not found"):
			self.run_main()


class StepTests(unittest.TestCase):
	"""#5077: the variant build's step lands the tables in the variant's own tree."""

	TABLES = {
		"itemtypenumber.txt": b"1\t9\r\n",
		"itemoption.txt": b"ITEM_A\t1\r\n",
		"itemoptionefp.txt": b"ITEM_A\teffect.efp\r\n",
	}

	def setUp(self):
		self.root = tempfile.TemporaryDirectory()
		self.addCleanup(self.root.cleanup)
		base = Path(self.root.name)
		self.vsro = base / "vsro"
		self.vsro.mkdir()
		self.out = base / "variant" / "extracted"

	def write_media(self, tables):
		from test_client_preparation import ArchiveBuilder
		builder = ArchiveBuilder()
		root = builder.folder([])
		resinfo = builder.folder([])
		entries = [(sro_pk2.ENTRY_FILE, name.encode(), *builder.add_payload(raw)) for name, raw in tables.items()]
		builder.blocks[root] = [(sro_pk2.ENTRY_FOLDER, b"resinfo", resinfo, 0)]
		builder.blocks[resinfo] = entries
		(self.vsro / "Media.pk2").write_bytes(builder.build())

	def test_the_step_writes_the_tables_into_the_variant_tree(self):
		self.write_media(self.TABLES)
		files = importer.add_item_glow(self.vsro, self.out)
		glow = self.out / importer.OUTPUT_FOLDER
		for name, raw in self.TABLES.items():
			self.assertEqual((glow / "resinfo" / name).read_bytes(), raw)
		expected = {f"resinfo/{name}": hashlib.sha256(raw).hexdigest() for name, raw in self.TABLES.items()}
		self.assertEqual(files, expected)
		manifest = json.loads((glow / importer.MANIFEST_NAME).read_text())
		self.assertEqual(manifest["format"], importer.MANIFEST_FORMAT)
		self.assertEqual(manifest["files"], expected)

	def test_the_step_refuses_an_archive_missing_a_table(self):
		self.write_media({"itemtypenumber.txt": b"1\t9\r\n"})
		with self.assertRaisesRegex(SystemExit, "lacks"):
			importer.add_item_glow(self.vsro, self.out)


if __name__ == "__main__":
	unittest.main()
