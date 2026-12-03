"""
===========================================================================

variant_recorder.py - what one variant step did while it ran

variant_steps.py keys each step by what its last run read and ran. This
module is the run: it calls a step's function with the recorders on and
returns what they saw - the paths it opened for reading, the source
files of the code it ran and of the modules it only imported, the
functions it started, and what it read of the tree it builds
(variant_tree_reads.py). What it wrote is left in last_run() for the
runner's snapshot view (variant_snapshot.WriteLog), with what it asked
of the published-identity pin.

The recorders are process-wide (an audit hook, the import function, a
sys.monitoring tool), so one step records at a time. Split out of
variant_steps.py with the journal (variant_journal.py, #5087).

===========================================================================
"""
from __future__ import annotations

import builtins
import functools
import os
import sys
from pathlib import Path

from core import atomic_write
from core import build_env
from core import published_ids
from variant import variant_blobs
from variant import variant_settle
from variant import variant_snapshot
from variant import variant_tree_reads
from variant.variant_code import is_installed_code

# The sys.monitoring tool slot the code recorder takes while a step runs
# (0-2 and 5 are the debugger, coverage, profiler and optimizer slots).
CODE_TOOL = 4
CODE_TOOL_NAME = "variant-steps"
# A from-import's "every public name": no module of its own.
STAR_IMPORT = "*"
# Where an open audit event carries its mode and flags (sys.addaudithook).
OPEN_MODE_ARGUMENT = 1
OPEN_FLAGS_ARGUMENT = 2
# The runner's own modules. Their code runs inside every step (the audit
# hook's write log and tree recorder) but is no step's code: counted as
# what a step ran, moving WriteLog into variant_snapshot.py made all 49
# steps stale.
RUNNER_MODULES = (
	"variant_steps.py", "variant_recorder.py", "variant_journal.py", "variant_blobs.py", "variant_codec.py",
	"variant_snapshot.py", "variant_tree_reads.py",
)
RUNNER_CODE = frozenset(str(Path(__file__).resolve().with_name(name)) for name in RUNNER_MODULES)

# What the last run left for the runner: its write log ("writes"), what it
# asked of the published-identity pin ("pin"), and why its tree reads
# cannot be known, if they cannot ("readsUnknown").
_last_run: dict = {"writes": None}
# The recorders of the run in progress, each None between runs.
_recording: dict = {"reads": None, "tree": None, "writes": None, "store": None}
_hook: dict = {"installed": False}
# How deep the recorders' own code is running inside a step (plumbing):
# a function that starts there is theirs, never the step's.
_plumbing: dict = {"depth": 0}
# is_runner_code's answer, by a code object's file name.
_runner_files: dict[str, bool] = {}


# ================
# last_run
# ================
def last_run() -> dict:
	"""What the last recorded run left: "writes", "pin" and "readsUnknown"."""
	return _last_run


# ================
# audit_hook
#
# sys.addaudithook's events, while a step runs, handed to the recorders
# as their own code (plumbing): what they call to judge an event, such as
# build_env.answering on every open, is no code of the step. Counted as
# the step's, it put build_env.py in all 55 steps' code keys.
# ================
def audit_hook(event, args):
	_plumbing["depth"] += 1
	try:
		audit_recorders(event, args)
	finally:
		_plumbing["depth"] -= 1


# ================
# audit_recorders
#
# One event to each recorder: the tree recorder and the write log take
# every event, and every path opened for reading is the step's to answer
# for. Writes are the effect's business (the tree diff sees them however
# they were made).
# ================
def audit_recorders(event, args):
	tree, writes, reads = _recording["tree"], _recording["writes"], _recording["reads"]
	if tree is not None:
		tree.audit(event, args)
	if writes is not None:
		writes.audit(event, args)
	if reads is not None and event == variant_snapshot.OPEN_EVENT:
		note_read(reads, args)


# ================
# note_read
#
# One open event's path into the read log, unless the open writes
# (variant_snapshot.open_intent), names no path (an fd), or is build_env
# reading its own registry or profile (build_env.answering): the switch
# it answers is the step's read, not the file.
# ================
def note_read(reads: set, args) -> None:
	if build_env.answering():
		return
	path = args[0]
	mode = args[OPEN_MODE_ARGUMENT] if len(args) > OPEN_MODE_ARGUMENT else None
	flags = args[OPEN_FLAGS_ARGUMENT] if len(args) > OPEN_FLAGS_ARGUMENT else 0
	writes, _ = variant_snapshot.open_intent(mode, flags)
	if not writes and isinstance(path, (str, os.PathLike)):
		reads.add(os.fspath(path))


# ================
# CodeLog
#
# The code one run ran and imported. sys.monitoring reports each
# function's first start and is then switched off for it, so the log
# costs one call per function, not per call. Constants are read without
# running code, so every module the step imports (an import statement
# that runs, even of a module already loaded) is logged too.
# ================
class CodeLog:
	def __init__(self):
		self.ran: set[str] = set()
		self.started: dict[str, set[str]] = {}
		self.imported: set[str] = set()
		self.original_import = builtins.__import__

	# ================
	# function_started
	# ================
	def function_started(self, code, offset):
		if _plumbing["depth"]:
			return plumbing_start(code)
		self.ran.add(code.co_filename)
		self.started.setdefault(code.co_filename, set()).add(code.co_qualname)
		return sys.monitoring.DISABLE

	# ================
	# recording_import
	#
	# The whole dotted name, and each name a from-import takes that is a
	# submodule (`from core import sro_paths`): the scripts tree imports by
	# package (#5038), so the first part alone named only the package's
	# empty __init__.py, never the module the step used. A name that is
	# an attribute, not a module, has no sys.modules entry and drops out
	# in own_code.
	# ================
	def recording_import(self, name, globals=None, locals=None, fromlist=(), level=0):
		module = self.original_import(name, globals, locals, fromlist, level)
		full = module.__name__ if level or fromlist else name
		self.imported.add(full)
		self.imported.update(f"{full}.{entry}" for entry in fromlist or () if entry != STAR_IMPORT)
		return module

	# ================
	# start
	# ================
	def start(self):
		monitoring = sys.monitoring
		monitoring.use_tool_id(CODE_TOOL, CODE_TOOL_NAME)
		monitoring.register_callback(CODE_TOOL, monitoring.events.PY_START, self.function_started)
		monitoring.set_events(CODE_TOOL, monitoring.events.PY_START)
		# Code a previous step already reported was switched off; this step
		# must see it again.
		monitoring.restart_events()

	# ================
	# stop
	# ================
	def stop(self):
		monitoring = sys.monitoring
		monitoring.set_events(CODE_TOOL, 0)
		monitoring.register_callback(CODE_TOOL, monitoring.events.PY_START, None)
		monitoring.free_tool_id(CODE_TOOL)

	# ================
	# functions_of
	#
	# {resolved file: sorted qualified names} of the functions that
	# started in the files of code.
	# ================
	def functions_of(self, code: set[str]) -> dict[str, list[str]]:
		resolved = [(str(Path(path).resolve()), names) for path, names in self.started.items()]
		merged: dict[str, set[str]] = {}
		for path, names in [pair for pair in resolved if pair[0] in code]:
			merged.setdefault(path, set()).update(names)
		return {path: sorted(names) for path, names in merged.items()}


# ================
# plumbing_start
#
# A function the recorders started (audit_hook): never the step's. The
# runner's own code is switched off for good, as a step's is once seen;
# a shared module's (build_env.answering) stays live, so a call the step
# itself makes to it later is still seen.
# ================
def plumbing_start(code):
	return sys.monitoring.DISABLE if is_runner_code(code.co_filename) else None


# ================
# is_runner_code
# ================
def is_runner_code(filename: str) -> bool:
	"""Whether a code object's file is one of the runner's modules (RUNNER_CODE), asked once a file."""
	known = _runner_files.get(filename)
	if known is None:
		known = str(Path(filename).resolve()) in RUNNER_CODE
		_runner_files[filename] = known
	return known


# ================
# own_code
# ================
def own_code(paths) -> set[str]:
	"""The resolved files among paths that are a step's own code: not installed code, not the runner's."""
	return {str(Path(path).resolve()) for path in paths if path and not is_installed_code(path)} - RUNNER_CODE


# ================
# content_store
#
# What the writer asks before it writes while a step runs: the variant's
# blob store, for a file under its content root. None without a variant.
# ================
def content_store(variant_root):
	if variant_root is None:
		return None
	content = os.path.normcase(os.path.abspath(Path(variant_root) / variant_settle.CONTENT_ROOT)) + os.sep
	return functools.partial(lay_from_store, Path(variant_root), content)


# ================
# lay_from_store
#
# One content file laid as a link to bytes the store holds, with the
# tree and write logs off while it happens: the link out of the store is
# the runner's doing, not a read of the step's (a read under .state would
# leave the step opaque, chained to every step before it). The write log
# hears of the file from the writer's own event (WROTE_EVENT).
# ================
def lay_from_store(variant_root: Path, content: str, target, data) -> tuple[bool, str | None]:
	if not os.path.normcase(os.path.abspath(target)).startswith(content):
		return False, None
	heard = {name: _recording[name] for name in ("tree", "writes")}
	_recording.update({"tree": None, "writes": None})
	try:
		return variant_blobs.lay_stored(variant_root, Path(target), data)
	finally:
		_recording.update(heard)


# ================
# start_recording
#
# The recorders on: the read, tree and write logs the audit hook feeds,
# the import function, the tree recorder's path tests, the pin's
# questions and the settings hearing, then the code log last, so none of
# their own code is logged as the step's. Started first, it logged
# build_env.start_hearing and published_ids.start_recording as code
# every step ran (2026-12-04).
# ================
def start_recording(log: CodeLog, reads: set, tree, variant_root) -> None:
	if not _hook["installed"]:
		sys.addaudithook(audit_hook)
		_hook["installed"] = True
	content = None if variant_root is None else Path(variant_root) / variant_settle.CONTENT_ROOT
	_recording.update({"reads": reads, "tree": tree, "writes": variant_snapshot.WriteLog(content)})
	_recording["store"] = atomic_write.use_content_store(content_store(variant_root))
	builtins.__import__ = log.recording_import
	if tree is not None:
		tree.start()
	published_ids.start_recording()
	build_env.start_hearing()
	log.start()


# ================
# stop_recording
#
# The recorders off, the code log first (start_recording), and what the
# run left in _last_run: the switches it
# read (build_env.hear, StepKeys.classify_flags), what the step asked of
# the published-identity pin, keyed by its answers rather than the pin's
# bytes (StepKeys.classify_pin), and its write log, closed now its
# managed writers' blocks have ended.
# ================
def stop_recording(log: CodeLog, tree) -> None:
	log.stop()
	_last_run["flags"] = build_env.stop_hearing()
	_last_run["pin"] = published_ids.stop_recording()
	if tree is not None:
		tree.stop()
	builtins.__import__ = log.original_import
	atomic_write.use_content_store(_recording["store"])
	_last_run["writes"] = _recording["writes"]
	_recording.update({"reads": None, "tree": None, "writes": None, "store": None})
	_last_run["writes"].close()


# ================
# record_run
#
# Run one step with the recorders on; returns (result, the paths it
# opened for reading, the source files of the code it ran, those of the
# modules it only imported, the functions it started, and what it read
# of variant_root's tree: variant_tree_reads' record, None without one).
#
# The code is what ran, not what its modules could reach: the static
# import closure of any importer was nearly the whole build (160 files,
# 70 of the 98 modules in one import cycle), so one edit anywhere reran
# every step (#4251). The modules a step only imported are recorded
# apart from the code that ran: module_closures takes the scripts a file
# names only from files that ran.
# ================
def record_run(run, variant_root: Path | None = None):
	reads: set[str] = set()
	log = CodeLog()
	tree = None if variant_root is None else variant_tree_reads.Recorder(variant_root, variant_settle.CONTENT_ROOT)
	start_recording(log, reads, tree, variant_root)
	try:
		value = run()
	finally:
		stop_recording(log, tree)
	code = own_code(log.ran)
	modules = own_code(getattr(sys.modules.get(name), "__file__", None) for name in log.imported) - code
	if tree is not None:
		tree.ran_code(log.ran)
	_last_run["readsUnknown"] = None if tree is None else tree.opaque
	return value, reads, sorted(code), sorted(modules), log.functions_of(code), None if tree is None else tree.reads()
