"""
===========================================================================

test_variant_snapshot_view.py - a step's tracked writes bring the tree snapshot forward exactly

variant_snapshot.SnapshotView keeps the variant tree's snapshot across a
build and moves it by the paths a step's audit events name, instead of
scanning the whole tree before and after every step. Each case here runs
one kind of change under record_run and checks the moved view against a
full scan: a write, an atomic replace, a remove, a tree removal, a folder
rename, a copy, a time change, a path written in another case, and a
step that starts a process (opaque, so scanned in full, unless it
declares what the child writes; full verification checks the claim).

===========================================================================
"""
import script_paths  # noqa: F401
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from core import child_outputs
from variant import variant_snapshot
from variant import variant_recorder


# ================
# read_only_run
#
# A child process declared read-only (child_outputs.read_only).
# ================
def read_only_run(argv):
	with child_outputs.read_only():
		subprocess.run(argv, check=True)


# ================
# writer_run
#
# A managed writer: the child writes files and names each in the output
# manifest it finds in SRO_OUTPUT_MANIFEST.
# ================
def writer_run(code):
	with child_outputs.writer() as manifest:
		subprocess.run([sys.executable, "-c", code], check=True, env={**os.environ, **manifest.env})


class SnapshotViewTest(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name) / "variant"
		self.content = self.variant / "extracted"
		(self.content / "a" / "b").mkdir(parents=True)
		(self.content / "a" / "one.txt").write_bytes(b"1")
		(self.content / "a" / "b" / "two.txt").write_bytes(b"2")
		(self.content / "keep.txt").write_bytes(b"k")

	def tearDown(self):
		self.temp.cleanup()

	# ================
	# check
	#
	# Run body under the recorder; the moved view must equal a full scan,
	# size, time and path alike.
	# ================
	def check(self, body):
		view = variant_snapshot.SnapshotView(self.variant)
		variant_recorder.record_run(body, self.variant)
		view.advance(variant_recorder.last_run()["writes"])
		full = variant_snapshot.snapshot(self.variant)
		self.assertEqual({k: v[:2] for k, v in view.files.items()}, {k: v[:2] for k, v in full.items()})
		return variant_recorder.last_run()["writes"]

	def test_write(self):
		self.check(lambda: (self.content / "a" / "new.txt").write_bytes(b"n"))

	def test_atomic_replace(self):
		def body():
			temporary = self.content / "a" / "one.txt.tmp"
			temporary.write_bytes(b"replaced")
			os.replace(temporary, self.content / "a" / "one.txt")
		self.check(body)

	def test_remove(self):
		self.check(lambda: (self.content / "keep.txt").unlink())

	def test_tree_removal(self):
		self.check(lambda: shutil.rmtree(self.content / "a"))

	def test_folder_rename(self):
		self.check(lambda: os.rename(self.content / "a", self.content / "c"))

	def test_copy(self):
		self.check(lambda: shutil.copy2(self.content / "keep.txt", self.content / "a" / "b" / "copy.txt"))

	def test_time_change(self):
		self.check(lambda: os.utime(self.content / "keep.txt", ns=(1, 1)))

	def test_new_folder_tree(self):
		def body():
			(self.content / "x" / "y").mkdir(parents=True)
			(self.content / "x" / "y" / "z.txt").write_bytes(b"z")
		self.check(body)

	# A folder made under one that exists, with mkdir(parents=True) as
	# replace_file does: the view stays exact, and the existing folder is
	# not rescanned (its files keep the entries the view already had).
	def test_a_new_folder_under_a_full_one_rescans_nothing(self):
		def body():
			(self.content / "a" / "new" / "deep").mkdir(parents=True, exist_ok=True)
			(self.content / "a").mkdir(parents=True, exist_ok=True)
			(self.content / "a" / "new" / "deep" / "n.txt").write_bytes(b"n")
		log = self.check(body)
		folder = os.path.normcase(str(self.content / "a"))
		self.assertNotIn(folder, {os.path.normcase(path) for path in log.paths})

	@unittest.skipUnless(os.path.normcase("A") == "a", "case-insensitive volumes only")
	def test_other_case(self):
		self.check(lambda: (self.content / "A" / "ONE.TXT").write_bytes(b"cased"))

	def test_a_child_process_is_opaque(self):
		target = self.content / "child.txt"
		log = self.check(lambda: subprocess.run(
			[sys.executable, "-c", f"open({str(target)!r}, 'wb').write(b'c')"], check=True))
		self.assertIsNotNone(log.opaque)

	def test_a_read_only_child_is_tracked(self):
		log = self.check(lambda: read_only_run([sys.executable, "-c", "print(1)"]))
		self.assertIsNone(log.opaque, "a declaration replaces the full scan")
		self.assertTrue(log.declared)

	def test_a_managed_writer_names_its_outputs(self):
		target = self.content / "a" / "child.txt"
		gone = self.content / "keep.txt"
		code = "; ".join([
			"import os",
			f"open({str(target)!r}, 'wb').write(b'c')",
			f"os.remove({str(gone)!r})",
			f"open(os.environ['SRO_OUTPUT_MANIFEST'], 'w').write({str(target) + chr(10) + str(gone)!r})",
		])
		log = self.check(lambda: writer_run(code))
		self.assertIsNone(log.opaque)
		self.assertIn(os.path.abspath(target), log.paths)

	def test_a_writer_without_its_manifest_is_unknown(self):
		target = self.content / "a" / "child.txt"

		def body():
			with child_outputs.writer() as manifest:
				os.unlink(manifest.manifest)
				subprocess.run([sys.executable, "-c", f"open({str(target)!r}, 'wb').write(b'c')"], check=True)

		log = self.check(body)
		self.assertIsNotNone(log.opaque, "no manifest: the full scan")

	def test_a_read_only_native_library_is_no_writer(self):
		import ctypes
		log = self.check(lambda: ctypes.CDLL("kernel32") if os.name == "nt" else None)
		self.assertIsNone(log.opaque)

	# A declaration that lies is caught by the full verification: the tree
	# moved where the log did not say, and the build stops.
	def test_full_verification_refuses_an_undeclared_child_write(self):
		target = self.content / "a" / "child.txt"
		view = variant_snapshot.SnapshotView(self.variant)
		variant_recorder.record_run(lambda: read_only_run(
			[sys.executable, "-c", f"open({str(target)!r}, 'wb').write(b'c')"]), self.variant)
		saved = os.environ.get("SRO_VERIFY_VARIANT_TREE")
		os.environ["SRO_VERIFY_VARIANT_TREE"] = "1"
		try:
			with self.assertRaisesRegex(RuntimeError, "undeclared"):
				view.advance(variant_recorder.last_run()["writes"])
		finally:
			if saved is None:
				os.environ.pop("SRO_VERIFY_VARIANT_TREE", None)
			else:
				os.environ["SRO_VERIFY_VARIANT_TREE"] = saved

	# ================
	# test_the_runner_code_a_write_runs_is_no_step_code
	#
	# A step's write runs the audit hook's write log (variant_snapshot.py)
	# and tree recorder inside the step; that code is the runner's, and a
	# change to it must not move every step's key.
	# ================
	def test_the_runner_code_a_write_runs_is_no_step_code(self):
		def step():
			(self.content / "a" / "new.txt").write_bytes(b"n")

		_, _, code, modules, functions, _ = variant_recorder.record_run(step, self.variant)
		for path in (code + modules + list(functions)):
			self.assertNotIn(Path(path).resolve().as_posix(), {Path(p).as_posix() for p in variant_recorder.RUNNER_CODE})
		self.assertIn(Path(variant_snapshot.__file__).resolve().as_posix(), {Path(p).as_posix() for p in variant_recorder.RUNNER_CODE})


if __name__ == "__main__":
	unittest.main()
