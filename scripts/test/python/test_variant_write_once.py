"""
===========================================================================

test_variant_write_once.py - a byte a step writes is on disk once and read never

The writer (write_atomically) names the bytes it lays, the write log
keeps its word, and the store's blob is a hard link to the tree file. So
recording a step's effect opens no file its writer named and copies
none. A file written around the writer is still recorded, by reading it
back, and the step's tally says so. A write into the bytes of a recorded
file is refused, with the writer's name.

Recording used to find every file by snapshot, read it back, hash it and
copy it into the store: 441 s against 494 s of importing over 18 steps,
and 2.12 GB of second copies in one staging (#5087).

===========================================================================
"""
import script_paths  # noqa: F401
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import prepare_client_resources
from core.prepare_client_resources import write_atomically
from variant import variant_blobs
from variant import variant_recorder
from variant import variant_snapshot
from variant import variant_steps

FIRST = b"what the step wrote"
SECOND = b"what a later step wrote"


# ================
# WriteOnceTest
# ================
class WriteOnceTest(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name) / "variant"
		self.tree = self.variant / "extracted" / "Data_extracted"
		self.tree.mkdir(parents=True)
		variant_blobs._digests.update({"root": None, "map": {}, "dirty": False})
		self.view = variant_snapshot.SnapshotView(self.variant)

	def tearDown(self):
		self.temp.cleanup()

	# ================
	# record
	#
	# One step run and recorded as the runner does it: (its effect rows,
	# how each file was recorded).
	# ================
	def record(self, body):
		before = self.view.copy()
		variant_recorder.record_run(body, self.variant)
		log = variant_recorder.last_run()["writes"]
		self.view.advance(log)
		tally = variant_steps.EffectTally()
		rows = variant_steps.effect_between(self.variant, before, self.view.copy(), log.named, tally)
		self.view.refresh(tally.relinked)
		return rows, tally

	# ================
	# blob_of
	# ================
	def blob_of(self, rows, name):
		sha = dict(rows)[f"extracted/Data_extracted/{name}"]
		return variant_blobs.blob_path(self.variant, sha)

	def test_a_file_its_writer_named_is_recorded_without_being_opened(self):
		target = self.tree / "table.txt"
		with mock.patch.object(variant_blobs, "file_digest", side_effect=AssertionError("the file was read back")):
			rows, tally = self.record(lambda: write_atomically(target, FIRST))
		self.assertEqual((tally.named, tally.read_back), (1, 0))
		self.assertEqual(tally.note(), "")
		# The store's name for the bytes is the file itself: one copy on disk.
		self.assertTrue(os.path.samefile(self.blob_of(rows, "table.txt"), target))

	def test_a_file_written_around_the_writer_is_read_back_and_said(self):
		target = self.tree / "raw.bin"
		rows, tally = self.record(lambda: target.write_bytes(FIRST))
		self.assertEqual((tally.named, tally.read_back, tally.read_back_bytes), (0, 1, len(FIRST)))
		self.assertIn("1 read back", tally.note())
		self.assertTrue(os.path.samefile(self.blob_of(rows, "raw.bin"), target))

	def test_a_later_write_takes_the_writers_word_back(self):
		target = self.tree / "table.txt"

		def body():
			write_atomically(target, FIRST)
			target.unlink()
			target.write_bytes(SECOND)

		rows, tally = self.record(body)
		self.assertEqual((tally.named, tally.read_back), (0, 1))
		self.assertEqual(self.blob_of(rows, "table.txt").read_bytes(), SECOND)

	def test_the_same_bytes_written_again_are_the_same_file_with_the_same_time(self):
		target = self.tree / "table.txt"
		rows, _ = self.record(lambda: write_atomically(target, FIRST))
		first_time = target.stat().st_mtime_ns
		blob = self.blob_of(rows, "table.txt")
		# The step is undone and runs again, as a stale step does.
		target.unlink()
		os.utime(blob, ns=(first_time, first_time))
		self.view.rescan()
		# Written around the writer, so the bytes land in a new file first:
		# recording finds them stored and makes the file the stored one.
		rows, tally = self.record(lambda: target.write_bytes(FIRST))
		self.assertEqual(tally.relinked, ["extracted/Data_extracted/table.txt"])
		self.assertTrue(os.path.samefile(blob, target))
		self.assertEqual(target.stat().st_mtime_ns, first_time)
		# The runner's view holds the file as it is now, not as the step left it.
		self.assertEqual(self.view.copy()["extracted/Data_extracted/table.txt"][1], first_time)

	def test_a_write_into_the_bytes_of_a_recorded_file_is_refused(self):
		target = self.tree / "table.txt"
		self.record(lambda: write_atomically(target, FIRST))
		with self.assertRaisesRegex(PermissionError, "write it with write_atomically"):
			self.record(lambda: target.write_bytes(SECOND))
		self.assertEqual(target.read_bytes(), FIRST)

	def test_the_writer_replaces_a_recorded_file_and_its_blob_keeps_the_old_bytes(self):
		target = self.tree / "table.txt"
		rows, _ = self.record(lambda: write_atomically(target, FIRST))
		old = self.blob_of(rows, "table.txt")
		rows, tally = self.record(lambda: write_atomically(target, SECOND))
		self.assertEqual((tally.named, tally.read_back), (1, 0))
		self.assertEqual(old.read_bytes(), FIRST)
		self.assertEqual(target.read_bytes(), SECOND)

	def test_bytes_the_store_holds_are_linked_by_the_writer_not_written(self):
		first, twin = self.tree / "table.txt", self.tree / "twin.txt"
		rows, _ = self.record(lambda: write_atomically(first, FIRST))
		blob = self.blob_of(rows, "table.txt")
		with mock.patch.object(prepare_client_resources, "write_new", side_effect=AssertionError("the bytes were written again")):
			rows, tally = self.record(lambda: write_atomically(twin, FIRST))
		self.assertTrue(os.path.samefile(blob, twin))
		self.assertEqual((tally.named, tally.read_back, tally.relinked), (1, 0, []))
		# The link out of the store is the runner's, not a read of the
		# step's: the step stays keyed by what it read.
		self.assertIsNone(variant_recorder.last_run()["readsUnknown"])

	def test_the_writer_asks_no_store_outside_a_step(self):
		target = self.tree / "table.txt"
		self.record(lambda: write_atomically(target, FIRST))
		outside = self.tree / "outside.txt"
		write_atomically(outside, FIRST)
		self.assertFalse(os.path.samefile(outside, target))
		self.assertEqual(outside.read_bytes(), FIRST)

	def test_an_unchanged_file_written_again_is_no_effect_at_all(self):
		target = self.tree / "table.txt"
		self.record(lambda: write_atomically(target, FIRST))
		rows, tally = self.record(lambda: write_atomically(target, FIRST))
		self.assertEqual((rows, tally.named, tally.read_back), ([], 0, 0))


if __name__ == "__main__":
	unittest.main()
