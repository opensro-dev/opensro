"""
===========================================================================

test_variant_blob_prune.py - the variant blob store keeps what its journal names

Until 2026-12-02 nothing left .state/variant-blobs: every superseded file
of every build stayed (4.92 GB in one release variant, #5087). After a
build's journal is written, a blob it does not name is unreachable and
goes; a blob it names stays, as does a fresh staged name a writer may
still be renaming.

===========================================================================
"""
import script_paths  # noqa: F401
import os
import tempfile
import time
import unittest
from pathlib import Path

from variant import variant_blobs

DAY_SECONDS = 24 * 60 * 60


class BlobPruneTest(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name)

	def tearDown(self):
		self.temp.cleanup()

	def test_named_blobs_reads_effects_and_bytes(self):
		records = [
			{"name": "a", "effect": [["x.json", "1" * 64], ["gone.json", None]], "result": {"@bytes": "2" * 64}},
			{"name": "b", "effect": [], "result": {"rows": [{"@bytes": "3" * 64}]}},
		]
		self.assertEqual(variant_blobs.named_blobs(records), {"1" * 64, "2" * 64, "3" * 64})

	def test_unnamed_blob_goes_and_named_stays(self):
		kept = variant_blobs.store_blob_bytes(self.variant, b"current")
		dropped = variant_blobs.store_blob_bytes(self.variant, b"superseded")

		removed, freed = variant_blobs.prune_unnamed(self.variant, {kept})

		self.assertEqual((removed, freed), (1, len(b"superseded")))
		self.assertTrue(variant_blobs.blob_path(self.variant, kept).exists())
		self.assertFalse(variant_blobs.blob_path(self.variant, dropped).exists())

	def test_staged_name_goes_only_when_old(self):
		kept = variant_blobs.store_blob_bytes(self.variant, b"current")
		folder = variant_blobs.blob_path(self.variant, kept).parent
		fresh = folder / f"{kept}.copy-1-2"
		old = folder / f"{kept}.copy-3-4"
		fresh.write_bytes(b"x")
		old.write_bytes(b"y")
		then = time.time() - 2 * DAY_SECONDS
		os.utime(old, (then, then))

		removed, _ = variant_blobs.prune_unnamed(self.variant, {kept})

		self.assertEqual(removed, 1)
		self.assertTrue(fresh.exists())
		self.assertFalse(old.exists())


if __name__ == "__main__":
	unittest.main()
