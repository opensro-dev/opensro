"""
===========================================================================

test_variant_settle.py - a rebuilt variant keeps unchanged files' times

A variant rebuild rewrites most files with the bytes they already held.
settle() gives those back their recorded mtime, keeps a changed file's new
one, trusts an untouched file without reading it, and forgets files that
left the tree.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import os
import shutil
import tempfile
import unittest
from pathlib import Path

from core import state_document
from variant import variant_settle

# A later time than any file in the scratch tree, in nanoseconds.
LATER_NS = 4_000_000_000_000_000_000


class Settle(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.root = Path(self.temp.name)
		self.data = self.root / "extracted" / "Media_extracted" / "a.txt"
		self.data.parent.mkdir(parents=True)
		self.data.write_bytes(b"native")
		self.first = variant_settle.settle(self.root, 2)
		self.recorded = self.data.stat().st_mtime_ns

	def tearDown(self):
		self.temp.cleanup()

	def rewrite(self, content):
		self.data.write_bytes(content)
		os.utime(self.data, ns=(LATER_NS, LATER_NS))

	def test_first_run_records_every_file(self):
		self.assertEqual(self.first["files"], 1)
		self.assertEqual(self.first["changed"], 1)
		self.assertTrue(variant_settle.ledger_path(self.root).exists())

	def test_untouched_file_is_trusted_unread(self):
		counts = variant_settle.settle(self.root, 2)
		self.assertEqual((counts["unread"], counts["hashed"]), (1, 0))

	def test_same_bytes_get_their_old_time_back(self):
		self.rewrite(b"native")
		counts = variant_settle.settle(self.root, 2)
		self.assertEqual(counts["restored"], 1)
		self.assertEqual(self.data.stat().st_mtime_ns, self.recorded)

	def test_changed_bytes_keep_the_new_time(self):
		self.rewrite(b"imported")
		counts = variant_settle.settle(self.root, 2)
		self.assertEqual(counts["changed"], 1)
		self.assertEqual(self.data.stat().st_mtime_ns, LATER_NS)
		# The next run trusts the new state it recorded.
		self.assertEqual(variant_settle.settle(self.root, 2)["unread"], 1)

	def test_a_file_linked_from_another_tree_keeps_its_time(self):
		# The native extraction holds the other link: re-timing the variant's
		# link would re-time the native file too.
		native = self.root / "native-a.txt"
		self.data.unlink()
		native.write_bytes(b"native")
		os.link(native, self.data)
		variant_settle.settle(self.root, 2)
		os.utime(native, ns=(LATER_NS, LATER_NS))
		counts = variant_settle.settle(self.root, 2)
		self.assertEqual((counts["restored"], counts["changed"]), (0, 1))
		self.assertEqual(native.stat().st_mtime_ns, LATER_NS)

	def test_removed_file_leaves_the_ledger(self):
		self.data.unlink()
		variant_settle.settle(self.root, 2)
		self.assertEqual(variant_settle.load_ledger(variant_settle.ledger_path(self.root)), {})

	def test_asset_build_folders_are_not_variant_content(self):
		folder = self.root / "extracted" / next(iter(variant_settle.ASSET_BUILD_FOLDERS))
		folder.mkdir()
		(folder / "table.json").write_bytes(b"{}")
		self.assertEqual(variant_settle.settle(self.root, 2)["files"], 1)
		self.assertIsNone(variant_settle.ledger_difference(self.root))

	def test_a_difference_names_the_file(self):
		self.rewrite(b"imported")
		self.assertEqual(variant_settle.ledger_difference(self.root), "extracted/Media_extracted/a.txt changed")
		self.data.unlink()
		self.assertEqual(variant_settle.ledger_difference(self.root), "extracted/Media_extracted/a.txt is gone")

	def test_foreign_ledger_is_a_cold_start(self):
		variant_settle.ledger_path(self.root).write_text('{"format":"other"}', encoding="utf-8")
		self.assertEqual(variant_settle.settle(self.root, 2)["hashed"], 1)



class Incremental(unittest.TestCase):
	"""
	Two folders of the sharded ledger: a settle told what changed redoes
	only that folder's shard; a write nobody reported is found by its
	directory's time; the full verification reads every byte.
	"""

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.root = Path(self.temp.name)
		self.a = self.root / "extracted" / "Data" / "a" / "one.bin"
		self.b = self.root / "extracted" / "Data" / "b" / "two.bin"
		for path in (self.a, self.b):
			path.parent.mkdir(parents=True)
			path.write_bytes(path.name.encode())
		variant_settle.settle(self.root, 2)
		self.index = variant_settle.load_index(self.root)

	def tearDown(self):
		self.temp.cleanup()

	def shard(self, group):
		return variant_settle.ledger_path(self.root).parent / variant_settle.shard_name(group)

	def test_one_changed_file_redoes_one_folder(self):
		untouched = self.shard("Data/b").stat().st_mtime_ns
		self.a.write_bytes(b"changed")
		counts = variant_settle.settle(self.root, 2, changed=["extracted/Data/a/one.bin"])
		self.assertEqual((counts["folders"], counts["hashed"], counts["files"]), (1, 1, 2))
		self.assertEqual(self.shard("Data/b").stat().st_mtime_ns, untouched, "the other shard is not rewritten")
		index = variant_settle.load_index(self.root)
		self.assertNotEqual(index["groups"]["Data/a"], self.index["groups"]["Data/a"])
		self.assertEqual(index["groups"]["Data/b"], self.index["groups"]["Data/b"])
		self.assertNotEqual(index["root"], self.index["root"])
		incremental = variant_settle.load_ledger(variant_settle.ledger_path(self.root))
		variant_settle.settle(self.root, 2)
		self.assertEqual(variant_settle.load_ledger(variant_settle.ledger_path(self.root)), incremental,
			"an incremental settle records what a full one does")
		self.assertEqual(variant_settle.load_index(self.root)["root"], index["root"])

	def test_an_unreported_write_is_found_by_its_directory(self):
		(self.b.parent / "three.bin").write_bytes(b"three")
		self.assertEqual(variant_settle.quick_difference(self.root), "extracted/Data/b changed")
		counts = variant_settle.settle(self.root, 2, changed=())
		self.assertEqual((counts["folders"], counts["files"]), (1, 3))
		self.assertIsNone(variant_settle.quick_difference(self.root))

	def test_a_deleted_file_or_folder_is_not_trusted(self):
		self.b.unlink()
		self.assertEqual(variant_settle.quick_difference(self.root), "extracted/Data/b changed")
		self.assertEqual(variant_settle.tree_difference(self.root, {}), "extracted/Data/b/two.bin is gone")
		variant_settle.settle(self.root, 2, changed=())
		self.assertNotIn("Data/b", variant_settle.load_index(self.root)["groups"])
		shutil.rmtree(self.a.parent)
		self.assertEqual(variant_settle.quick_difference(self.root), "extracted/Data changed")

	# ================
	# test_the_full_verification_reads_every_byte
	#
	# Bytes rewritten in place with the size and time put back: nothing a
	# stat shows has moved, and the SHA-256 verification still names the
	# file. (The directory-time check covers the runner's own writes, which
	# it reports to settle exactly; a write behind its back is what this
	# verification is for, SRO_VERIFY_VARIANT_TREE=1.)
	# ================
	def test_the_full_verification_reads_every_byte(self):
		before = self.a.stat()
		self.a.write_bytes(b"ONE.bin"[:before.st_size])
		os.utime(self.a, ns=(before.st_atime_ns, before.st_mtime_ns))
		self.assertEqual(variant_settle.tree_difference(self.root, {variant_settle.VERIFY_ENV: "1"}),
			"extracted/Data/a/one.bin changed")

	# ================
	# moved
	#
	# The tree as a copy elsewhere leaves it: every folder with a new time,
	# every file with its own.
	# ================
	def moved(self):
		for folder in (self.a.parent, self.b.parent, self.a.parent.parent):
			os.utime(folder, ns=(LATER_NS, LATER_NS))

	def test_a_moved_tree_is_the_same_tree(self):
		self.moved()
		self.assertEqual(variant_settle.quick_difference(self.root), "extracted/Data changed")
		self.assertIsNone(variant_settle.tree_difference(self.root, {}))
		# The folders' new times are recorded: the next check is the quick one.
		self.assertIsNone(variant_settle.quick_difference(self.root))

	def test_a_moved_tree_with_a_changed_file_is_named(self):
		self.moved()
		self.b.write_bytes(b"TWO.bin")
		os.utime(self.b, ns=(LATER_NS, LATER_NS))
		self.assertEqual(variant_settle.tree_difference(self.root, {}), "extracted/Data/b/two.bin changed")
		self.assertIsNotNone(variant_settle.quick_difference(self.root))

	# ================
	# test_a_moved_tree_is_read_not_trusted_by_size_and_time
	#
	# Bytes rewritten in place with the size and time put back, under
	# folders that moved: a check by size and time passes this tree. The
	# moved tree is read whole, so the file is named.
	# ================
	def test_a_moved_tree_is_read_not_trusted_by_size_and_time(self):
		before = self.a.stat()
		self.a.write_bytes(b"ONE.bin"[:before.st_size])
		os.utime(self.a, ns=(before.st_atime_ns, before.st_mtime_ns))
		self.moved()
		self.assertEqual(variant_settle.tree_difference(self.root, {}), "extracted/Data/a/one.bin changed")
		self.assertIsNotNone(variant_settle.quick_difference(self.root), "the folders' new times were not recorded")

	def test_a_moved_tree_with_an_added_file_or_folder_is_named(self):
		(self.b.parent / "three.bin").write_bytes(b"three")
		self.assertEqual(variant_settle.tree_difference(self.root, {}), "extracted/Data/b/three.bin is new")
		(self.b.parent / "three.bin").unlink()
		(self.b.parent / "empty").mkdir()
		self.assertEqual(variant_settle.tree_difference(self.root, {}), "extracted/Data/b changed")

	def test_a_reported_in_place_write_is_recommitted(self):
		self.a.write_bytes(b"one-but-longer")
		variant_settle.settle(self.root, 2, changed=["extracted/Data/a/one.bin"])
		self.assertIsNone(variant_settle.tree_difference(self.root, {variant_settle.VERIFY_ENV: "1"}))
		self.assertNotEqual(variant_settle.load_index(self.root)["groups"]["Data/a"], self.index["groups"]["Data/a"])

	def test_a_settle_that_died_before_its_index_is_not_trusted(self):
		# The shard of a/ rewritten, the index not: the shard's digest no
		# longer matches, so the ledger reads as unknown and is hashed again.
		self.shard("Data/a").write_bytes(b'{"entries":{},"format":"sro-variant-content","version":2}')
		self.assertEqual(variant_settle.load_ledger(variant_settle.ledger_path(self.root)), {})
		self.assertEqual(variant_settle.settle(self.root, 2)["hashed"], 2)

	def test_a_commit_killed_before_its_index_is_redone(self):
		# An in-place rewrite moves no directory: only the commit's own
		# marker can say the ledger is behind the tree.
		self.a.write_bytes(b"one, rewritten in place")
		real = state_document.write_atomically
		def die(path, data):
			if Path(path).name == variant_settle.INDEX_NAME:
				raise SystemExit("killed")
			return real(path, data)
		state_document.write_atomically = die
		try:
			with self.assertRaises(SystemExit):
				variant_settle.settle(self.root, 2, changed=["extracted/Data/a/one.bin"])
		finally:
			state_document.write_atomically = real
		self.assertEqual(variant_settle.quick_difference(self.root), "the content ledger's last commit did not finish")
		counts = variant_settle.settle(self.root, 2, changed=())
		self.assertEqual(counts["folders"], 1)
		self.assertIsNone(variant_settle.quick_difference(self.root))
		recovered = variant_settle.load_index(self.root)
		variant_settle.settle(self.root, 2)
		self.assertEqual(variant_settle.load_index(self.root)["root"], recovered["root"])

	def test_a_v1_ledger_is_read_once_and_replaced(self):
		entries = variant_settle.load_ledger(variant_settle.ledger_path(self.root))
		shutil.rmtree(variant_settle.ledger_path(self.root).parent)
		legacy = self.root / ".state" / variant_settle.LEGACY_LEDGER
		state_document.write_document(legacy, variant_settle.LEDGER_FORMAT, "entries", entries, 1)
		self.assertEqual(variant_settle.settle(self.root, 2)["hashed"], 0, "the v1 record is trusted")
		self.assertFalse(legacy.exists())

	# ================
	# test_a_tree_under_a_v1_ledger_is_still_the_builds
	#
	# What every staging built before the sharded ledger holds. The stamp's
	# tree check vouches for it by its one-document ledger and records it
	# in the new form; a changed file under that ledger is still named.
	# ================
	def test_a_tree_under_a_v1_ledger_is_still_the_builds(self):
		entries = variant_settle.load_ledger(variant_settle.ledger_path(self.root))
		shutil.rmtree(variant_settle.ledger_path(self.root).parent)
		legacy = self.root / ".state" / variant_settle.LEGACY_LEDGER
		state_document.write_document(legacy, variant_settle.LEDGER_FORMAT, "entries", entries, 1)
		self.b.write_bytes(b"TWO.bin")
		os.utime(self.b, ns=(LATER_NS, LATER_NS))
		self.assertEqual(variant_settle.tree_difference(self.root, {}), "extracted/Data/b/two.bin changed")
		self.b.write_bytes(b"two.bin")
		os.utime(self.b, ns=(entries["extracted/Data/b/two.bin"][1],) * 2)
		self.assertIsNone(variant_settle.tree_difference(self.root, {}))
		self.assertIsNone(variant_settle.quick_difference(self.root))
		self.assertEqual(variant_settle.load_index(self.root)["root"], self.index["root"])


if __name__ == "__main__":
	unittest.main()
