"""
===========================================================================

test_import_v1696_resinfo.py - staging and text selection for CIF imports

The fake archive supplies only synthetic data, independent of retail files.

===========================================================================
"""
import script_paths  # noqa: F401
import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from vsro import import_v1696_resinfo as importer
from vsro.import_v1696_worldmap_guide import english_text


class ResinfoTest(unittest.TestCase):
	"""The staged bytes and English key set retain the archive contract."""

	# ================
	# test_layout_names - the changed layout list has no duplicates.
	# ================
	def test_layout_names(self):
		self.assertEqual(len(importer.RESINFO_LAYOUTS), 78)
		self.assertEqual(len(set(importer.RESINFO_LAYOUTS)), 78)

	# ================
	# test_text_selection - authored and required keys use active English rows.
	# ================
	def test_text_selection(self):
		rows = [["1", "1", "LAYOUT"] + [""] * 6 + ["Layout"], ["0", "2", "OFF"] + [""] * 6 + ["Off"]]
		table = english_text(rows)
		table.update({key: key for key in importer.EXTRA_TEXT_KEYS})
		table["REF"] = "Reference"
		selected, missing = importer.select_text(
			[{"controls": [{"textKey": "LAYOUT"}, {"textKey": "OFF"}]}], ["REF"], table,
		)
		self.assertEqual((selected["LAYOUT"], selected["REF"], missing), ("Layout", "Reference", 1))
		self.assertNotIn("OFF", selected)
		del table[importer.EXTRA_TEXT_KEYS[0]]
		with self.assertRaises(SystemExit):
			importer.select_text([], [], table)

	# ================
	# test_stage_writes_raw_bytes - staging does not decode archive bytes.
	# ================
	def test_stage_writes_raw_bytes(self):
		# ================
		# Archive - provide synthetic bytes without opening a retail archive.
		# ================
		class Archive:
			# ================
			# read - return synthetic archive bytes for the requested path.
			# ================
			def read(self, path):
				return path.encode("ascii") + b"\xff"
		with tempfile.TemporaryDirectory() as folder:
			importer.stage(Archive(), folder)
			self.assertEqual((Path(folder) / "define.txt").read_bytes(), b"config/define.txt\xff")
			name = importer.RESINFO_LAYOUTS[0]
			self.assertEqual(
				(Path(folder) / "resinfo" / f"{name}.txt").read_bytes(),
				f"resinfo/{name}.txt".encode() + b"\xff",
			)

	# ================
	# test_publish - normalize references, publish present art and report absent art.
	# ================
	def test_publish(self):
		# ================
		# Archive - provide synthetic art and active English rows.
		# ================
		class Archive:
			# ================
			# has - only the present path is in this archive.
			# ================
			def has(self, path):
				return path == "interface/worldmap/present.ddj"

			# ================
			# read - stand in for archive bytes when the publisher reads art.
			# ================
			def read(self, path):
				return path.encode("ascii")

			# ================
			# sharded - supply required keys as active English text rows.
			# ================
			def sharded(self, name):
				return [["1", "1", key] + [""] * 6 + [key] for key in importer.EXTRA_TEXT_KEYS]

		archive = Archive()
		refs = {"art": ["Interface\\WorldMap\\Present.DDJ", "INTERFACE\\Missing.DDJ"], "textKeys": []}
		cache = {"previous": "hash"}
		with (
			patch.object(importer, "publish_art", return_value=(["/image.png"], {"/image.png": "hash"}, 1)) as art,
			patch.object(importer, "read_layouts", return_value=[]),
			patch.object(importer, "write_json") as write,
			contextlib.redirect_stdout(io.StringIO()),
		):
			result = importer.publish(archive, refs, cache)
		self.assertEqual(art.call_args.args[1:], (["interface/worldmap/present.ddj"], cache))
		self.assertEqual(result, {
			"published": ["/image.png"], "missing": ["interface/missing.ddj"], "sources": {"/image.png": "hash"},
		})
		self.assertEqual(set(write.call_args.args[1]), set(importer.EXTRA_TEXT_KEYS))
