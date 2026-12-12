"""
===========================================================================

test_variant_eviction.py - variant source keys survive eviction of derived
archive walks and resource checks only while their source inputs agree.

===========================================================================
"""
import script_paths  # noqa: F401
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from variant import variant_keys, variant_stamp


# ================
# EvictionTests
# ================
class EvictionTests(unittest.TestCase):
	# ================
	# setUp
	# ================
	def setUp(self):
		temp = tempfile.TemporaryDirectory()
		self.addCleanup(temp.cleanup)
		self.root = Path(temp.name).resolve()
		self.cache = self.root / "shared"
		self.source = self.root / "client"
		self.source.mkdir()
		(self.source / "Media.pk2").write_bytes(b"native")
		self.name = "ab" * 32 + ".json"

	# ================
	# keys
	# ================
	def keys(self):
		with patch.dict(os.environ, SRO_SHARED_CACHE_ROOT=str(self.cache)):
			return variant_keys.StepKeys(self.root / "variant", [self.source], {}, self.root, None)

	# ================
	# record
	# ================
	def record(self, path):
		path.parent.mkdir(parents=True, exist_ok=True)
		path.write_bytes(b"memo")
		return {"roots": [str(self.source)], "files": {str(path): variant_stamp.file_key(path, True)}}

	# ================
	# test_eviction_preserves_key_but_changed_memo_or_archive_moves_it
	# ================
	def test_eviction_preserves_key_but_changed_memo_or_archive_moves_it(self):
		for family in ("resource-audit", "pk2-directories"):
			with self.subTest(family=family):
				path = self.cache / family / "ab" / self.name
				record = self.record(path)
				start = self.keys().sources_key(record)
				path.write_bytes(b"other")
				self.assertNotEqual(start, self.keys().sources_key(record))
				path.unlink()
				self.assertEqual(start, self.keys().sources_key(record))
				with (self.source / "Media.pk2").open("ab") as archive:
					archive.write(b"more")
				self.assertNotEqual(start, self.keys().sources_key(record))

	# ================
	# test_other_missing_inputs_still_invalidate
	# ================
	def test_other_missing_inputs_still_invalidate(self):
		for path in (
			self.root / "resource-audit" / "ab" / self.name,
			self.cache / "resource-audit" / "ff" / self.name,
			self.cache / "resource-audit" / "ab" / "source.json",
			self.cache / "other" / "ab" / self.name,
			self.cache / "native-mapinfo.mfo",
		):
			with self.subTest(path=path):
				record = self.record(path)
				start = self.keys().sources_key(record)
				path.unlink()
				self.assertNotEqual(start, self.keys().sources_key(record))

	# ================
	# test_no_source_root_means_no_exemption
	# ================
	def test_no_source_root_means_no_exemption(self):
		path = self.cache / "resource-audit" / "ab" / self.name
		record = self.record(path)
		record["roots"] = []
		start = self.keys().sources_key(record)
		path.unlink()
		self.assertNotEqual(start, self.keys().sources_key(record))
