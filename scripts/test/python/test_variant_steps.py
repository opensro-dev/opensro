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
breaking it; a build that dies leaves no journal behind.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import contextlib
import importlib
import io
import os
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

import variant_settle
import variant_steps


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


# The steps the process-kill test's child and parent both build: one
# module, so their code keys agree. Every run is logged to runs.txt in
# KILL_WORK; with KILL_HANG set the third step clobbers a committed file,
# half writes its own, signals and hangs until it is killed.
KILL_STEPS = '''
import os, time
from pathlib import Path

WORK = Path(os.environ["KILL_WORK"])
VARIANT = WORK / "variant"


def log(word):
	with open(WORK / "runs.txt", "a", encoding="utf-8") as handle:
		handle.write(word + "\\n")


def one():
	log("one")
	(VARIANT / "extracted" / "1.txt").write_bytes(b"1")
	return {"n": 1}


def two():
	log("two")
	(VARIANT / "extracted" / "1.txt").write_bytes(b"1 from two")
	(VARIANT / "extracted" / "2.txt").write_bytes(b"2")
	return {"n": 2}


def third():
	log("third")
	out = VARIANT / "extracted"
	if os.environ.get("KILL_HANG"):
		(out / "1.txt").write_bytes(b"clobbered")
		(out / "3.txt").write_bytes(b"half")
		(WORK / "third-writing").write_bytes(b"")
		time.sleep(120)
	seen = (out / "1.txt").read_bytes().decode()
	log("third-saw:" + seen + ":" + ("present" if (out / "3.txt").exists() else "absent"))
	(out / "3.txt").write_bytes(b"3")
	return {"n": 3}


def steps():
	return [("one", one, ()), ("two", two, ()), ("third", third, ())]
'''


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
	# replay; the split step's old files are undone and the new steps
	# and everything after them run. Removing the new steps again keeps
	# the front too.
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
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 2, "left": 1, "right": 1})
		self.assertFalse((tree / "whole.txt").exists())
		self.assertEqual(sorted(p.name for p in tree.iterdir()), ["after.txt", "front.txt", "left.txt", "right.txt"])
		self.assertIn("the step list changed after front: 1 of 4 steps keep their record", output.getvalue())

		run_build(self.variant, [front, left, right, after])
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 2, "left": 1, "right": 1})

		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, [front, left])
		self.assertEqual(counters, {"front": 1, "whole": 1, "after": 2, "left": 1, "right": 1})
		self.assertEqual(sorted(p.name for p in tree.iterdir()), ["front.txt", "left.txt"])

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
	# test_a_rerun_linker_takes_its_files_back_from_rollback
	#
	# #4337 items 29/31: a base rerun copied the whole native tree again
	# after rollback deleted it. Rollback now keeps what it removes, and
	# the rerun lays every unchanged file back by rename: no copy, and
	# nothing is left kept once the build ends.
	# ================
	def test_a_rerun_linker_takes_its_files_back_from_rollback(self):
		import variant_files
		import variant_reuse

		native = Path(self.temp.name) / "native"
		(native / "deep").mkdir(parents=True)
		(native / "one.bin").write_bytes(b"1" * 64)
		(native / "deep" / "two.bin").write_bytes(b"2" * 64)
		knob = Path(self.temp.name) / "knob"
		knob.mkdir()
		(knob / "k.txt").write_bytes(b"a")

		def linker():
			(knob / "k.txt").read_bytes()
			out = self.variant / "extracted"
			return variant_files.link_tree(native, out / "tree", variant_reuse.reuse_root(self.variant) / "extracted" / "tree")

		steps = [("linker", linker, ())]
		with mock.patch.object(variant_files.os, "link", side_effect=OSError("cross-device")), 				contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps, (native, knob))
			(knob / "k.txt").write_bytes(b"b")
			with mock.patch.object(variant_files.shutil, "copy2", wraps=variant_files.shutil.copy2) as copy:
				run_build(self.variant, steps, (native, knob))
		self.assertEqual(copy.call_count, 0)
		self.assertEqual((self.variant / "extracted" / "tree" / "deep" / "two.bin").read_bytes(), b"2" * 64)
		self.assertFalse(variant_reuse.reuse_root(self.variant).exists())

	# ================
	# test_a_rerun_linker_reads_no_file_the_ledger_vouches_for
	#
	# r205's base step relinked 70,000 unchanged files and then spent
	# about 15 minutes hashing every one into its effect. A link to a
	# file whose size and mtime the settle ledger still holds takes the
	# ledger's digest unread.
	# ================
	def test_a_rerun_linker_reads_no_file_the_ledger_vouches_for(self):
		import variant_files
		import variant_reuse

		native = Path(self.temp.name) / "native"
		(native / "deep").mkdir(parents=True)
		(native / "one.bin").write_bytes(b"1" * 64)
		(native / "deep" / "two.bin").write_bytes(b"2" * 64)
		knob = Path(self.temp.name) / "knob"
		knob.mkdir()
		(knob / "k.txt").write_bytes(b"a")

		def linker():
			(knob / "k.txt").read_bytes()
			out = self.variant / "extracted"
			return variant_files.link_tree(native, out / "tree", variant_reuse.reuse_root(self.variant) / "extracted" / "tree")

		steps = [("linker", linker, ())]
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps, (native, knob))
			variant_settle.settle(self.variant, 1)
			(knob / "k.txt").write_bytes(b"b")
			with mock.patch.object(variant_steps, "file_digest", wraps=variant_steps.file_digest) as digest:
				run_build(self.variant, steps, (native, knob))
		self.assertEqual(digest.call_count, 0)
		self.assertEqual((self.variant / "extracted" / "tree" / "deep" / "two.bin").read_bytes(), b"2" * 64)

	# ================
	# test_a_rewrite_of_the_same_size_is_hashed_again
	#
	# The ledger vouches only for a file whose mtime it recorded: a step
	# that rewrites a file in place, even to the same size, is read, and
	# its new bytes are what a later replay lays down.
	# ================
	def test_a_rewrite_of_the_same_size_is_hashed_again(self):
		knob = Path(self.temp.name) / "knob"
		knob.mkdir()
		(knob / "k.txt").write_bytes(b"a")

		def writer():
			data = (knob / "k.txt").read_bytes() * 8
			(self.variant / "extracted" / "w.bin").write_bytes(data)
			return len(data)

		steps = [("writer", writer, ())]
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps, (knob,))
			variant_settle.settle(self.variant, 1)
			(knob / "k.txt").write_bytes(b"b")
			run_build(self.variant, steps, (knob,))
			(self.variant / "extracted" / "w.bin").unlink()
			run_build(self.variant, steps, (knob,))
		self.assertEqual((self.variant / "extracted" / "w.bin").read_bytes(), b"b" * 8)

	# ================
	# test_flag_change_reruns_only_steps_naming_it
	# ================
	def test_flag_change_reruns_only_steps_naming_it(self):
		modules = Path(self.temp.name) / "stepmods"
		modules.mkdir()
		(modules / "flagged_step.py").write_text(
			"CALLS = {'n': 0}\n\n\n"
			"def run(variant):\n"
			"\timport os\n"
			"\tCALLS['n'] += 1\n"
			"\tout = variant / 'extracted'\n"
			"\tout.mkdir(parents=True, exist_ok=True)\n"
			"\t(out / 'flagged.txt').write_bytes(b'f')\n"
			"\treturn {'on': bool(os.environ.get('SRO_FLAG_A'))}\n",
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
		saved = os.environ.pop("SRO_FLAG_A", None)
		try:
			run_build(self.variant, steps)
			os.environ["SRO_FLAG_A"] = "1"
			run_build(self.variant, steps)
		finally:
			os.environ.pop("SRO_FLAG_A", None)
			if saved is not None:
				os.environ["SRO_FLAG_A"] = saved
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
		(tree / "x.txt").write_bytes(b"evil!")
		(tree / "sub" / "y.txt").unlink()
		run_build(self.variant, steps)
		self.assertEqual(counters, {"writer": 1, "keeper": 1})
		self.assertEqual((tree / "x.txt").read_bytes(), b"good")
		self.assertEqual((tree / "sub" / "y.txt").read_bytes(), b"keep")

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
		self.assertFalse(variant_steps.journal_path(self.variant).exists())

	# ================
	# stopping_build
	#
	# Three counted steps; the third raises while broken["third"] is set,
	# after writing half its file.
	# ================
	def stopping_build(self, counters: dict, broken: dict):
		def third():
			counters["third"] = counters.get("third", 0) + 1
			(self.variant / "extracted" / "3.txt").write_bytes(b"half")
			if broken.get("third"):
				raise RuntimeError("stopped")
			(self.variant / "extracted" / "3.txt").write_bytes(b"3")
			return {"n": 3}

		one = self.write_step(counters, "one", "1.txt", b"1", {"n": 1})
		two = self.write_step(counters, "two", "2.txt", b"2", {"n": 2})
		return [one, two, ("third", third, ())]

	# ================
	# test_a_stopped_build_resumes_at_the_step_that_stopped
	#
	# r205's build stopped at its 23rd step after about 40 minutes and
	# kept nothing: the journal is written only by a build that finishes.
	# Each settled step is checkpointed, so the next build keeps the
	# steps before the stop, reruns the stopped one over a tree cleared
	# of what it half wrote, and ends with the tree a clean build lays.
	# ================
	def test_a_stopped_build_resumes_at_the_step_that_stopped(self):
		counters: dict = {}
		broken = {"third": True}
		steps = self.stopping_build(counters, broken)
		with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(RuntimeError):
			run_build(self.variant, steps)
		self.assertFalse(variant_steps.journal_path(self.variant).exists())
		broken["third"] = False
		with contextlib.redirect_stdout(io.StringIO()):
			results = run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 1, "two": 1, "third": 2})
		self.assertEqual(results, [{"n": 1}, {"n": 2}, {"n": 3}])
		tree = self.variant / "extracted"
		self.assertEqual({path.name: path.read_bytes() for path in tree.iterdir()},
			{"1.txt": b"1", "2.txt": b"2", "3.txt": b"3"})
		self.assertFalse(variant_steps.checkpoint_path(self.variant).exists())
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 1, "two": 1, "third": 2})

	# ================
	# test_a_resumed_record_is_verified_not_trusted
	#
	# A checkpointed step's file changed after the build stopped: the
	# resume finds it by content and lays that step's recorded effect
	# back (a replay, as for a tampered file after a finished build),
	# so the tree holds the step's bytes again with no importer run.
	# ================
	def test_a_resumed_record_is_verified_not_trusted(self):
		counters: dict = {}
		broken = {"third": True}
		steps = self.stopping_build(counters, broken)
		with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(RuntimeError):
			run_build(self.variant, steps)
		(self.variant / "extracted" / "2.txt").write_bytes(b"X")
		broken["third"] = False
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 1, "two": 1, "third": 2})
		self.assertEqual((self.variant / "extracted" / "2.txt").read_bytes(), b"2")

	# ================
	# test_a_process_killed_mid_step_resumes_at_that_step
	#
	# An operating-system kill, not a raise: a child process builds, its
	# third step overwrites a committed file and half writes its own,
	# signals, and is terminated (TerminateProcess) with no Python
	# cleanup. The next build keeps the two committed steps, lays the
	# clobbered file back from the blob store, drops the half file, and
	# reruns only the third step.
	# ================
	def test_a_process_killed_mid_step_resumes_at_that_step(self):
		import subprocess
		import time
		work = Path(self.temp.name)
		(work / "killsteps.py").write_text(KILL_STEPS, encoding="utf-8")
		child = (
			"import sys; sys.path[:0] = [sys.argv[1], sys.argv[2]];"
			"import killsteps, test_variant_steps;"
			"test_variant_steps.run_build(killsteps.VARIANT, killsteps.steps())"
		)
		environ = {**os.environ, "KILL_WORK": str(work), "KILL_HANG": "1"}
		process = subprocess.Popen(
			[sys.executable, "-c", child, str(work), str(Path(__file__).parent)],
			env=environ, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
		)
		marker = work / "third-writing"
		deadline = time.monotonic() + 60
		while not marker.exists() and process.poll() is None and time.monotonic() < deadline:
			time.sleep(0.05)
		self.assertTrue(marker.exists(), "the child never reached the third step")
		process.kill()
		process.wait()
		self.assertEqual((self.variant / "extracted" / "1.txt").read_bytes(), b"clobbered")
		self.assertFalse(variant_steps.journal_path(self.variant).exists())

		sys.path.insert(0, str(work))
		try:
			os.environ["KILL_WORK"] = str(work)
			import killsteps
			importlib.reload(killsteps)
			with contextlib.redirect_stdout(io.StringIO()):
				run_build(self.variant, killsteps.steps())
		finally:
			sys.path.remove(str(work))
			os.environ.pop("KILL_WORK", None)
		runs = (work / "runs.txt").read_text(encoding="utf-8").splitlines()
		self.assertEqual(runs, ["one", "two", "third", "third", "third-saw:1 from two:absent"])
		tree = self.variant / "extracted"
		self.assertEqual({path.name: path.read_bytes() for path in tree.iterdir()},
			{"1.txt": b"1 from two", "2.txt": b"2", "3.txt": b"3"})

	# ================
	# test_a_corrupt_blob_is_never_laid_as_the_record
	#
	# Verify lays a changed file back from its blob only when the blob
	# still hashes to its name; a corrupt one reruns the file's step.
	# ================
	def test_a_corrupt_blob_is_never_laid_as_the_record(self):
		counters: dict = {}
		steps = [self.write_step(counters, "one", "1.txt", b"good", {"n": 1})]
		run_build(self.variant, steps)
		sha = variant_steps.measured_digest(self.variant / "extracted" / "1.txt")
		variant_steps.blob_path(self.variant, sha).write_bytes(b"evil")
		(self.variant / "extracted" / "1.txt").write_bytes(b"tampered")
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 2})
		self.assertEqual((self.variant / "extracted" / "1.txt").read_bytes(), b"good")

	# ================
	# test_a_killed_step_is_taken_back_by_the_next_build
	#
	# A kill leaves no time for the discard: the next build's verify
	# lays the committed bytes back from the blob store and removes what
	# the killed step added, then reruns only that step.
	# ================
	def test_a_killed_step_is_taken_back_by_the_next_build(self):
		counters: dict = {}
		broken = {"third": True}
		steps = self.stopping_build(counters, broken)

		def two_rewrites_one():
			counters["two"] = counters.get("two", 0) + 1
			(self.variant / "extracted" / "1.txt").write_bytes(b"1 from two")
			(self.variant / "extracted" / "2.txt").write_bytes(b"2")
			return {"n": 2}

		def third_overwrites():
			counters["third"] = counters.get("third", 0) + 1
			(self.variant / "extracted" / "1.txt").write_bytes(b"clobbered")
			(self.variant / "extracted" / "3.txt").write_bytes(b"half")
			if broken.get("third"):
				raise RuntimeError("killed")
			(self.variant / "extracted" / "3.txt").write_bytes(b"3")
			return {"n": 3}

		steps = [steps[0], ("two", two_rewrites_one, ()), ("third", third_overwrites, ())]
		with mock.patch.object(variant_steps.Runner, "discard", lambda self, before: None):
			with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(RuntimeError):
				run_build(self.variant, steps)
		self.assertEqual((self.variant / "extracted" / "1.txt").read_bytes(), b"clobbered")
		broken["third"] = False
		seen = {}

		def third_reads():
			seen["1.txt"] = (self.variant / "extracted" / "1.txt").read_bytes()
			seen["3.txt"] = (self.variant / "extracted" / "3.txt").exists()
			return third_overwrites()

		steps[2] = ("third", third_reads, ())
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(seen, {"1.txt": b"1 from two", "3.txt": False})
		self.assertEqual(counters, {"one": 1, "two": 1, "third": 2})

	# ================
	# test_a_step_over_its_budget_is_stopped_and_taken_back
	#
	# The budget interrupts a step that overruns: its writes go, the
	# steps committed before it stay in the checkpoint, and the build
	# raises instead of going on to the next step.
	# ================
	def test_a_step_over_its_budget_is_stopped_and_taken_back(self):
		import time
		counters: dict = {}
		one = self.write_step(counters, "one", "1.txt", b"1", {"n": 1})

		def slow():
			(self.variant / "extracted" / "slow.txt").write_bytes(b"part")
			for _ in range(600):
				time.sleep(0.01)
			return {"n": 2}

		(self.variant / "extracted").mkdir(parents=True, exist_ok=True)
		runner = variant_steps.Runner(self.variant, ())
		runner.register("one", one[1])
		runner.register("slow", slow)
		runner.register("never", lambda: counters.setdefault("never", 1))
		runner.budget = variant_steps.build_progress.Budget(1.5)
		runner.load({"variant": str(self.variant)})
		runner.begin()
		with contextlib.redirect_stdout(io.StringIO()) as said, self.assertRaises(KeyboardInterrupt):
			for index in range(3):
				runner.result(index)
		self.assertTrue(runner.budget.expired)
		self.assertIn("budget: step slow passed 1.5 s", said.getvalue())
		self.assertNotIn("never", counters)
		self.assertFalse((self.variant / "extracted" / "slow.txt").exists())
		self.assertEqual([record["name"] for record in variant_steps.read_checkpoint(
			self.variant, {"variant": str(self.variant)})], ["one"])

	# ================
	# test_step_stops_after_the_named_step_and_the_next_build_resumes
	# ================
	def test_step_stops_after_the_named_step_and_the_next_build_resumes(self):
		counters: dict = {}
		steps = self.stopping_build(counters, {})
		(self.variant / "extracted").mkdir(parents=True, exist_ok=True)
		runner = variant_steps.Runner(self.variant, ())
		for name, function, arguments in steps:
			runner.register(name, function, arguments)
		runner.stop_after = "two"
		runner.load({"variant": str(self.variant)})
		runner.begin()
		with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(variant_steps.StepReached):
			for index in range(3):
				runner.result(index)
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 1, "two": 1, "third": 1})

	# ================
	# test_a_torn_checkpoint_line_ends_the_resume_there
	# ================
	def test_a_torn_checkpoint_line_ends_the_resume_there(self):
		counters: dict = {}
		broken = {"third": True}
		steps = self.stopping_build(counters, broken)
		with contextlib.redirect_stdout(io.StringIO()), self.assertRaises(RuntimeError):
			run_build(self.variant, steps)
		path = variant_steps.checkpoint_path(self.variant)
		lines = path.read_text(encoding="utf-8").splitlines()
		path.write_text("\n".join(lines[:2] + [lines[2][:20]]) + "\n", encoding="utf-8")
		broken["third"] = False
		with contextlib.redirect_stdout(io.StringIO()):
			run_build(self.variant, steps)
		self.assertEqual(counters, {"one": 1, "two": 2, "third": 2})
		self.assertEqual((self.variant / "extracted" / "2.txt").read_bytes(), b"2")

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
		for name in ("helper", "rarely"):
			sys.modules.pop(name, None)
		stepmod = self.load_module(second / "scripts", "stepmod")
		try:
			run_build(self.variant, [("step", stepmod.run, (self.variant,))], repository_root=second)
		finally:
			for name in ("stepmod", "helper", "rarely"):
				sys.modules.pop(name, None)
		self.assertEqual(stepmod.CALLS["n"], 0)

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
			journal = variant_steps.journal_path(self.variant).read_bytes()
			self.assertEqual(explain(), [("step", "current")])
			(scripts / "helper.py").write_text("def used():\n\treturn 3\n", encoding="utf-8")
			self.assertEqual(explain(), [("step", "stale: code")])
			self.assertEqual(stepmod.CALLS["n"], 1)
			self.assertEqual(variant_steps.journal_path(self.variant).read_bytes(), journal)
		finally:
			for name in ("stepmod", "helper", "rarely"):
				sys.modules.pop(name, None)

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
			for name in ("stepmod", "helper", "table"):
				sys.modules.pop(name, None)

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
			for name in ("stepmod", "shared"):
				sys.modules.pop(name, None)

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
		classify = variant_steps.Runner.classify_reads

		def without_functions(runner, reads, code=(), imported=(), functions=None):
			recorded = classify(runner, reads, code, imported, functions)
			recorded.pop("functions")
			return recorded

		try:
			with mock.patch.object(variant_steps.Runner, "classify_reads", without_functions):
				run_build(self.variant, steps, repository_root=repo)
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 1)
			helper = (scripts / "helper.py").read_text(encoding="utf-8")
			(scripts / "helper.py").write_text(helper + "\n\ndef added():\n\treturn 1\n", encoding="utf-8")
			run_build(self.variant, steps, repository_root=repo)
			self.assertEqual(stepmod.CALLS["n"], 2)
		finally:
			for name in ("stepmod", "helper", "rarely"):
				sys.modules.pop(name, None)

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
		with self.assertRaises(variant_steps.Unrecordable):
			variant_steps.Runner(self.variant, ()).register("bad", stock, (object(),))


if __name__ == "__main__":
	unittest.main()
