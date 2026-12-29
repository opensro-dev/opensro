"""
===========================================================================
test_import_isror_zero_caps.py - which table a zeroed nest's cap comes from
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import contextlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from build import import_isror_zero_caps as caps

REGION = 10


# ================
# evidence_row
#
# A v1.188 evidence row: the key columns, five columns the rule never
# reads, and dwMaxTotalCount.
# ================
def evidence_row(name, x, cap):
	return [name, str(REGION), str(x), "5", "7"] + ["0"] * 5 + [str(cap)]


# ================
# nest_table
# ================
def nest_table(caps_by_x):
	return {REGION: [(float(x), 7.0, cap) for x, cap in caps_by_x.items()]}


class ZeroCapSourceTest(unittest.TestCase):
	# ================
	# test_only_a_monster_that_agrees_on_every_live_nest_is_taken
	# ================
	def test_only_a_monster_that_agrees_on_every_live_nest_is_taken(self):
		evidence = [
			evidence_row("MOB_SAME", 1, 10), evidence_row("MOB_SAME", 2, 8), evidence_row("MOB_SAME", 3, 0),
			evidence_row("MOB_TUNED", 4, 5), evidence_row("MOB_TUNED", 5, 5),
			evidence_row("MOB_MISSING", 6, 5),
			evidence_row("MOB_NEVER_LIVE", 7, 0),
		]
		vsro = nest_table({1: 10, 2: 8, 3: 2, 4: 5, 5: 4, 7: 3})
		self.assertEqual(caps.agreeing_monsters(evidence, vsro), {"MOB_SAME"})

	# ================
	# test_a_disagreeing_nest_counts_whatever_its_order
	# ================
	def test_a_disagreeing_nest_counts_whatever_its_order(self):
		evidence = [evidence_row("MOB_TUNED", 1, 5), evidence_row("MOB_TUNED", 2, 5)]
		self.assertEqual(caps.agreeing_monsters(evidence, nest_table({1: 4, 2: 5})), set())

	# ================
	# test_the_row_names_the_table_its_cap_came_from
	# ================
	def test_the_row_names_the_table_its_cap_came_from(self):
		archive, vsro = nest_table({1: 16}), nest_table({1: 2})
		row = evidence_row("MOB_A", 1, 0)
		self.assertEqual(caps.zero_cap_row(row, archive, vsro, {"MOB_A"}).split("\t")[5:], ["2", caps.VSRO_SOURCE])
		self.assertEqual(caps.zero_cap_row(row, archive, vsro, set()).split("\t")[5:], ["16", caps.NATIVE_NEST_TABLE])

	# ================
	# test_a_nest_without_a_single_cap_is_refused
	# ================
	def test_a_nest_without_a_single_cap_is_refused(self):
		with self.assertRaisesRegex(ValueError, "No single native cap"):
			caps.zero_cap_row(evidence_row("MOB_A", 1, 0), nest_table({}), {}, set())


class PinnedBackupTest(unittest.TestCase):
	# ================
	# setUp
	#
	# One zeroed nest, two stand-in backup files and a table already on disk.
	# Every backup reads as a table that would give the nest a cap, so only
	# the digest check can stop a run.
	# ================
	def setUp(self):
		folder = tempfile.TemporaryDirectory()
		self.addCleanup(folder.cleanup)
		self.root = Path(folder.name)
		self.output = self.write("caps.tsv", "the table before\n")
		rows = [evidence_row("MOB_A", 1, 10), evidence_row("MOB_A", 2, 0)]
		self.argv = ["import", str(self.write("evidence.tsv", "".join("\t".join(row) + "\n" for row in rows))),
			str(self.write("hives.tsv", "# none\n")), str(self.write("isror.bak", "isror")),
			str(self.write("vsro.bak", "vsro")), str(self.output)]
		reader = mock.patch.object(caps, "read_nests", return_value=nest_table({1: 10, 2: 2}))
		self.read_nests = reader.start()
		self.addCleanup(reader.stop)

	# ================
	# write
	# ================
	def write(self, name, text):
		path = self.root / name
		path.write_text(text, encoding="utf-8")
		return path

	# ================
	# run_import
	# ================
	def run_import(self, argv):
		with mock.patch("sys.argv", argv), contextlib.redirect_stdout(io.StringIO()):
			caps.main()

	# ================
	# test_a_substituted_backup_is_refused_before_anything_is_read_or_written
	# ================
	def test_a_substituted_backup_is_refused_before_anything_is_read_or_written(self):
		isror_twice = self.argv[:4] + [self.argv[3], self.argv[5]]
		with self.assertRaisesRegex(ValueError, "not the pinned VSRO shard"):
			self.run_import(isror_twice)
		self.read_nests.assert_not_called()
		self.assertEqual(self.output.read_text(encoding="utf-8"), "the table before\n")

	# ================
	# test_the_pinned_backup_is_read_and_its_digest_written
	# ================
	def test_the_pinned_backup_is_read_and_its_digest_written(self):
		digest = caps.file_sha256(Path(self.argv[4]))
		with mock.patch.object(caps, "VSRO_SHA256", digest):
			self.run_import(self.argv)
		text = self.output.read_text(encoding="utf-8")
		self.assertIn("# VSRO backup SHA256: " + digest, text)
		self.assertIn("\t2\t" + caps.VSRO_SOURCE, text)


if __name__ == "__main__":
	unittest.main()
