"""
===========================================================================

test_variant_steps.py - an importer reruns only on its own change

The variant journal keeps one recorded effect per step (variant_steps.py,
#3993): a build over an unchanged world replays every effect byte for
byte and runs no importer; a source one step reads reruns that step, and
a step downstream reruns only when the effect it consumes changed; a flag
a step's code names reruns only that step; a change in a Node script a
step's module names, or in what that script imports, reruns only its
step; a tree file tampered with
between builds is repaired by replay, not by rerunning the importer; a
step whose summary cannot be recorded runs on every build instead of
breaking it; a build that dies before any step ran leaves no journal
behind, and one that dies later resumes at the step that failed.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import contextlib
import importlib
import io
import json
import hashlib
import os
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from core import build_env
from core import published_ids
from variant import variant_blobs
from core.atomic_write import write_atomically
from variant import variant_codec
from variant import variant_settle
from variant import variant_journal
from variant import variant_keys
from variant import variant_steps

# Build-only switch rows (scripts/data/build-settings.json) the setting
# cases flip: SRO_PETS defaults on, SRO_HD_TEXTURES off.
SWITCH_A = "SRO_PETS"
SWITCH_B = "SRO_HD_TEXTURES"
# A variable no row declares: a step may read it raw, and it keys nothing.
UNROWED = "SRO_UNROWED_STEP_VARIABLE"


# The suffix of the Node scripts a step can run, assembled: the code
# closure scans a Python file's literals for script names, and this
# file is itself a step's seed in these tests, so its own text names
# none.
MJS = ".m" + "js"


# ================
# run_build
#
# One whole variant build over the registered steps, the way
# build_variant drives the runner: register, load, begin, take every
# result in order, finish.
# ================
# forget_modules
# ================
def forget_modules(*names):
	"""Test modules taken out of sys.modules, so the next test loads its own."""
	for name in names:
		sys.modules.pop(name, None)


# ================
# restore_environment
# ================
def restore_environment(saved: dict):
	"""Variables put back as a test found them: saved maps each to its value then, None for unset."""
	for name in saved:
		os.environ.pop(name, None)
	os.environ.update({name: value for name, value in saved.items() if value is not None})


# ================
def run_build(variant: Path, steps: list, roots=(), repository_root=None):
	(variant / "extracted").mkdir(parents=True, exist_ok=True)
	runner = variant_steps.Runner(variant, roots, repository_root=repository_root)
	for name, function, arguments in steps:
		runner.register(name, function, arguments)
	runner.load({"variant": str(variant)})
	runner.begin()
	results = [runner.result(index) for index in range(len(steps))]
	runner.finish()
	return results


class VariantSteps(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name) / "variant"

	def tearDown(self):
		self.temp.cleanup()

	# ================
	# write_step
	#
	# A counted step body writing one file under extracted/.
	# ================
	def write_step(self, counters: dict, name: str, filename: str, data: bytes, result):
		def body():
			counters[name] = counters.get(name, 0) + 1
			target = self.variant / "extracted" / filename
			target.parent.mkdir(parents=True, exist_ok=True)
			target.write_bytes(data)
			return result

		return (name, body, ())

	# ================
	# test_a_moved_listing_is_told_from_what_the_journal_left
	#
	# A step stale on a folder it listed names that folder's names as the
	# journal's build left them and as this build left them. The journal's
	# tree used to stay empty, so every moved read was told as "gone" and
	# none said what really moved (#625).
	# ================
	def test_a_moved_listing_is_told_from_what_the_journal_left(self):
		counters: dict = {}
		folder = self.variant / "extracted" / "textdata"

		def body(*names):
			counters["writer"] = counters.get("writer", 0) + 1
			folder.mkdir(parents=True, exist_ok=True)
			for name in names:
				(folder / name).write_bytes(b"x")
			return {"names": list(names)}

		def writer(names):
			# The names are the step's arguments, which its key holds.
			return ("writer", body, tuple(names))

		def lister():
			counters["lister"] = counters.get("lister", 0) + 1
			(self.variant / "extracted" / "count.txt").write_bytes(str(len(os.listdir(folder))).encode())
			return {}

		run_build(self.variant, [writer(["a.txt", "b.txt"]), ("lister", lister, ())])
		output = io.StringIO()
		with contextlib.redirect_stdout(output):
			run_build(self.variant, [writer(["a.txt", "b.txt", "c.txt"]), ("lister", lister, ())])
		self.assertEqual(counters, {"writer": 2, "lister": 2})
		self.assertIn("tree extracted/textdata/: 2 names -> 3 names (written by writer)", output.getvalue())
		self.assertNotIn("gone ->", output.getvalue())

	# ================
	# test_unchanged_build_replays_every_step
	# ================
	def test_unchanged_build_replays_every_step(self):
		counters: dict = {}

		def first_body():
			counters["first"] = counters.get("first", 0) + 1
			out = self.variant / "extracted"
			(out / "a.txt").write_bytes(b"one")
			(out / "b.txt").write_bytes(b"two")
			return {"sum": 3}

		def second_body():
			counters["second"] = counters.get("second", 0) + 1
			out = self.variant / "extracted"
			(out / "b.txt").unlink()
			(out / "c.txt").write_bytes((out / "a.txt").read_bytes() + b"!")
			return {"done": True}

		steps = [("first", first_body, ()), ("second", second_body, ())]
		results = run_build(self.variant, steps)
		tree = self.variant / "extracted"
		self.assertEqual((tree / "a.txt").read_bytes(), b"one")
		self.assertFalse((tree / "b.txt").exists())
		self.assertEqual((tree / "c.txt").read_bytes(), b"one!")

		again = run_build(self.variant, steps)
		self.assertEqual(again, results)
		self.assertEqual(counters, {"first": 1, "second": 1})
		self.assertEqual((tree / "c.txt").read_bytes(), b"one!")
		self.assertFalse((tree / "b.txt").exists())

	# ================
	# test_a_split_step_keeps_the_steps_in_front
	#
	# #4598 split one step into several, and the journal, required to
	# name the same steps whole, was thrown away: r204n laid the whole
	# variant down again (#4337). The steps in front of the change
	# keep their place; the split step's old files are undone and the
	# new steps run. The step behind them read nothing they wrote, so
	# it is laid back from the store, not run. Removing the new steps
	# again keeps the front too.
	# ================
	def test_a_split_step_keeps_the_steps_in_front(self):
		counters: dict = {}
		front = self.write_step(counters, "front", "front.txt", b"f", {"n": 1})
		whole = self.write_step(counters, "whole", "whole.txt", b"w", {"n": 2})
		after = self.write_step(counters, "after", "after.txt", b"a", {"n": 3})
		run_build(self.variant, [front, whole, after])
		tree = self.variant / "extracted"
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 1})

		left = self.write_step(counters, "left", "left.txt", b"l", {"n": 4})
		right = self.write_step(counters, "right", "right.txt", b"r", {"n": 5})
		output = io.StringIO()
		with contextlib.redirect_stdout(output):
			run_build(self.variant, [front, left, right, after])
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 1, "left": 1, "right": 1})
		self.assertFalse((tree / "whole.txt").exists())
		self.assertEqual(sorted(p.name for p in tree.iterdir()), ["after.txt", "front.txt", "left.txt", "right.txt"])
		self.assertEqual((tree / "after.txt").read_bytes(), b"a")
		self.assertIn("the step list changed after front: 1 of 4 steps keep their place, 1 behind it keep their record by name",
			output.getvalue())
		self.assertIn("step after: replayed", output.getvalue())

		run_build(self.variant, [front, left, right, after])
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 1, "left": 1, "right": 1})

		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, [front, left])
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 1, "left": 1, "right": 1})
		self.assertEqual(sorted(p.name for p in tree.iterdir()), ["front.txt", "left.txt"])

	# ================
	# test_a_step_behind_an_inserted_one_runs_only_when_it_read_what_changed
	#
	# Inserting a step must not end what the steps behind it keep
	# (#4337): each is judged by what it read of the tree. One that
	# read a file the new step wrote runs; one that read a file nobody
	# touched is laid back from the store.
	# ================
	def test_a_step_behind_an_inserted_one_runs_only_when_it_read_what_changed(self):
		counters: dict = {}
		tree = self.variant / "extracted"
		front = self.write_step(counters, "front", "table.txt", b"1", {"n": 1})

		def reader(name, source):
			def body():
				counters[name] = counters.get(name, 0) + 1
				(tree / f"{name}.txt").write_bytes((tree / source).read_bytes() + b"!")
				return {"read": source}
			return (name, body, ())

		def inserted():
			counters["inserted"] = counters.get("inserted", 0) + 1
			(tree / "added.txt").write_bytes(b"new")
			# Through the writer: table.txt shares its bytes with the store,
			# and a write into them is refused (test_variant_write_once.py).
			write_atomically(tree / "table.txt", b"12")
			return {"n": 2}

		other = self.write_step(counters, "other", "other.txt", b"o", {"n": 3})
		steps = [front, other, reader("reads-table", "table.txt"), reader("reads-other", "other.txt")]
		run_build(self.variant, steps)
		output = io.StringIO()
		with contextlib.redirect_stdout(output):
			run_build(self.variant, [steps[0], ("inserted", inserted, ()), *steps[1:]])
		self.assertEqual(counters, {"front": 1, "other": 1, "inserted": 1, "reads-table": 2, "reads-other": 1})
		self.assertEqual((tree / "reads-table.txt").read_bytes(), b"12!")
		self.assertEqual((tree / "reads-other.txt").read_bytes(), b"o!")
		self.assertIn("step reads-table: stale: state", output.getvalue())
		# The same list again: nothing runs, and a step put first keeps the rest too.
		run_build(self.variant, [steps[0], ("inserted", inserted, ()), *steps[1:]])
		self.assertEqual(counters, {"front": 1, "other": 1, "inserted": 1, "reads-table": 2, "reads-other": 1})
		lead = self.write_step(counters, "lead", "lead.txt", b"l", {"n": 0})
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, [lead, steps[0], ("inserted", inserted, ()), *steps[1:]])
		self.assertEqual(counters,
			{"front": 1, "other": 1, "inserted": 1, "reads-table": 2, "reads-other": 1, "lead": 1})
		self.assertEqual((tree / "reads-table.txt").read_bytes(), b"12!")

	# ================
	# test_source_change_reruns_the_reader_and_changed_downstream_only
	# ================
	def test_source_change_reruns_the_reader_and_changed_downstream_only(self):
		counters: dict = {}
		source = Path(self.temp.name) / "sources"
		source.mkdir()
		(source / "s.txt").write_bytes(b"aa")

		def reader():
			counters["reader"] = counters.get("reader", 0) + 1
			data = (source / "s.txt").read_bytes()
			(self.variant / "extracted" / "out.txt").write_bytes(data.upper())
			return {"length": len(data)}

		def downstream():
			counters["downstream"] = counters.get("downstream", 0) + 1
			data = (self.variant / "extracted" / "out.txt").read_bytes()
			(self.variant / "extracted" / "d.txt").write_bytes(b"down:" + data)
			return {"echo": data.decode("ascii")}

		steps = [("reader", reader, ()), ("downstream", downstream, ())]
		roots = (source,)
		run_build(self.variant, steps, roots)
		# A change the reader's effect does not show: the reader reruns,
		# the downstream step replays.
		(source / "s.txt").write_bytes(b"AA")
		said = io.StringIO()
		with contextlib.redirect_stdout(said):
			run_build(self.variant, steps, roots)
		self.assertEqual(counters, {"reader": 2, "downstream": 1})
		# A rerun names the key part that moved, as --explain would.
		self.assertIn("step reader: stale: sources" + chr(10), said.getvalue())
		self.assertEqual((self.variant / "extracted" / "d.txt").read_bytes(), b"down:AA")
		# A change the effect does show: the downstream step reruns too.
		(source / "s.txt").write_bytes(b"bb")
		run_build(self.variant, steps, roots)
		self.assertEqual(counters, {"reader": 3, "downstream": 2})
		self.assertEqual((self.variant / "extracted" / "d.txt").read_bytes(), b"down:BB")

	# ================
	# rerun_counting_copies
	# ================
	def rerun_counting_copies(self, steps, roots) -> int:
		"""One more build of steps; how many files it copied (shutil.copy2)."""
		from variant import variant_files
		with mock.patch.object(variant_files.shutil, "copy2", wraps=variant_files.shutil.copy2) as copy:
			run_build(self.variant, steps, roots)
		return copy.call_count

	# ================
	# test_a_setting_change_reruns_only_steps_heard_reading_it
	#
	# One step reads a switch through build_env, the other reads none: a
	# flip reruns the reader alone, and a variable with no row reruns
	# nothing, though the step's code reads it raw.
	# ================
	def test_a_setting_change_reruns_only_steps_heard_reading_it(self):
		modules = Path(self.temp.name) / "stepmods"
		modules.mkdir()
		(modules / "flagged_step.py").write_text(
			"import os\nfrom core import build_env\n\nCALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'flagged.txt').write_bytes(b'f')\n"
			f"\treturn {{'on': build_env.switch({SWITCH_A!r}), 'raw': os.environ.get({UNROWED!r})}}\n",
			encoding="utf-8",
		)
		(modules / "plain_step.py").write_text(
			"CALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'plain.txt').write_bytes(b'p')\n"
			"\treturn {'on': False}\n",
			encoding="utf-8",
		)
		sys.path.insert(0, str(modules))
		try:
			flagged = importlib.import_module("flagged_step")
			plain = importlib.import_module("plain_step")
		finally:
			sys.path.remove(str(modules))
		steps = [
			("flagged", flagged.run, (self.variant,)),
			("plain", plain.run, (self.variant,)),
		]
		saved = {name: os.environ.pop(name, None) for name in (SWITCH_A, UNROWED)}
		try:
			run_build(self.variant, steps)
			os.environ[UNROWED] = "moved"
			run_build(self.variant, steps)
			self.assertEqual(flagged.CALLS["n"], 1)
			os.environ[SWITCH_A] = "off"
			run_build(self.variant, steps)
		finally:
			restore_environment(saved)
		self.assertEqual(flagged.CALLS["n"], 2)
		self.assertEqual(plain.CALLS["n"], 1)

	# ================
	# test_subprocess_script_change_reruns_only_its_step
	#
	# A step whose module names a Node script (the items importer runs
	# one) is keyed on that script and everything it imports: a change
	# in the script's own import reruns its step and no other.
	# ================
	def test_subprocess_script_change_reruns_only_its_step(self):
		repo = Path(self.temp.name) / "repo"
		scripts = repo / "scripts"
		scripts.mkdir(parents=True)
		(scripts / "stepmod.py").write_text(
			"CALLS = {'n': 0}\n"
			f"SCRIPT = \"worker{MJS}\"\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'scripted.txt').write_bytes(b's')\n"
			"\treturn {'script': SCRIPT}\n",
			encoding="utf-8",
		)
		(scripts / f"worker{MJS}").write_text(
			f"import {{ value }} from \"./helper{MJS}\";\nexport const seen = value;\n", encoding="utf-8"
		)
		(scripts / f"helper{MJS}").write_text("export const value = 1;\n", encoding="utf-8")
		sys.path.insert(0, str(scripts))
		try:
			stepmod = importlib.import_module("stepmod")
		finally:
			sys.path.remove(str(scripts))
		counters: dict = {}
		plain = self.write_step(counters, "plain", "plain.txt", b"p", {"p": 1})
		steps = [
			("scripted", stepmod.run, (self.variant,)),
			plain,
		]
		try:
			run_build(self.variant, steps, repository_root=repo)
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 1)
			(scripts / f"helper{MJS}").write_text("export const value = 2;\n", encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
		finally:
			sys.modules.pop("stepmod", None)
		self.assertEqual(stepmod.CALLS["n"], 2)
		self.assertEqual(counters, {"plain": 1})

	# ================
	# test_tampered_tree_is_repaired_by_replay
	# ================
	def test_tampered_tree_is_repaired_by_replay(self):
		counters: dict = {}
		steps = [
			self.write_step(counters, "writer", "x.txt", b"good", {"x": 1}),
			self.write_step(counters, "keeper", "sub/y.txt", b"keep", {"y": 2}),
		]
		run_build(self.variant, steps)
		tree = self.variant / "extracted"
		# A file replaced and a file removed behind the runner: both are
		# laid back from the store, and no step runs.
		(tree / "x.txt").unlink()
		(tree / "x.txt").write_bytes(b"evil!")
		(tree / "sub" / "y.txt").unlink()
		run_build(self.variant, steps)
		self.assertEqual(counters, {"writer": 1, "keeper": 1})
		self.assertEqual((tree / "x.txt").read_bytes(), b"good")
		self.assertEqual((tree / "sub" / "y.txt").read_bytes(), b"keep")

	# ================
	# test_a_tree_file_edited_in_place_reruns_its_step
	#
	# A blob is a link to the file it names, so an edit into the file's
	# bytes edits the blob too. The check finds both wrong, and the step
	# that made the file runs again: slower than a repair, never wrong.
	# ================
	def test_a_tree_file_edited_in_place_reruns_its_step(self):
		counters: dict = {}
		steps = [self.write_step(counters, "writer", "x.txt", b"good", {"x": 1})]
		run_build(self.variant, steps)
		(self.variant / "extracted" / "x.txt").write_bytes(b"evil!")
		run_build(self.variant, steps)
		self.assertEqual(counters, {"writer": 2})
		self.assertEqual((self.variant / "extracted" / "x.txt").read_bytes(), b"good")

	# ================
	# test_a_tampered_file_without_its_blob_reruns_its_step
	#
	# The tree check lays a changed file back from its blob; with the
	# blob gone it cannot, so the file's step runs again.
	# ================
	def test_a_tampered_file_without_its_blob_reruns_its_step(self):
		counters: dict = {}
		steps = [
			self.write_step(counters, "writer", "x.txt", b"good", {"x": 1}),
			self.write_step(counters, "keeper", "sub/y.txt", b"keep", {"y": 2}),
		]
		run_build(self.variant, steps)
		tree = self.variant / "extracted"
		(tree / "x.txt").write_bytes(b"evil!")
		sha = hashlib.sha256(b"good").hexdigest()
		variant_blobs.blob_path(self.variant, sha).unlink()
		run_build(self.variant, steps)
		self.assertEqual(counters, {"writer": 2, "keeper": 1})
		self.assertEqual((tree / "x.txt").read_bytes(), b"good")

	# ================
	# test_unrecordable_summary_runs_every_build
	# ================
	def test_unrecordable_summary_runs_every_build(self):
		counters: dict = {}

		def body():
			counters["loose"] = counters.get("loose", 0) + 1
			(self.variant / "extracted" / "z.txt").write_bytes(b"z")
			return {"ids": {1, 2}}

		steps = [("loose", body, ())]
		run_build(self.variant, steps)
		run_build(self.variant, steps)
		self.assertEqual(counters["loose"], 2)
		self.assertEqual((self.variant / "extracted" / "z.txt").read_bytes(), b"z")

	# ================
	# test_failing_step_leaves_no_journal
	# ================
	def test_failing_step_leaves_no_journal(self):
		def body():
			raise RuntimeError("boom")

		runner = variant_steps.Runner(self.variant, ())
		runner.register("bad", body)
		runner.load({"variant": str(self.variant)})
		runner.begin()
		with self.assertRaises(RuntimeError):
			runner.result(0)
		self.assertFalse(variant_journal.journal_path(self.variant).exists())

	# ================
	# test_a_failed_build_resumes_at_the_failed_step
	#
	# r205's variant root failed in its last step after 40 min and the next
	# build ran every step again: the journal was written only by finish.
	# Each step that ran is checkpointed, so the rerun replays the steps
	# before the failure, runs the failed one, and drops the file the
	# failed attempt left half written.
	# ================
	def test_a_failed_build_resumes_at_the_failed_step(self):
		counters: dict = {}
		one = self.write_step(counters, "one", "1.txt", b"1", {"n": 1})
		broken = {"on": True}

		def two_body():
			counters["two"] = counters.get("two", 0) + 1
			(self.variant / "extracted" / "half.txt").write_bytes(b"half")
			if broken["on"]:
				raise RuntimeError("boom")
			(self.variant / "extracted" / "2.txt").write_bytes(b"2")
			return {"n": 2}

		steps = [one, ("two", two_body, ())]
		with self.assertRaises(RuntimeError), contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertTrue(variant_journal.journal_path(self.variant).exists())
		broken["on"] = False
		output = io.StringIO()
		with contextlib.redirect_stdout(output):
			results = run_build(self.variant, steps)
		self.assertEqual(results, [{"n": 1}, {"n": 2}])
		self.assertEqual(counters, {"one": 1, "two": 2})
		self.assertIn("resuming after one", output.getvalue())
		self.assertEqual((self.variant / "extracted" / "2.txt").read_bytes(), b"2")
		# The rerun wrote half.txt again itself; the failed attempt's copy
		# was a stray the resume removed before it.
		self.assertEqual((self.variant / "extracted" / "half.txt").read_bytes(), b"half")
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 1, "two": 2})

	# ================
	# test_a_removed_step_is_undone_and_the_rest_kept
	#
	# A step list that drops its last step keeps the record of the ones
	# before it and takes the dropped step's files back. It used to start
	# the record over (#3993), which made every step list change a whole
	# rebuild (#4337).
	# ================
	def test_a_removed_step_is_undone_and_the_rest_kept(self):
		counters: dict = {}
		one = self.write_step(counters, "one", "1.txt", b"1", {"n": 1})
		two = self.write_step(counters, "two", "2.txt", b"2", {"n": 2})
		run_build(self.variant, [one, two])
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, [one])
		self.assertEqual(counters["one"], 1)
		self.assertFalse((self.variant / "extracted" / "2.txt").exists())
		self.assertEqual((self.variant / "extracted" / "1.txt").read_bytes(), b"1")

	# ================
	# load_module
	#
	# A fresh import of one scratch module from a folder.
	# ================
	def load_module(self, folder: Path, name: str):
		sys.modules.pop(name, None)
		sys.path.insert(0, str(folder))
		try:
			return importlib.import_module(name)
		finally:
			sys.path.remove(str(folder))

	# ================
	# write_repository
	#
	# A scratch checkout holding one step module: run() writes a file and
	# calls helper.used(); rare() imports a module only it names, and the
	# step never calls it.
	# ================
	def write_repository(self, root: Path, used="1", rare="1"):
		scripts = root / "scripts"
		scripts.mkdir(parents=True, exist_ok=True)
		(scripts / "stepmod.py").write_text(
			"import helper\n\nCALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'step.txt').write_text(str(helper.used()))\n"
			"\treturn {'n': 1}\n\n\n"
			"def rare():\n"
			"\timport rarely\n"
			"\treturn rarely.VALUE\n",
			encoding="utf-8",
		)
		(scripts / "helper.py").write_text(f"def used():\n\treturn {used}\n", encoding="utf-8")
		(scripts / "rarely.py").write_text(f"VALUE = {rare}\n", encoding="utf-8")
		return scripts

	# ================
	# test_a_fresh_checkout_at_another_path_replays
	#
	# Every release builds from a new freeze checkout (rel-<sha>): the
	# journal names code by checkout-relative path, so the same code at
	# another path is the same key. Keyed by absolute path, r204i reran
	# every step (#4251).
	# ================
	def test_a_fresh_checkout_at_another_path_replays(self):
		first = Path(self.temp.name) / "rel-a"
		stepmod = self.load_module(self.write_repository(first), "stepmod")
		run_build(self.variant, [("step", stepmod.run, (self.variant,))], repository_root=first)
		second = Path(self.temp.name) / "rel-b"
		first.rename(second)
		forget_modules("helper", "rarely")
		stepmod = self.load_module(second / "scripts", "stepmod")
		try:
			run_build(self.variant, [("step", stepmod.run, (self.variant,))], repository_root=second)
		finally:
			forget_modules("stepmod", "helper", "rarely")
		self.assertEqual(stepmod.CALLS["n"], 0)

	# ================
	# test_a_journal_for_other_arguments_names_the_move
	#
	# #5187: a journal recorded under one native root, loaded under
	# another, is not "no journal": load names the move, old and new,
	# and touches neither the tree nor the journal - the driver
	# refuses on moved_arguments instead of clearing a finished tree.
	# The same arguments again load whole, with nothing moved.
	# ================
	def test_a_journal_for_other_arguments_names_the_move(self):
		counters: dict = {}
		step = self.write_step(counters, "first", "first.txt", b"one", {"n": 1})
		native_was = Path(self.temp.name) / "native-a" / "extracted"
		native_now = Path(self.temp.name) / "native-b" / "extracted"

		def build(native):
			(self.variant / "extracted").mkdir(parents=True, exist_ok=True)
			runner = variant_steps.Runner(self.variant, ())
			runner.register(*step)
			runner.load({"native": str(native), "variant": str(self.variant)})
			runner.begin()
			runner.result(0)
			runner.finish()

		build(native_was)
		journal = variant_steps.journal_path(self.variant).read_bytes()

		again = variant_steps.Runner(self.variant, ())
		again.register(*step)
		self.assertFalse(again.load({"native": str(native_now), "variant": str(self.variant)}))
		self.assertEqual(
			again.moved_arguments,
			[("native", str(native_was.resolve()), str(native_now.resolve()))],
		)
		self.assertEqual((self.variant / "extracted" / "first.txt").read_bytes(), b"one")
		self.assertEqual(variant_steps.journal_path(self.variant).read_bytes(), journal)

		same = variant_steps.Runner(self.variant, ())
		same.register(*step)
		self.assertTrue(same.load({"native": str(native_was), "variant": str(self.variant)}))
		self.assertEqual(same.moved_arguments, [])

	# ================
	# test_the_client_root_loads_a_journal_of_its_extraction
	#
	# #5593 moved the native argument from the client's extraction
	# (<root>/extracted) to the client root its archives sit in. A journal
	# recorded at the extraction, loaded with that root, is the same
	# client: it loads, nothing moved, so a variant built before #5593
	# is not refused on the release road, which has no --force. Another
	# client's root still names the move.
	# ================
	def test_the_client_root_loads_a_journal_of_its_extraction(self):
		counters: dict = {}
		step = self.write_step(counters, "first", "first.txt", b"one", {"n": 1})
		root = Path(self.temp.name) / "native-a"
		(self.variant / "extracted").mkdir(parents=True, exist_ok=True)
		runner = variant_steps.Runner(self.variant, ())
		runner.register(*step)
		runner.load({"native": str((root / "extracted").resolve()), "variant": str(self.variant)})
		runner.begin()
		runner.result(0)
		runner.finish()

		same = variant_steps.Runner(self.variant, ())
		same.register(*step)
		self.assertTrue(same.load({"native": str(root.resolve()), "variant": str(self.variant)}))
		self.assertEqual(same.moved_arguments, [])
		# The first build under the root journals the root: the next load
		# needs no remap, so the equivalence retires with the old journals.
		same.begin()
		same.result(0)
		same.finish()
		after = variant_steps.Runner(self.variant, ())
		after.register(*step)
		self.assertTrue(after.load({"native": str(root.resolve()), "variant": str(self.variant)}))
		recorded = variant_steps.state_document.read_document(variant_steps.journal_path(self.variant),
			variant_steps.JOURNAL_FORMAT, variant_steps.JOURNAL_FIELD, variant_steps.JOURNAL_VERSION)["arguments"]
		self.assertEqual(variant_steps.variant_stamp.located_path(recorded["native"], self.variant).resolve(), root.resolve())

		other = Path(self.temp.name) / "native-b"
		moved = variant_steps.Runner(self.variant, ())
		moved.register(*step)
		self.assertFalse(moved.load({"native": str(other.resolve()), "variant": str(self.variant)}))
		self.assertEqual(
			moved.moved_arguments,
			[("native", str(root.resolve()), str(other.resolve()))],
		)

	# ================
	# test_only_code_the_step_ran_keys_it
	#
	# A module only an uncalled function imports is not the step's code;
	# the helper it called is. The static closure took both, and with them
	# most of the build (#4251).
	# ================
	def test_only_code_the_step_ran_keys_it(self):
		repo = Path(self.temp.name) / "repo"
		scripts = self.write_repository(repo)
		stepmod = self.load_module(scripts, "stepmod")
		steps = [("step", stepmod.run, (self.variant,))]
		try:
			run_build(self.variant, steps, repository_root=repo)
			(scripts / "rarely.py").write_text("VALUE = 2\n", encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 1)
			(scripts / "helper.py").write_text("def used():\n\treturn 2\n", encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 2)
		finally:
			forget_modules("stepmod", "helper", "rarely")

	# ================
	# test_explain_writes_nothing
	#
	# explain is a dry run another build's staging can be asked for
	# (#5204 item 12): judging a step whose code changed parses fresh code
	# digests, and none of them, nor any other file, may be written.
	# ================
	def test_explain_writes_nothing(self):
		repo = Path(self.temp.name) / "repo"
		scripts = self.write_repository(repo)
		stepmod = self.load_module(scripts, "stepmod")

		def tree():
			return {
				str(path.relative_to(self.variant)): path.read_bytes()
				for path in sorted(self.variant.rglob("*")) if path.is_file()
			}

		try:
			run_build(self.variant, [("step", stepmod.run, (self.variant,))], repository_root=repo)
			(scripts / "helper.py").write_text("def used():\n\treturn 4\n", encoding="utf-8")
			before = tree()
			runner = variant_steps.Runner(self.variant, (), repository_root=repo)
			runner.register("step", stepmod.run, (self.variant,))
			runner.load({"variant": str(self.variant)})
			[(name, verdict)] = runner.explain()
			self.assertEqual(name, "step")
			self.assertTrue(verdict.startswith("stale: code"), verdict)
			self.assertEqual(tree(), before)
		finally:
			for name in ("stepmod", "helper", "rarely"):
				sys.modules.pop(name, None)

	# ================
	# test_explain_names_the_part_that_moved
	#
	# The seconds-long smoke for a code change: no build, the journal
	# untouched, and the verdict names the moved key part.
	# ================
	def test_explain_names_the_part_that_moved(self):
		repo = Path(self.temp.name) / "repo"
		scripts = self.write_repository(repo)
		stepmod = self.load_module(scripts, "stepmod")

		def explain():
			runner = variant_steps.Runner(self.variant, (), repository_root=repo)
			runner.register("step", stepmod.run, (self.variant,))
			runner.load({"variant": str(self.variant)})
			return runner.explain()

		try:
			self.assertEqual(explain(), [("step", "no usable journal: every step runs")])
			run_build(self.variant, [("step", stepmod.run, (self.variant,))], repository_root=repo)
			journal = variant_journal.journal_path(self.variant).read_bytes()
			self.assertEqual(explain(), [("step", "current")])
			(scripts / "helper.py").write_text("def used():\n\treturn 3\n", encoding="utf-8")
			# The part, and inside it the component: which file, not only "code".
			self.assertEqual(explain(), [("step", "stale: code [file scripts/helper.py: content]")])
			self.assertEqual(stepmod.CALLS["n"], 1)
			self.assertEqual(variant_journal.journal_path(self.variant).read_bytes(), journal)
			# The dry run writes no log (#5204 item 12); the build that reruns
			# the step puts every stale verdict on record, a line a component.
			log = variant_journal.journal_path(self.variant).parent / variant_keys.STALE_LOG_NAME
			self.assertFalse(log.exists())
			run_build(self.variant, [("step", stepmod.run, (self.variant,))], repository_root=repo)
			self.assertRegex(log.read_text(encoding="utf-8"), r"step step: stale: code\n\S+ step step:   file scripts/helper\.py: content\n")
		finally:
			forget_modules("stepmod", "helper", "rarely")

	# ================
	# test_a_comment_and_a_body_that_never_ran_are_not_code
	#
	# The step runs stepmod.run and helper.used and reads table.X, which
	# stepmod imports at module level. A comment in the step's own module,
	# or a new body for table.unused (which never ran), keeps it current;
	# table's constant and helper's body are its code. Keyed by bytes, a
	# one-comment edit to alexandria_npcs.py made 22 of 28 steps stale
	# (#4251).
	# ================
	def test_a_comment_and_a_body_that_never_ran_are_not_code(self):
		repo = Path(self.temp.name) / "repo"
		scripts = repo / "scripts"
		scripts.mkdir(parents=True)
		(scripts / "stepmod.py").write_text(
			"import helper\nimport table\n\nCALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'step.txt').write_text(str(helper.used() + table.X))\n"
			"\treturn {'n': 1}\n",
			encoding="utf-8",
		)
		(scripts / "helper.py").write_text("def used():\n\treturn 1\n", encoding="utf-8")
		(scripts / "table.py").write_text("X = 1\n\n\ndef unused():\n\treturn 1\n", encoding="utf-8")
		stepmod = self.load_module(scripts, "stepmod")
		steps = [("step", stepmod.run, (self.variant,))]

		def edit(name, text):
			(scripts / name).write_text(text, encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			return stepmod.CALLS["n"]

		try:
			run_build(self.variant, steps, repository_root=repo)
			source = (scripts / "stepmod.py").read_text(encoding="utf-8")
			self.assertEqual(edit("stepmod.py", source + "\n# a note, not code\n"), 1)
			self.assertEqual(edit("table.py", "X = 1\n\n\ndef unused():\n\treturn 2\n"), 1)
			self.assertEqual(edit("table.py", "X = 2\n\n\ndef unused():\n\treturn 2\n"), 2)
			self.assertEqual(edit("helper.py", "def used():\n\treturn 3\n"), 3)
		finally:
			forget_modules("stepmod", "helper", "table")

	# ================
	# test_a_sibling_function_the_step_never_called_is_not_code
	#
	# shared.py is a helper module many steps call into: this step calls
	# shared.used and Table.read, never shared.other or Table.write. Keyed
	# whole, an edit to either sibling made every step that called any
	# shared helper stale: r204n reran 23 of 28 steps for 1850 s (#4337).
	# The functions that started are the step's code, and nothing else in
	# a file that ran.
	# ================
	# test_a_setting_in_code_the_step_never_ran_is_not_its_setting
	#
	# A module reads SWITCH_A in a function the step never calls and
	# SWITCH_B in one it does: only SWITCH_B was heard, so only it reruns
	# the step.
	# ================
	def test_a_setting_in_code_the_step_never_ran_is_not_its_setting(self):
		repo = Path(self.temp.name) / "repo"
		scripts = repo / "scripts"
		scripts.mkdir(parents=True)
		(scripts / "flagmod.py").write_text(
			"from core import build_env\n\nCALLS = {'n': 0}\n\n\n"
			f"def unused():\n\treturn build_env.switch({SWITCH_A!r})\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			f"\t(out / 'f.txt').write_text(str(build_env.switch({SWITCH_B!r})))\n"
			"\treturn {'n': 1}\n",
			encoding="utf-8",
		)
		flagmod = self.load_module(scripts, "flagmod")
		steps = [("step", flagmod.run, (self.variant,))]
		saved = {name: os.environ.pop(name, None) for name in (SWITCH_A, SWITCH_B)}
		try:
			run_build(self.variant, steps, repository_root=repo)
			os.environ[SWITCH_A] = "off"
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(flagmod.CALLS["n"], 1)
			os.environ[SWITCH_B] = "on"
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(flagmod.CALLS["n"], 2)
		finally:
			sys.modules.pop("flagmod", None)
			restore_environment(saved)

	# ================
	def test_a_sibling_function_the_step_never_called_is_not_code(self):
		repo = Path(self.temp.name) / "repo"
		scripts = repo / "scripts"
		scripts.mkdir(parents=True)
		(scripts / "stepmod.py").write_text(
			"import shared\n\nCALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'step.txt').write_text(str(shared.used() + shared.Table().read()))\n"
			"\treturn {'n': 1}\n",
			encoding="utf-8",
		)

		def shared(used=1, other=1, read=1, write=1):
			return (
				f"def used():\n\treturn {used}\n\n\n"
				f"def other():\n\treturn {other}\n\n\n"
				f"class Table:\n"
				f"\tdef read(self):\n\t\treturn {read}\n\n"
				f"\tdef write(self):\n\t\treturn {write}\n"
			)

		(scripts / "shared.py").write_text(shared(), encoding="utf-8")
		stepmod = self.load_module(scripts, "stepmod")
		steps = [("step", stepmod.run, (self.variant,))]

		def edit(**values):
			(scripts / "shared.py").write_text(shared(**values), encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			return stepmod.CALLS["n"]

		try:
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(edit(other=2), 1)
			self.assertEqual(edit(other=2, write=2), 1)
			self.assertEqual(edit(other=2, write=2, read=2), 2)
			self.assertEqual(edit(other=2, write=2, read=2, used=2), 3)
		finally:
			forget_modules("stepmod", "shared")

	# ================
	# test_a_new_function_nothing_reaches_is_not_code
	#
	# #4944 added character_model_seeds to cap110_item_import.py, a module
	# 22 variant steps run, and no step calls it; its signature alone made
	# all 22 stale on the way to the next release (#4337). A new def the
	# step never started keys as nothing, in a module it ran and in one it
	# only imported. One a decorator registers, or one a module-level
	# table names, is reached without a call site the step's code shows,
	# and stays its code.
	# ================
	def test_a_new_function_nothing_reaches_is_not_code(self):
		repo = Path(self.temp.name) / "repo"
		scripts = repo / "scripts"
		scripts.mkdir(parents=True)
		(scripts / "stepmod.py").write_text(
			"import shared\nimport table\n\nCALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'step.txt').write_text(str(shared.used() + table.X + len(shared.HANDLERS)))\n"
			"\treturn {'n': 1}\n",
			encoding="utf-8",
		)
		base = "HANDLERS = []\n\n\ndef register(f):\n\tHANDLERS.append(f)\n\treturn f\n\n\ndef used():\n\treturn 1\n"
		(scripts / "shared.py").write_text(base, encoding="utf-8")
		(scripts / "table.py").write_text("X = 1\n", encoding="utf-8")
		stepmod = self.load_module(scripts, "stepmod")
		steps = [("step", stepmod.run, (self.variant,))]

		def edit(name, text):
			(scripts / name).write_text(text, encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			return stepmod.CALLS["n"]

		try:
			run_build(self.variant, steps, repository_root=repo)
			# A new helper in a module the step ran, and in one it imported.
			self.assertEqual(edit("shared.py", base + "\n\ndef seeds(rows, column='x'):\n\treturn rows\n"), 1)
			self.assertEqual(edit("table.py", "X = 1\n\n\ndef added():\n\treturn 2\n"), 1)
			# Registered by a decorator at import: reached, so code.
			self.assertEqual(edit("shared.py", base + "\n\n@register\ndef hook():\n\treturn 1\n"), 2)
			# Named by a module-level table: reached, so code.
			self.assertEqual(edit("shared.py", base + "\n\ndef late():\n\treturn 1\n\n\nTABLE = [late]\n"), 3)
		finally:
			forget_modules("stepmod", "shared", "table")

	# ================
	# test_a_refreshed_pin_reruns_only_the_steps_whose_answers_moved
	#
	# Every release refreshes the published-identity pin with the ids it
	# shipped; keyed by the pin's bytes, that reran 27 of 52 variant
	# steps on every release (#4337). A step keys by the answers it used:
	# one that keeps its ids stays current when another code is pinned,
	# one that hands out a fresh id reruns when the top id moves, one
	# that iterated the whole pin reruns on any change, and pinning a
	# code a step stages reruns that step.
	# The pin is one of the build's source roots, so a step that read it
	# answers only by those answers, not by the root's bytes.
	# ================
	def test_a_refreshed_pin_reruns_only_the_steps_whose_answers_moved(self):
		pin = Path(self.temp.name) / "pin.json"
		counters: dict = {}

		def write_pin(items):
			pin.write_text(json.dumps({"format": published_ids.PIN_FORMAT, "items": items}), encoding="utf-8")

		def step(name, compute):
			def body():
				counters[name] = counters.get(name, 0) + 1
				out = self.variant / "extracted" / f"{name}.txt"
				out.parent.mkdir(parents=True, exist_ok=True)
				out.write_text(json.dumps(compute(), sort_keys=True), encoding="utf-8")
				return {"n": 1}

			return (name, body, ())

		steps = [
			step("kept", lambda: published_ids.allocate(published_ids.OBJECTS, set(), ["A", "C"], {"C": 50})),
			step("fresh", lambda: published_ids.allocate(published_ids.OBJECTS, {1}, ["E"], {})),
			step("whole", lambda: len(published_ids.published(published_ids.OBJECTS))),
		]

		def build(items):
			write_pin(items)
			# A source root, as the build names it (variant_stamp.named_sources).
			run_build(self.variant, steps, roots=(pin,))
			return counters["kept"], counters["fresh"], counters["whole"]

		def written(name):
			return json.loads((self.variant / "extracted" / f"{name}.txt").read_text(encoding="utf-8"))

		with mock.patch.dict(os.environ, {published_ids.PIN_VARIABLE: str(pin)}):
			self.assertEqual(build({"A": 100, "B": 101}), (1, 1, 1))
			self.assertEqual(written("fresh"), {"E": 102})
			# A release shipped D under the top id: only the whole reader reruns.
			self.assertEqual(build({"A": 100, "B": 101, "D": 90}), (1, 1, 2))
			# One above it moves the top id the fresh step numbered from.
			self.assertEqual(build({"A": 100, "B": 101, "D": 90, "F": 300}), (1, 2, 3))
			self.assertEqual(written("fresh"), {"E": 301})
			# C, which the kept step stages, is now pinned at another id.
			self.assertEqual(build({"A": 100, "B": 101, "D": 90, "F": 300, "C": 60}), (2, 2, 4))
			self.assertEqual(written("kept"), {"A": 100, "C": 60})

	# ================
	# test_a_new_settings_row_reruns_no_step
	#
	# A step reads the settings table through build_env (run_rows). Keyed
	# by the table's bytes, one new row reran every variant step on the
	# 2026-12-04 release; the rows a step reads key by their answers.
	# ================
	def test_a_new_settings_row_reruns_no_step(self):
		repo = Path(self.temp.name) / "repo"
		table = repo / "scripts" / "data" / "build-settings.json"
		table.parent.mkdir(parents=True)
		counters = {"n": 0}

		def body():
			counters["n"] += 1
			build_env.run_rows()
			out = self.variant / "extracted" / "step.txt"
			out.parent.mkdir(parents=True, exist_ok=True)
			out.write_text("same", encoding="utf-8")
			return {"n": 1}

		document = json.loads(build_env.BUILD_ROWS.read_text(encoding="utf-8"))

		def build(run):
			table.write_text(json.dumps({**document, build_env.RUN_BLOCK: {**document[build_env.RUN_BLOCK], **run}}), encoding="utf-8")
			run_build(self.variant, [("step", body, ())], repository_root=repo)
			return counters["n"]

		with mock.patch.object(build_env, "BUILD_ROWS", table):
			self.assertEqual(build({}), 1)
			self.assertEqual(build({"SRO_NEW_KNOB": "steers how the build runs"}), 1)

	# ================
	# test_a_node_declaration_the_step_never_reaches_is_not_code
	#
	# The step's Python names tool.mjs, which calls one helper of
	# world.mjs. #4596 added a constant and two helpers to the world
	# modules for the outdoor key; keyed whole, that re-ran 17 variant
	# steps whose scripts never call them (r204n, #4337). What the step
	# can reach is its code (scriptReach.mjs): an unreached addition
	# leaves it current, an edit to the helper it calls does not.
	# ================
	def test_a_node_declaration_the_step_never_reaches_is_not_code(self):
		# Assembled, so this file names no script the real closure walk
		# would have to resolve.
		suffix = ".mjs"
		TOOL_SCRIPT, WORLD_SCRIPT = "tool" + suffix, "world" + suffix
		repo = Path(self.temp.name) / "repo"
		scripts = repo / "scripts"
		scripts.mkdir(parents=True)
		(scripts / "stepmod.py").write_text(
			"CALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\tCALLS['n'] += 1\n"
			f"\ttool = '{TOOL_SCRIPT}'\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'step.txt').write_text(tool)\n"
			"\treturn {'n': 1}\n",
			encoding="utf-8",
		)
		(scripts / TOOL_SCRIPT).write_text(
			f'import {{ used }} from "./{WORLD_SCRIPT}";\nconsole.log( used() );\n', encoding="utf-8"
		)
		world = "export function used() {\n\treturn 1;\n}\n"
		(scripts / WORLD_SCRIPT).write_text(world, encoding="utf-8")
		stepmod = self.load_module(scripts, "stepmod")
		steps = [("step", stepmod.run, (self.variant,))]

		def edit(text):
			(scripts / WORLD_SCRIPT).write_text(text, encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			return stepmod.CALLS["n"]

		try:
			run_build(self.variant, steps, repository_root=repo)
			grown = world + "export const OUTDOOR_WORLD_AREA = 'outdoor';\nexport function more() {\n\treturn 2;\n}\n"
			self.assertEqual(edit(grown), 1)
			self.assertEqual(edit(grown.replace("return 1", "return 3")), 2)
		finally:
			sys.modules.pop("stepmod", None)

	# ================
	# test_a_journal_without_functions_keys_its_ran_files_whole
	#
	# A journal written before the functions were kept (the recorder
	# below drops them) replays on unchanged code, so the upgrade itself
	# reruns nothing, and keys each file its step ran whole, as it was
	# keyed then: a new function beside the one that ran makes it stale.
	# ================
	def test_a_journal_without_functions_keys_its_ran_files_whole(self):
		repo = Path(self.temp.name) / "repo"
		scripts = self.write_repository(repo)
		stepmod = self.load_module(scripts, "stepmod")
		steps = [("step", stepmod.run, (self.variant,))]
		classify = variant_keys.StepKeys.classify_reads

		def without_functions(runner, reads, code=(), imported=(), functions=None):
			recorded = classify(runner, reads, code, imported, functions)
			recorded.pop("functions")
			return recorded

		patched = mock.patch.object(variant_keys.StepKeys, "classify_reads", without_functions)
		try:
			patched.start()
			run_build(self.variant, steps, repository_root=repo)
			patched.stop()
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 1)
			helper = (scripts / "helper.py").read_text(encoding="utf-8")
			(scripts / "helper.py").write_text(helper + "\n\ndef added():\n\treturn 1\n", encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 2)
		finally:
			forget_modules("stepmod", "helper", "rarely")

	# ================
	# test_a_summary_keyed_by_numbers_replays
	#
	# The skill import's summary counts by mastery id: an int-keyed dict
	# json writes but the journal refused, so the step reran on every
	# build without a word (#4251). It replays now, with its keys intact.
	# ================
	def test_a_summary_keyed_by_numbers_replays(self):
		counters: dict = {}
		summary = {"masteries": {257: 3, 258: 1}, "pairs": (1, 2), "named": {"@bytes": "a key, not a blob"}}
		step = self.write_step(counters, "skills", "skills.txt", b"s", summary)
		first = run_build(self.variant, [step])
		second = run_build(self.variant, [step])
		self.assertEqual(counters["skills"], 1)
		self.assertEqual(first, [summary])
		self.assertEqual(second, [summary])

	# ================
	# test_an_argument_from_an_earlier_result_keys_its_step
	#
	# The map step takes the gates' text: a different value reruns it, the
	# same value replays it, and a step taking nothing is left alone.
	# ================
	def test_an_argument_from_an_earlier_result_keys_its_step(self):
		counters: dict = {}

		# The source writes nothing, so the tree state after it never moves:
		# only its result tells the taker its input changed.
		def source(text):
			counters["source"] = counters.get("source", 0) + 1
			return {"text": text.upper()}

		def taker(text):
			counters["taker"] = counters.get("taker", 0) + 1
			(self.variant / "extracted" / "taken.txt").write_bytes(text.encode("ascii"))
			return {"length": len(text)}

		def build(given):
			(self.variant / "extracted").mkdir(parents=True, exist_ok=True)
			got: dict = {}
			runner = variant_steps.Runner(self.variant, ())
			runner.register("source", source, (given,))
			runner.register("taker", taker, later=lambda: (got["source"]["text"],))
			runner.load({"variant": str(self.variant)})
			runner.begin()
			got["source"] = runner.result(0)
			got["taker"] = runner.result(1)
			runner.finish()

		build("one")
		build("one")
		self.assertEqual(counters, {"source": 1, "taker": 1})
		# The source reruns on its own argument and returns the same result:
		# the taker replays.
		build("ONE")
		self.assertEqual(counters, {"source": 2, "taker": 1})
		# Its result moves: the taker reruns.
		build("two")
		self.assertEqual(counters, {"source": 3, "taker": 2})
		self.assertEqual((self.variant / "extracted" / "taken.txt").read_bytes(), b"TWO")

	# ================
	# test_an_argument_keys_its_step_by_value
	#
	# A flag the builder reads and passes in (the shops' port_stock) keys
	# the step it is passed to.
	# ================
	def test_an_argument_keys_its_step_by_value(self):
		counters: dict = {}

		def stock(port_stock):
			counters["stock"] = counters.get("stock", 0) + 1
			(self.variant / "extracted" / "stock.txt").write_text(str(port_stock))
			return {"port": port_stock}

		run_build(self.variant, [("stock", stock, (False,))])
		run_build(self.variant, [("stock", stock, (False,))])
		run_build(self.variant, [("stock", stock, (True,))])
		self.assertEqual(counters, {"stock": 2})
		with self.assertRaises(variant_codec.Unrecordable):
			variant_steps.Runner(self.variant, ()).register("bad", stock, (object(),))


# ================
# SettleReports
#
# What each build's finish handed the ledger: the runner's settle is
# wrapped to record its changed paths (None for a whole-tree settle), and
# the real settle runs, so the ledger the next build reads is the one a
# real build leaves.
# ================
class SettleReports(unittest.TestCase):

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		self.variant = Path(self.temp.name) / "variant"
		self.tree = self.variant / "extracted"
		self.reports = []
		real = variant_settle.settle

		def recorded(variant_root, jobs=8, changed=None):
			self.reports.append(None if changed is None else sorted(changed))
			return real(variant_root, jobs, changed=changed)

		self.real = real
		variant_settle.settle = recorded

	def tearDown(self):
		variant_settle.settle = self.real
		self.temp.cleanup()

	def writer(self, name, filename):
		def body(data):
			target = self.tree / filename
			target.parent.mkdir(parents=True, exist_ok=True)
			target.write_bytes(data)
			return {"n": len(data)}
		return (name, body)

	def build(self, steps):
		run_build(self.variant, steps)
		self.assertIsNone(variant_settle.ledger_difference(self.variant), "the ledger matches the tree byte for byte")
		return self.reports[-1]

	def test_the_ledger_hears_every_path_each_build_moved(self):
		one, two = self.writer("one", "a/one.txt"), self.writer("two", "b/two.txt")
		self.assertIsNone(self.build([(*one, (b"1",)), (*two, (b"2",))]), "a fresh build settles the whole tree")
		self.assertEqual(self.build([(*one, (b"1",)), (*two, (b"2",))]), [], "an unchanged build moved nothing")
		# Step two's input moves: it is rolled back and runs again.
		self.assertEqual(self.build([(*one, (b"1",)), (*two, (b"22",))]), ["extracted/b/two.txt"])
		# Step one's input moves: one reruns, two is rolled back and replays.
		self.assertEqual(self.build([(*one, (b"11",)), (*two, (b"22",))]),
			["extracted/a/one.txt", "extracted/b/two.txt"])
		# A file replaced behind the runner is laid back from its blob (repair).
		(self.tree / "a" / "one.txt").unlink()
		(self.tree / "a" / "one.txt").write_bytes(b"evil")
		self.assertEqual(self.build([(*one, (b"11",)), (*two, (b"22",))]), ["extracted/a/one.txt"])
		self.assertEqual((self.tree / "a" / "one.txt").read_bytes(), b"11")

	def test_an_interrupted_step_commits_nothing_and_its_leftovers_are_reported(self):
		one = self.writer("one", "a/one.txt")
		self.build([(*one, (b"1",))])
		broken = {"on": True}

		def flaky():
			(self.tree / "c" / "half.txt").parent.mkdir(parents=True, exist_ok=True)
			(self.tree / "c" / "half.txt").write_bytes(b"half")
			if broken["on"]:
				raise RuntimeError("killed")
			(self.tree / "c" / "whole.txt").write_bytes(b"whole")
			return {"ok": True}

		reports = len(self.reports)
		with self.assertRaises(RuntimeError):
			run_build(self.variant, [(*one, (b"1",)), ("flaky", flaky, ())])
		self.assertEqual(len(self.reports), reports, "a failed build settles nothing")
		broken["on"] = False
		self.assertEqual(self.build([(*one, (b"1",)), ("flaky", flaky, ())]),
			["extracted/c/half.txt", "extracted/c/whole.txt"])

	def test_a_corrupt_blob_never_lays_a_file_back(self):
		counters = {}

		def one(data):
			counters["one"] = counters.get("one", 0) + 1
			(self.tree / "a").mkdir(parents=True, exist_ok=True)
			(self.tree / "a" / "one.txt").write_bytes(data)
			return {"n": 1}

		self.build([("one", one, (b"good",))])
		blob = variant_blobs.blob_path(self.variant, hashlib.sha256(b"good").hexdigest())
		blob.write_bytes(b"rot!")
		(self.tree / "a" / "one.txt").write_bytes(b"evil")
		self.build([("one", one, (b"good",))])
		self.assertEqual((self.tree / "a" / "one.txt").read_bytes(), b"good", "the step ran again")
		self.assertEqual(counters["one"], 2)

	def test_a_shared_blob_is_hashed_not_taken_from_the_identity_cache(self):
		self.tree.mkdir(parents=True, exist_ok=True)
		sha = variant_blobs.store_blob_bytes(self.variant, b"good")
		blob = variant_blobs.blob_path(self.variant, sha)
		os.link(blob, self.tree / "other-name.bin")
		self.assertTrue(variant_blobs.blob_intact(self.variant, sha))
		before = blob.stat()
		# A write through the other name, its size and time put back: the
		# identity cache still holds "good".
		with open(self.tree / "other-name.bin", "r+b") as handle:
			handle.write(b"evil")
		os.utime(blob, ns=(before.st_atime_ns, before.st_mtime_ns))
		self.assertFalse(variant_blobs.blob_intact(self.variant, sha))
		self.assertFalse(blob.exists(), "the corrupt blob left the store")

	def test_a_shared_file_is_never_written_in_place(self):
		outside = Path(self.temp.name) / "native.txt"
		outside.write_bytes(b"native")

		def link():
			(self.tree / "a").mkdir(parents=True, exist_ok=True)
			os.link(outside, self.tree / "a" / "linked.txt")
			return {"n": 1}

		def rewrite():
			with open(self.tree / "a" / "linked.txt", "r+b") as handle:
				handle.write(b"N")
			return {"n": 2}

		with self.assertRaisesRegex(PermissionError, "refused an in-place write"):
			run_build(self.variant, [("link", link, ()), ("rewrite", rewrite, ())])
		self.assertEqual(outside.read_bytes(), b"native", "the shared bytes were never written")
		self.assertEqual((self.tree / "a" / "linked.txt").read_bytes(), b"native")

	def test_a_shared_file_replaced_atomically_keeps_the_other_name(self):
		outside = Path(self.temp.name) / "native.txt"
		outside.write_bytes(b"native")

		def link():
			(self.tree / "a").mkdir(parents=True, exist_ok=True)
			os.link(outside, self.tree / "a" / "linked.txt")
			return {"n": 1}

		def replace():
			write_atomically(self.tree / "a" / "linked.txt", b"rewritten")
			return {"n": 2}

		self.build([("link", link, ()), ("replace", replace, ())])
		self.assertEqual(outside.read_bytes(), b"native")
		self.assertEqual((self.tree / "a" / "linked.txt").read_bytes(), b"rewritten")

	def test_a_slow_record_names_its_parts_and_a_fast_one_says_nothing(self):
		# 2026-12-03: one step spent 114 s after its "importer, effect"
		# line with no word of where (#5204).
		runner = variant_steps.Runner(Path(self.enterContext(tempfile.TemporaryDirectory())), [])
		said = io.StringIO()
		with contextlib.redirect_stdout(said):
			runner.record_seconds = {"reads": 0.3, "key": 2.0}
			runner.say_record("later-magicPop", 0.5)
			runner.record_seconds = {"reads": 0.1, "key": 0.2}
			runner.say_record("titles", 0.1)
		self.assertEqual(said.getvalue(), "step later-magicPop: record 2.8 s (reads 0.3 s, key 2.0 s, journal 0.5 s)\n")

	def test_a_lap_keeps_the_time_since_the_last_one(self):
		clock, seconds = [10.0], {}
		with mock.patch.object(variant_steps.time, "perf_counter", side_effect=[12.5, 13.0]):
			variant_steps.lap(clock, seconds, "journal")
			variant_steps.lap(clock, seconds, "settle")
		self.assertEqual(seconds, {"journal": 2.5, "settle": 0.5})


if __name__ == "__main__":
	unittest.main()
