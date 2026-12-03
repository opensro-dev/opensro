"""
===========================================================================

test_variant_relocation.py - a staging under another folder is the same staging

The variant build's records (variant_steps.py's journal) name the staging
they were made in. A staging renamed, copied or restored under another
folder holds the same bytes, so a build there runs no importer and writes
no file: its source roots inside the staging key relative to it.

A journal written before those keys named everything by absolute path.
It is still that build's record: its keys are checked as they were
written, and it is rewritten in the form this code keeps. The first
build after the change must not redo a checkpoint for its spelling.

Each test moves the staging by renaming it, so the folder it was built
in is gone: a build that passed by reading the old place would fail.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import contextlib
import io
import os
import re
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from core import state_document
from variant import variant_stamp
from variant import variant_journal
from variant import variant_steps

# How often each step body ran, by step name.
RUNS: dict[str, int] = {}
# A step's verdict line (Runner.result).
VERDICT = re.compile(r"^step (\S+): (current|replayed|ran) in", re.M)


# ================
# copy_step
#
# Reads its source root and writes under the tree it is given: the paths
# come as arguments, as the builder passes them.
# ================
def copy_step(source: Path, out: Path):
	RUNS["copy"] = RUNS.get("copy", 0) + 1
	(out / "copied.txt").write_bytes((source / "table.txt").read_bytes())
	return {"files": 1}


# ================
# count_step
#
# Reads the tree the copy step left, with an argument that step's result
# supplies (the runner's `later`).
# ================
def count_step(out: Path, files: int, again: Path):
	RUNS["count"] = RUNS.get("count", 0) + 1
	(again / "count.txt").write_bytes(str(files + len((out / "copied.txt").read_bytes())).encode())
	return {"done": True}


# ================
# build
#
# One whole build of the staging, the way build_variant drives the
# runner. Returns each step's verdict and every path the build wrote or
# removed.
# ================
def build(staging: Path) -> tuple[dict[str, str], set[str]]:
	variant, source = staging / "variant", staging / "stage1"
	out = variant / "extracted"
	out.mkdir(parents=True, exist_ok=True)
	runner = variant_steps.Runner(variant, [source])
	got: dict = {}
	runner.register("copy", copy_step, (source, out), roots=(source,))
	runner.register("count", count_step, (out,), later=lambda: (got["copy"]["files"], out))
	runner.load({"variant": str(variant), "imported": str(source)})
	said = io.StringIO()
	with contextlib.redirect_stdout(said):
		runner.begin()
		got["copy"] = runner.result(0)
		got["count"] = runner.result(1)
		touched = set(runner.touched)
		runner.finish()
	return dict(VERDICT.findall(said.getvalue())), touched


# ================
# journal
# ================
def journal(staging: Path) -> dict:
	return state_document.read_document(
		variant_journal.journal_path(staging / "variant"), variant_journal.JOURNAL_FORMAT, "journal", variant_journal.JOURNAL_VERSION
	)


NOTHING = ({"copy": "current", "count": "current"}, set())


class MovedStaging(unittest.TestCase):

	def setUp(self):
		RUNS.clear()
		self.temp = tempfile.TemporaryDirectory()
		# Resolved: the code before the relative keys recorded a root by its
		# resolved text, which expands a short temp name (RUNNER~1 on CI).
		base = Path(self.temp.name).resolve()
		self.first = base / "built-here"
		self.moved = base / "moved-here"
		(self.first / "stage1").mkdir(parents=True)
		(self.first / "stage1" / "table.txt").write_bytes(b"rows")

	def tearDown(self):
		self.temp.cleanup()

	# ================
	# move
	#
	# The staging under its new name; the old one is gone.
	# ================
	def move(self):
		os.rename(self.first, self.moved)
		self.assertFalse(self.first.exists())

	# ================
	# build_as_before
	#
	# The first build as the code before the relative keys recorded it: a
	# root by its absolute text, an argument path by its absolute text.
	# ================
	def build_as_before(self):
		digest = variant_journal.arguments_digest
		with mock.patch.object(variant_stamp, "portable_path", lambda path, variant: str(Path(path).resolve())), \
				mock.patch.object(variant_steps, "arguments_digest", lambda values, roots=(): digest(values, path_text=str)):
			build(self.first)
		self.assertEqual(journal(self.first)["arguments"]["variant"], str(self.first / "variant"))

	def test_a_moved_staging_runs_no_step_and_writes_no_file(self):
		self.assertEqual(build(self.first)[0], {"copy": "ran", "count": "ran"})
		self.move()
		self.assertEqual(build(self.moved), NOTHING)
		self.assertEqual(RUNS, {"copy": 1, "count": 1})

	def test_a_moved_staging_still_sees_its_source_change(self):
		build(self.first)
		self.move()
		(self.moved / "stage1" / "table.txt").write_bytes(b"other rows")
		verdicts, touched = build(self.moved)
		self.assertEqual(verdicts["copy"], "ran")
		self.assertIn("extracted/copied.txt", touched)

	def test_a_journal_from_before_the_relative_keys_is_still_the_builds(self):
		self.build_as_before()
		self.assertEqual(build(self.first), NOTHING, "in the folder it was built in")
		self.assertEqual(RUNS, {"copy": 1, "count": 1})

	def test_a_moved_journal_from_before_the_relative_keys_is_still_the_builds(self):
		self.build_as_before()
		before = journal(self.first)
		self.move()
		self.assertEqual(build(self.moved), NOTHING)
		self.assertEqual(RUNS, {"copy": 1, "count": 1})
		after = journal(self.moved)
		# Rewritten in the form this code keeps, with what each step was
		# built from and what it left kept as recorded.
		self.assertEqual(after["arguments"]["variant"], variant_stamp.STAGING_PREFIX + "variant")
		for was, now in zip(before["steps"], after["steps"]):
			self.assertEqual(now["effect"], was["effect"])
			self.assertEqual(now["parts"]["sources"], was["parts"]["sources"])
			self.assertEqual(now["parts"]["code"], was["parts"]["code"])
		self.assertEqual(build(self.moved), NOTHING, "the rewritten journal reads the same")
		self.assertEqual(RUNS, {"copy": 1, "count": 1})

	def test_a_journal_from_before_still_sees_a_changed_argument_and_source(self):
		self.build_as_before()
		self.move()
		(self.moved / "stage1" / "table.txt").write_bytes(b"other rows")
		self.assertEqual(build(self.moved)[0]["copy"], "ran")


if __name__ == "__main__":
	unittest.main()
