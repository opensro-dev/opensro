"""
===========================================================================

variant_steps.py - each variant importer reruns only on its own change

build_alexandria_variant.py folds about thirty importers into one tree,
one after another. The whole-build stamp (variant_stamp.py) could only
skip all of them or rerun all of them: one changed input cost the whole
variant_snapshot.fold, 12-17 minutes, however late the changed input was read (#3993).

This module keeps a journal of the last successful build, one entry per
step: the step's key, the summary it returned, and its recorded effect -
every file it created or changed, by content hash, and every file it
removed. A step's key covers what the step reads:

	its code        the files its last run ran and imported, and every
	                checkout file it opened, plus what those import at
	                module level, the Node scripts they name and the pin
	                data beside them (codeStamp's moduleClosure), each
	                by checkout-relative path, so a fresh freeze
	                checkout keys the same (variant_code.py)
	its flags       the SRO_* variables named in that code, by value
	its sources     the source roots its last run opened files under,
	                fingerprinted as variant_stamp fingerprints them,
	                plus any loose file it opened outside those roots
	the tree before what it read of the tree the earlier steps left -
	                each file it opened, each path it tested, each
	                directory it listed (variant_tree_reads.py), so a
	                step whose reads came back the same is current
	                however the rest moved; a step whose reads cannot be
	                recorded (it starts a process, runs package code) is
	                keyed by the accumulated effect of every earlier
	                step instead, chained by hash

A build whose journal still matches runs nothing: the tree is verified
against the journal (a file an outsider changed names its owning step).
Otherwise the steps from the first stale one on are rolled back - their
recorded effects undone from a content-addressed blob store beside the
journal - and the build walks forward again: a step whose key again
matches replays its recorded effect byte for byte instead of running,
and only a step whose key moved runs its importer, recording a fresh
effect. An importer whose summary cannot be journaled (a type the
journal cannot hold) simply runs on every build.

The journal and the blobs live in the tree's build state (.state), like
the settle ledger. Blobs are plain copies, never hard links: a linked
blob shares its inode with the tree file, and a rewrite of either in
place would rewrite the other.

===========================================================================
"""
from __future__ import annotations

import builtins
import concurrent.futures
import hashlib
import json
import os
import sys
import time
from pathlib import Path

from core import state_document
from core import build_progress
from variant import variant_settle
from variant import variant_stamp
from variant import variant_reuse
from variant import variant_tree_reads
from variant import variant_blobs
from variant import variant_codec
from variant import variant_snapshot
from core import action_deadline
from core import child_outputs
from variant import variant_code
from core import published_ids
from variant.variant_code import code_key, code_location, code_path, frozen_functions, is_installed_code
from core.sro_paths import REPO_ROOT, tree_state_root
from core import build_env

JOURNAL_FORMAT = "sro-variant-steps"
# 2: a step's code is what it ran, keyed by repository-relative path (#4251).
# The runner's own code is no step's input; a change to what the journal
# means bumps this instead, and an older journal starts the record over.
JOURNAL_VERSION = 2
JOURNAL_NAME = "variant-steps.json"
# The keying a step's recorded reads carry when its Node scripts are keyed
# by what it reaches (scriptReach.mjs); a record without it keyed them whole.
REACH_KEYING = "reach"
# The chain every build starts from: the empty tree, in this format.
EMPTY_STATE = hashlib.sha256(f"sro-variant-steps/{JOURNAL_VERSION}".encode("ascii")).hexdigest()
# The sys.monitoring tool slot the code recorder takes while a step runs
# (0-2 and 5 are the debugger, coverage, profiler and optimizer slots).
CODE_TOOL = 4


# ================
# journal_path
# ================
def journal_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / JOURNAL_NAME


#============================================================================
# The read log: what a run opened, and what that costs next time
#============================================================================

_last_run: dict = {"writes": None}
_recording: dict = {"reads": None, "tree": None, "writes": None}
_hook_installed = False


# ================
# audit_hook
#
# sys.addaudithook's open event, while a step runs: every path opened
# for reading is the step's to answer for. Writes are the effect's
# business (the tree diff sees them however they were made).
# ================
def audit_hook(event, args):
	tree = _recording["tree"]
	if tree is not None:
		tree.audit(event, args)
	writes = _recording["writes"]
	if writes is not None:
		writes.audit(event, args)
	if event != "open":
		return
	reads = _recording["reads"]
	if reads is None:
		return
	path = args[0]
	mode = args[1] if len(args) > 1 else None
	flags = args[2] if len(args) > 2 else 0
	if isinstance(mode, str):
		if any(mark in mode for mark in ("w", "a", "x", "+")):
			return
	elif flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND):
		return
	if isinstance(path, (str, os.PathLike)):
		reads.add(os.fspath(path))


# The runner's own modules. Their code runs inside every step (the audit
# hook's write log and tree recorder) but is no step's code: counted as
# what a step ran, moving WriteLog into variant_snapshot.py made all 49
# steps stale.
RUNNER_CODE = frozenset(
	str(Path(module.__file__).resolve())
	for module in (sys.modules[__name__], variant_blobs, variant_codec, variant_snapshot, variant_tree_reads)
)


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
# every step (#4251). sys.monitoring reports each function's first start
# and is then switched off for it, so the recorder costs one call per
# function, not per call. Constants are read without running code, so
# every module the step imports (an import statement that runs, even of
# a module already loaded) is recorded too, apart from the code that
# ran: module_closures takes the scripts a file names only from files
# that ran.
# ================
def record_run(run, variant_root: Path | None = None):
	global _hook_installed
	if not _hook_installed:
		sys.addaudithook(audit_hook)
		_hook_installed = True
	reads: set[str] = set()
	ran: set[str] = set()
	started_functions: dict[str, set[str]] = {}
	imported: set[str] = set()
	monitoring = sys.monitoring

	def started(code, offset):
		ran.add(code.co_filename)
		started_functions.setdefault(code.co_filename, set()).add(code.co_qualname)
		return monitoring.DISABLE

	original_import = builtins.__import__

	# The whole dotted name, and each name a from-import takes that is a
	# submodule (`from core import sro_paths`): the scripts tree imports by
	# package (#5038), so the first part alone named only the package's
	# empty __init__.py, never the module the step used. A name that is
	# an attribute, not a module, has no sys.modules entry and drops out
	# in own_code.
	def recording_import(name, globals=None, locals=None, fromlist=(), level=0):
		module = original_import(name, globals, locals, fromlist, level)
		full = module.__name__ if level or fromlist else name
		imported.add(full)
		for entry in fromlist or ():
			if entry != "*":
				imported.add(f"{full}.{entry}")
		return module

	monitoring.use_tool_id(CODE_TOOL, "variant-steps")
	monitoring.register_callback(CODE_TOOL, monitoring.events.PY_START, started)
	monitoring.set_events(CODE_TOOL, monitoring.events.PY_START)
	# Code a previous step already reported was switched off; this step
	# must see it again.
	monitoring.restart_events()
	tree = None if variant_root is None else variant_tree_reads.Recorder(variant_root, variant_settle.CONTENT_ROOT)
	_recording["reads"] = reads
	_recording["tree"] = tree
	_recording["writes"] = variant_snapshot.WriteLog(
		None if variant_root is None else Path(variant_root) / variant_settle.CONTENT_ROOT)
	builtins.__import__ = recording_import
	if tree is not None:
		tree.start()
	published_ids.start_recording()
	try:
		value = run()
	finally:
		# What the step asked of the published-identity pin, keyed by its
		# answers rather than the pin's bytes (classify_reads).
		_last_run["pin"] = published_ids.stop_recording()
		if tree is not None:
			tree.stop()
		builtins.__import__ = original_import
		_recording["reads"] = None
		_recording["tree"] = None
		_last_run["writes"] = _recording["writes"]
		_recording["writes"] = None
		# The managed writers' manifests, now their blocks have ended.
		_last_run["writes"].close()
		monitoring.set_events(CODE_TOOL, 0)
		monitoring.register_callback(CODE_TOOL, monitoring.events.PY_START, None)
		monitoring.free_tool_id(CODE_TOOL)
	def own_code(paths):
		return {str(Path(path).resolve()) for path in paths if path and not is_installed_code(path)} - RUNNER_CODE

	code = own_code(ran)
	modules = own_code(getattr(sys.modules.get(name), "__file__", None) for name in imported) - code
	functions: dict[str, set[str]] = {}
	for path, names in started_functions.items():
		resolved = str(Path(path).resolve())
		if resolved in code:
			functions.setdefault(resolved, set()).update(names)
	if tree is not None:
		tree.ran_code(ran)
	_last_run["readsUnknown"] = None if tree is None else tree.opaque
	functions_ran = {path: sorted(names) for path, names in functions.items()}
	return value, reads, sorted(code), sorted(modules), functions_ran, None if tree is None else tree.reads()


#============================================================================
# Effects: what one step did to the tree
#============================================================================


# Threads storing one step's effect (effect_between): the stores wait on
# the disk, so more threads than cores still help.
EFFECT_STORE_THREADS = 16

# ================
# effect_between
#
# The rows one step changed between two snapshots: [path, sha] for a
# file it left, [path, None] for one it removed. Files the step wrote
# are blobbed as they are found.
# ================
def effect_between(variant_root: Path, before: dict, after: dict) -> list[list]:
	rows, stores = [], []
	for relative in sorted(set(before) | set(after)):
		old, new = before.get(relative), after.get(relative)
		if new is None:
			rows.append([relative, None])
		elif old is None or old[:2] != new[:2]:
			rows.append([relative, None])
			stores.append((len(rows) - 1, new[2]))
	if not stores:
		return rows
	# Each store waits on its file's open and read, not the CPU (a file a
	# step just wrote costs ~2 ms to open on Windows: the r205 base rerun
	# spent 104 s of 130 s in open), so the stores run side by side.
	variant_blobs.load_digests(variant_root)
	with concurrent.futures.ThreadPoolExecutor(max_workers=EFFECT_STORE_THREADS) as pool:
		shas = pool.map(lambda store: variant_blobs.store_blob_file(variant_root, store[1]), stores)
		for (index, _), sha in zip(stores, shas):
			rows[index][1] = sha
	return rows


# ================
# effect_digest
# ================
def effect_digest(rows: list[list]) -> str:
	digest = hashlib.sha256()
	for relative, sha in rows:
		digest.update(f"{relative}\0{sha or '-'}\n".encode("utf-8"))
	return digest.hexdigest()


# ================
# chain
#
# The tree state's running name: each step's effect folded into the
# last, so a prefix that came back identical names identically.
# ================
def chain(state: str, rows: list[list]) -> str:
	return hashlib.sha256(f"{state}\0{effect_digest(rows)}".encode("ascii")).hexdigest()


# ================
# parts_key
#
# A step's key from its name and its key parts, in a fixed order.
# ================
def parts_key(name: str, parts: dict) -> str:
	ordered = [name] + [parts[part] for part in ("arguments", "later", "code", "sources", "state")]
	# Only a step that asked the published-identity pin has the part
	# (key_parts), so every other step keeps the key it had.
	if "pin" in parts:
		ordered.append("pin:" + parts["pin"])
	return hashlib.sha256("\0".join(ordered).encode("utf-8")).hexdigest()


# ================
# arguments_digest
#
# A step's own arguments by value, so a flag the builder reads for it
# (the shops' port_stock) keys the step that receives it. Bytes key by
# content, sets in order. A path never keys as its absolute text: it
# keys relative to the first of `roots` that holds it (the variant, the
# checkout, a registered source root), so the same freeze in a different
# checkout, or the same sources under a different folder, keys the same
# (#4337: avatars-v1696 went stale on arguments when the freeze checkout
# moved). What a path's content is belongs to the sources key, which
# fingerprints what the step actually read. A path under no root keys
# by its name alone.
#
# path_text replaces that rule with another text for a path: a journal
# from before it keyed a path by its absolute text, and is checked as it
# was written (Runner.legacy_digest).
# ================
def arguments_digest(values, roots=(), path_text=None) -> str:
	if path_text is None:
		def path_text(value):
			return relative_argument_path(value, roots)

	def plain(value):
		if isinstance(value, Path):
			return {"@path": path_text(value)}
		if isinstance(value, bytes):
			return {"@bytes": hashlib.sha256(value).hexdigest()}
		if isinstance(value, (tuple, list)):
			return [plain(item) for item in value]
		if isinstance(value, (set, frozenset)):
			return {"@set": sorted(json.dumps(plain(item), sort_keys=True) for item in value)}
		if isinstance(value, dict):
			return {str(key): plain(item) for key, item in value.items()}
		if value is None or isinstance(value, (bool, int, float, str)):
			return value
		raise variant_codec.Unrecordable(f"a step argument of type {type(value).__name__}")
	return hashlib.sha256(json.dumps(plain(values), sort_keys=True).encode("utf-8")).hexdigest()


# ================
# relative_argument_path
#
# A path argument's key text: relative to the root that holds it, or
# its final name when no root does.
# ================
def relative_argument_path(value: Path, roots) -> str:
	resolved = value.resolve()
	for root in roots:
		try:
			return resolved.relative_to(Path(root).resolve()).as_posix()
		except ValueError:
			continue
	return value.name


# ================
# portable_journal
#
# A journal's arguments and steps as this code keys them. A source root
# inside the staging (the stage 1 import) is named relative to it, so a
# staging copied or restored under another folder keeps its record: the
# r-3e603747c staging read "no usable journal: every step runs" one
# folder over, with every byte in place (#4337).
#
# A journal written before that named its staging by absolute path. Its
# own variant argument says where the staging was, so its roots under it
# are renamed, and each keeps the text its step's key was taken with
# (rootKeys): the key is checked as it was written, against the root
# where it is now.
# ================
def portable_journal(arguments: dict, entries: list[dict]) -> tuple[dict, list[dict]]:
	staging = variant_stamp.recorded_staging(arguments)
	if staging is None:
		return arguments, entries
	moved = []
	for entry in entries:
		reads = entry.get("reads")
		if not isinstance(reads, dict) or not reads.get("roots"):
			moved.append(entry)
			continue
		keys = {variant_stamp.portable_text(root, staging): root for root in reads["roots"]}
		moved.append({**entry, "reads": {
			**reads, "roots": sorted(keys),
			"rootKeys": {portable: root for portable, root in keys.items() if portable != root},
		}})
	return {name: variant_stamp.portable_text(text, staging) for name, text in arguments.items()}, moved


#============================================================================
# The runner
#============================================================================


# ================
# StepReached
#
# Raised by result() when the driver asked to stop after this step
# (--step): the step is committed and checkpointed, and the next build
# resumes after it.
# ================
class StepReached(Exception):
	pass


# ================
# Runner
#
# One build's walk over the registered steps. Register every step
# first (register), then begin() decides and rolls the tree back to
# the first step that must move, then result() answers each step in
# order - skipping, replaying or running it - and finish() journals
# the build that succeeded.
# ================
class Runner:
	def __init__(self, variant_root: Path, roots: list[Path], environ=None, repository_root: Path | None = None):
		self.variant = Path(variant_root)
		self.roots = [Path(root).resolve() for root in roots]
		self.environ = build_env.environment(environ)
		# The checkout code closures are taken from; None lets the code
		# stamp resolve this checkout itself (the step tests key a
		# scratch repository instead).
		self.repository_root = None if repository_root is None else Path(repository_root)
		# The checkout code locations are relative to.
		self.code_root = REPO_ROOT if repository_root is None else Path(repository_root)
		self.steps: list[dict] = []
		self.journal: list[dict] | None = None
		# How many of the journal's steps are this build's steps, in
		# order (load): those keep their files where they lie. The rest
		# are undone, and each that is still a step of this build keeps
		# its record by name (behind): it is laid back from the store,
		# not run, when what it read is what it read then.
		self.matched = 0
		self.behind: dict[str, dict] = {}
		# The journal's arguments as it keys them (a path inside the
		# staging relative to it, variant_stamp.portable_path) and as
		# the driver gave them (located): load sets both.
		self.arguments: dict | None = None
		self.located: dict | None = None
		# The arguments a journal was recorded for that this build does
		# not share, as (name, recorded, this build's) located texts
		# (load): the driver refuses on these rather than clearing a
		# finished tree for what is only a moved input (#5187).
		self.moved_arguments: list[tuple[str, str, str]] = []
		# Where the staging was when a journal from before the relative
		# keys was written (load); None for a journal this code wrote.
		self.legacy_staging: Path | None = None
		self.fresh = True
		self.first = 0
		self.state = EMPTY_STATE
		# The tree the settled steps' effects leave, moved with state
		# (advance): what a step read is looked up in it.
		self.tree = variant_tree_reads.TreeView()
		self.records: list[dict] = []
		# The tree's variant_snapshot.snapshot, taken at the first step that runs and kept
		# current from each step's writes (variant_snapshot.SnapshotView).
		self.view: variant_snapshot.SnapshotView | None = None
		# Recorded files the tree check laid back from the store (repair).
		self.repaired = 0
		# Every path this build wrote or removed (relative to the variant
		# root): the folders finish's settle redoes (variant_settle.py).
		self.touched: set[str] = set()
		self._root_fingerprints: dict[str, str] = {}
		self._code_keys: dict[tuple[str, ...], str] = {}
		# The action budget (build_progress.Budget), the step to stop
		# after (--step) and the step to profile (--profile-phase); the
		# driver sets them, none by default. resumed counts the steps a
		# stopped build's partial journal gave this one (load).
		self.budget = build_progress.Budget(None)
		self.stop_after: str | None = None
		self.profile: str | None = None
		self.resumed = 0
		# Source files' keyed digests, kept between builds
		# (variant_code.CONTENT_DIGESTS): a warm build re-parses only
		# the code that changed.
		variant_code.load_content_digests(variant_stamp.code_digests_path(self.variant))

	# ================
	# register
	#
	# A step is a function and the arguments it is called with, never a
	# closure in the builder: the builder's code would then run inside
	# every step and key all of them (#4251). arguments are known now
	# and key the step by value; later is called just before the step
	# runs, outside the recorder, for the arguments an earlier step's
	# result supplies (the chain state answers for those). roots names
	# source roots the step reads without opening files under them (the
	# base step links and walks the native tree): they are fingerprinted
	# into its key on every build, audited or not.
	# ================
	def register(self, name: str, function, arguments=(), later=None, roots=()):
		self.steps.append({
			# Digested now: an argument the key cannot hold fails at
			# registration, not halfway through a build.
			"name": name, "function": function, "arguments": tuple(arguments), "later": later,
			"argumentsKey": arguments_digest(tuple(arguments), (self.variant, self.code_root, *self.roots)),
			"roots": [variant_stamp.portable_path(Path(root), self.variant) for root in roots],
		})

	# ================
	# index
	#
	# A registered step's position, by name: the builder takes each
	# result by name, so a step added or split never shifts the others.
	# ================
	def index(self, name: str) -> int:
		for position, step in enumerate(self.steps):
			if step["name"] == name:
				return position
		raise KeyError(f"no variant step {name}")

	# ================
	# load
	#
	# The journal is this build's when its arguments are this build's;
	# nothing readable starts the record over. A journal recorded for
	# other arguments also starts over, but says so (moved_arguments):
	# it is a moved input, not an absent record, and the driver refuses
	# to clear a finished tree for it without --force (#5187). Its
	# steps are judged as far as they are the registered ones, in order
	# (matched): a step added, renamed or split ends the match there,
	# and begin rolls the tree back to that point, so the steps in front
	# still replay. Required to match whole, #4598's split of
	# later-layers threw the record away and r204n laid the whole
	# variant down again (base 658 s, every step run, #4337).
	# ================
	def load(self, arguments: dict) -> bool:
		self.located = arguments
		self.arguments = {
			name: variant_stamp.portable_path(Path(text), self.variant) if Path(text).is_absolute() else text
			for name, text in arguments.items()
		}
		body = state_document.read_document(journal_path(self.variant), JOURNAL_FORMAT, "journal", JOURNAL_VERSION)
		if not body or not isinstance(body.get("arguments"), dict):
			return False
		entries = body.get("steps")
		if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
			return False
		recorded, entries = portable_journal(body["arguments"], entries)
		if recorded != self.arguments:
			# Named, old and new, as the folders they are (located_text):
			# "the journal's arguments differ" alone once sent a build
			# whose SRO_GAME_ROOT was lost to clearing a finished tree
			# (#5187).
			self.moved_arguments = [
				(name, self.located_text(recorded.get(name)), self.located_text(self.arguments.get(name)))
				for name in sorted(set(recorded) | set(self.arguments))
				if recorded.get(name) != self.arguments.get(name)
			]
			return False
		self.legacy_staging = variant_stamp.recorded_staging(body["arguments"])
		names = [step["name"] for step in self.steps]
		matched = 0
		while matched < min(len(entries), len(names)) and entries[matched].get("name") == names[matched]:
			matched += 1
		# A step of this build behind the first change in the list: its
		# record no longer sits where the step does, and is found by name.
		registered = {step["name"]: step for step in self.steps[matched:]}
		behind = {entry.get("name"): self.modern_entry(registered[entry.get("name")], entry)
			for entry in entries[matched:] if entry.get("name") in registered}
		if matched == 0 and not behind:
			return False
		if body.get("partial") and matched == len(entries):
			# A build that stopped part way (a failed step, a kill) left its
			# settled steps journaled (checkpoint): this one resumes after them.
			self.resumed = matched
			print(f"variant steps: resuming after {names[matched - 1]}: "
				  f"{matched} of {len(names)} steps settled by the last build", flush=True)
		elif matched < len(names) or matched < len(entries):
			# Inserting, removing or splitting a step used to end what could
			# be kept at that step: every step behind it ran again, whatever
			# it read. r-3e603747c's checkpoint met two new steps in place 20
			# of 54 and had 35 importers to run for them (#4337).
			print(f"variant steps: the step list changed after {names[matched - 1] if matched else 'nothing'}: "
				  f"{matched} of {len(names)} steps keep their place, {len(behind)} behind it keep their record by name",
				  flush=True)
		kept = [self.modern_entry(step, entry) for step, entry in zip(self.steps[:matched], entries[:matched])]
		self.journal = kept + entries[matched:]
		self.matched = matched
		self.behind = behind
		return True

	# ================
	# located_text
	#
	# One keyed argument text as the folder it names for this variant
	# (variant_stamp.located_path), for messages; an argument the other
	# side never recorded reads as such.
	# ================
	def located_text(self, text) -> str:
		return str(variant_stamp.located_path(text, self.variant)) if text else "(not recorded)"

	# ================
	# legacy_digest
	#
	# A step's arguments as a journal from before the relative keys
	# digested them: each path by its absolute text, a path inside the
	# staging by where that staging then was.
	# ================
	def legacy_digest(self, values) -> str:
		staging = self.variant.resolve().parent

		def absolute(value: Path) -> str:
			try:
				return str(self.legacy_staging / value.resolve().relative_to(staging))
			except ValueError:
				return str(value)
		return arguments_digest(values, path_text=absolute)

	# ================
	# modern_entry
	#
	# An older journal's entry as this code keys it. Its arguments (and
	# later, the arguments an earlier step's result supplied) were keyed
	# by absolute path. Where the old digest is what these arguments
	# gave then, they have not changed, and the entry takes the digest
	# this code gives them: what the step was built from is kept, only
	# its spelling moves. An entry whose key is not the key of its own
	# parts is left alone and reads stale. Without this every step of a
	# checkpoint recorded before the change read "stale: arguments" on
	# the spot, moved or not (#4337).
	# ================
	def modern_entry(self, step: dict, entry: dict, later: tuple = ()) -> dict:
		parts = entry.get("parts")
		if self.legacy_staging is None or not parts or entry.get("key") != parts_key(step["name"], parts):
			return entry
		modern = dict(entry)
		parts = dict(parts)
		if parts["arguments"] == self.legacy_digest(step["arguments"]):
			parts["arguments"] = step["argumentsKey"]
		if later and entry.get("laterKey") == self.legacy_digest(later):
			modern["laterKey"] = parts["later"] = arguments_digest(later, (self.variant, self.code_root, *self.roots))
		modern["parts"] = parts
		modern["key"] = parts_key(step["name"], parts)
		return modern

	# ================
	# root_fingerprint
	#
	# One source root's fingerprint, computed at most once a build, the
	# same way the stamp takes it (variant_stamp.source_fingerprint).
	# ================
	def root_fingerprint(self, root: Path) -> str:
		key = str(root)
		if key not in self._root_fingerprints:
			arguments = self.located or {}
			self._root_fingerprints[key] = variant_stamp.source_fingerprint(
				root, arguments.get("native"), arguments.get("imported"))
		return self._root_fingerprints[key]

	# ================
	# recorded_code_key
	#
	# The key of the code a step's last run ran and imported, as this
	# checkout holds it now: those files, what they import at module
	# level, the pins beside them, and the scripts the files that ran name
	# (variant_stamp.module_closures). Steps with the same record share one
	# closure computation.
	# ================
	def recorded_code_key(self, ran: list[str], imported: list[str] = (), functions: dict | None = None,
			reach: bool = True) -> str:
		key = (tuple(ran), tuple(imported), frozen_functions(functions), reach)
		if key not in self._code_keys:
			self.key_code([key])
		return self._code_keys[key]

	# ================
	# key_code
	#
	# The code keys of these (ran, imported) records, in one closure
	# computation for all of them (variant_stamp.module_closures). A file
	# a record names that is gone keys as gone (code_key).
	# ================
	def key_code(self, keys: list[tuple]):
		records = []
		for ran, imported, _, _ in keys:
			records.append((
				[code_path(location, self.code_root) for location in ran],
				[code_path(location, self.code_root) for location in imported],
			))
		closures = variant_stamp.module_closures(
			[([f for f in ran if f.is_file()], [f for f in imported if f.is_file()]) for ran, imported in records],
			self.repository_root,
		)
		parsed = len(variant_code.CONTENT_DIGESTS)
		with variant_code.one_reading():
			for key, (ran, imported), (closure, scripts) in zip(keys, records, closures):
				files = set(closure) | set(ran) | set(imported)
				functions = None if key[2] is None else dict(key[2])
				self._code_keys[key] = code_key(
					sorted(files), self.code_root, self.environ, frozenset(key[0]), functions, scripts if key[3] else None
				)
		if len(variant_code.CONTENT_DIGESTS) != parsed:
			# Kept at once, not at the first checkpoint: a start stopped at its
			# budget parsed the same files again on every try and never got
			# further (#4337).
			variant_code.save_content_digests(variant_stamp.code_digests_path(self.variant))

	# ================
	# key_journal_code
	#
	# Every journaled step's code key at once, before begin or explain
	# walks the steps: one Node start for the build instead of one a step.
	# ================
	def key_journal_code(self):
		keys = []
		for entry in self.journal or []:
			reads = entry.get("reads") or {}
			record = (tuple(reads.get("code", [])), tuple(reads.get("imported", [])), frozen_functions(reads.get("functions")))
			# A record keyed before scripts were keyed by reach is judged
			# as it was keyed, and upgraded (reached_entry) once it holds.
			for reach in {reads.get("keying") == REACH_KEYING, True}:
				key = record + (reach,)
				if key not in self._code_keys and key not in keys:
					keys.append(key)
		if keys:
			self.key_code(keys)

	# ================
	# sources_key
	#
	# What a step's recorded reads cost now: each source root it read
	# under, refingerprinted, and each loose file outside them, taken
	# again. A step with no record reads as a sentinel nothing matches.
	# ================
	def sources_key(self, recorded: dict | None) -> str:
		if recorded is None:
			return "unrecorded"
		digest = hashlib.sha256()
		# A root keys under the text its record was taken with (rootKeys,
		# portable_journal), in that text's order, and is read where it is now.
		keyed = recorded.get("rootKeys") or {}
		for label, root in sorted((keyed.get(root, root), root) for root in recorded.get("roots", [])):
			located = variant_stamp.located_path(root, self.variant)
			digest.update(f"root\0{label}\0{self.root_fingerprint(located)}\n".encode("utf-8"))
		for path in sorted(recorded.get("files", {})):
			target = Path(path)
			key = variant_stamp.file_key(target, True) if target.is_file() else "gone"
			digest.update(f"file\0{path}\0{key}\n".encode("utf-8"))
		return digest.hexdigest()

	# ================
	# classify_reads
	#
	# A run's raw read paths and code as the journal holds them: the
	# source roots touched; the code it ran with every checkout data file
	# it opened (a pin, a table beside the code), and the modules it only
	# imported with every checkout .py the importer opened, both by
	# checkout-relative location, so a fresh freeze checkout keys the
	# same; and the loose files outside both, each with the key it must
	# keep. Compiled caches (__pycache__) follow their source and are not
	# recorded.
	# ================
	def classify_reads(self, reads: set[str], code: list[str] = (), imported: list[str] = (),
			functions: dict[str, list[str]] | None = None) -> dict:
		own = str(self.variant.resolve())
		checkout = self.code_root.resolve()
		roots: set[str] = set()
		files: dict[str, str] = {}
		locations = {code_location(Path(path), checkout) for path in code}
		modules = {code_location(Path(path), checkout) for path in imported}
		for raw in reads:
			try:
				path = Path(raw).resolve()
			except (OSError, RuntimeError):
				continue
			text = str(path)
			if text.startswith(own) or is_installed_code(text) or "__pycache__" in path.parts:
				continue
			owner = next((root for root in self.roots if path == root or root in path.parents), None)
			if owner is not None:
				roots.add(variant_stamp.portable_path(owner, self.variant))
			elif checkout == path or checkout in path.parents:
				if path.is_file():
					# A module's source is opened by its import, which is not a
					# sign it ran; monitoring says which code did.
					(modules if path.suffix == ".py" else locations).add(code_location(path, checkout))
			elif path.is_file():
				files[text] = variant_stamp.file_key(path, True)
		started = {
			code_location(Path(path), checkout): sorted(names)
			for path, names in (functions or {}).items() if Path(path).suffix == ".py"
		}
		return {
			"roots": sorted(roots), "code": sorted(locations), "imported": sorted(modules - locations),
			"files": files, "functions": dict(sorted(started.items())), "keying": REACH_KEYING,
		}

	# ================
	# classify_pin
	#
	# The published-identity pin as a step's read. Every release refreshes
	# it, and keyed by its bytes it reran 27 of 52 steps on every release
	# (#4337); a step that only asked questions of it (a code's id, an id's
	# holder, the top id) keys by their answers ("pin"). One that read the
	# whole pin keys by the file, named here even when the process read it
	# once for an earlier step and this one never opened it.
	# ================
	def classify_pin(self, recorded: dict, pin: list[list]) -> dict:
		path = published_ids.pin_path()
		if not pin or path is None:
			return recorded
		checkout = self.code_root.resolve()
		resolved = path.resolve()
		inside = checkout == resolved or checkout in resolved.parents
		location = code_location(resolved, checkout) if inside else str(resolved)
		code, files = set(recorded["code"]), dict(recorded["files"])
		if published_ids.observation_key(pin) is None:
			if inside:
				code.add(location)
			elif resolved.is_file():
				files[location] = variant_stamp.file_key(resolved, True)
			return {**recorded, "code": sorted(code), "files": files}
		code.discard(location)
		files.pop(location, None)
		return {**recorded, "code": sorted(code), "files": files, "pin": pin}

	# ================
	# key_parts
	#
	# What a step's key is made of, by name, so a stale step can say which
	# part moved (explain): its arguments, those an earlier step's result
	# supplied (later_key), its code, its sources, and what it read of the
	# tree in front of it (tree), or the chain state for a step whose
	# reads are not recorded.
	# ================
	def key_parts(self, step: dict, recorded_reads: dict | None, state: str, later_key: str = "",
			tree: variant_tree_reads.TreeView | None = None) -> dict:
		if recorded_reads is not None and step["roots"]:
			recorded_reads = {
				**recorded_reads,
				"roots": sorted(set(recorded_reads.get("roots", [])) | set(step["roots"])),
			}
		code = "unrecorded" if recorded_reads is None else self.recorded_code_key(
			recorded_reads.get("code", []), recorded_reads.get("imported", []), recorded_reads.get("functions"),
			recorded_reads.get("keying") == REACH_KEYING
		)
		read = None if tree is None or recorded_reads is None else variant_tree_reads.tree_key(
			tree, recorded_reads.get("tree")
		)
		parts = {
			"arguments": step["argumentsKey"], "later": later_key, "code": code,
			"sources": self.sources_key(recorded_reads), "state": state if read is None else read,
		}
		# Only a step that asked the pin questions has the part, so no other
		# step's key moves with it.
		if recorded_reads is not None and recorded_reads.get("pin"):
			parts["pin"] = published_ids.observation_key(recorded_reads["pin"]) or "whole"
		return parts

	# ================
	# key_of
	#
	# The key a step must match to skip: its name and its key parts.
	# ================
	def key_of(self, step: dict, recorded_reads: dict | None, state: str, later_key: str = "",
			tree: variant_tree_reads.TreeView | None = None) -> str:
		return parts_key(step["name"], self.key_parts(step, recorded_reads, state, later_key, tree))

	# ================
	# explain
	#
	# The smoke for a code change (#4251): with the journal loaded and
	# before begin, each step's verdict as begin would reach it - current,
	# or stale with the key parts that moved - in seconds, without
	# building anything. A step after the first stale one is judged
	# against the journal's chain, so it reads as it would if the earlier
	# ones came back byte-identical.
	# ================
	def explain(self) -> list[tuple[str, str]]:
		if self.journal is None:
			return [(step["name"], "no usable journal: every step runs") for step in self.steps]
		lines = []
		state, tree = EMPTY_STATE, variant_tree_reads.TreeView()
		self.key_journal_code()
		for step, entry in zip(self.steps[:self.matched], self.journal):
			now = self.key_parts(step, entry.get("reads"), state, entry.get("laterKey", ""), tree)
			if parts_key(step["name"], now) == entry.get("key"):
				lines.append((step["name"], "current"))
			else:
				was = entry.get("parts") or {}
				moved = [name for name in now if was.get(name) != now[name]] if was else ["result not journaled"]
				lines.append((step["name"], "stale: " + ", ".join(moved)))
			state = chain(state, entry["effect"])
			tree.apply(entry["effect"])
		for step in self.steps[self.matched:]:
			entry = self.behind.get(step["name"])
			if entry is None:
				lines.append((step["name"], "new in the step list: runs"))
				continue
			# What the steps in front of it will leave is not known until they
			# settle, so only the parts that do not depend on the tree are judged.
			now = self.key_parts(step, entry.get("reads"), state, entry.get("laterKey", ""), None)
			was = entry.get("parts") or {}
			moved = [name for name in now if name != "state" and was.get(name) != now[name]] if was else ["result not journaled"]
			lines.append((step["name"], "stale: " + ", ".join(moved) if moved
				else "moved in the step list: laid back from the store if what it read is unchanged"))
		return lines

	# ================
	# begin
	#
	# Decide the build and roll the tree back to the first step that
	# must move: the first whose key moved, or the first whose files
	# an outsider touched, whichever is earlier. A forced or
	# journal-less build starts from the cleared tree instead.
	# ================
	def begin(self, force: bool = False):
		# Code keys, the tree check, repair and rollback: one action.
		with action_deadline.Watch("begin", tree_state_root(self.variant)):
			return self.begin_action(force)

	def begin_action(self, force: bool = False):
		# What an earlier build kept and never took back is stale now.
		variant_reuse.clear(self.variant)
		self.fresh = force or self.journal is None
		if self.fresh:
			self.first = 0
			return
		# A changed step list ends what can replay at the last shared
		# step; the rollback below undoes every recorded step from there.
		first = self.matched if self.matched < len(self.steps) or self.matched < len(self.journal) else len(self.steps)
		state, tree = EMPTY_STATE, variant_tree_reads.TreeView()
		started = time.perf_counter()
		self.key_journal_code()
		coded = time.perf_counter()
		for index, (step, entry) in enumerate(zip(self.steps[:self.matched], self.journal)):
			# Over a prefix that still matches, every earlier result is the
			# journal's, so the arguments they supplied are the recorded ones.
			if entry.get("key") != self.key_of(step, entry.get("reads"), state, entry.get("laterKey", ""), tree):
				first = index
				break
			state = chain(state, entry["effect"])
			tree.apply(entry["effect"])
		keyed = time.perf_counter()
		dirty = self.dirty_step()
		if dirty is not None and dirty < first:
			first = dirty
		self.first = first
		verified = time.perf_counter()
		if first < len(self.journal):
			self.first = first = self.rollback(first)
		# Said, not silent: r204n's try 8 spent about 59 s before its first
		# step with nothing naming the part (#4337).
		print(
			f"variant: begin: code keys {coded - started:.1f} s, step keys {keyed - coded:.1f} s, "
			f"tree check {verified - keyed:.1f} s, rollback {time.perf_counter() - verified:.1f} s",
			flush=True,
		)

	# ================
	# final_state
	#
	# ({relative path: sha} the journal's build left, each path's
	# owning step index).
	# ================
	def final_state(self) -> tuple[dict[str, str], dict[str, int]]:
		state: dict[str, str] = {}
		owners: dict[str, int] = {}
		for index, entry in enumerate(self.journal or []):
			for relative, sha in entry["effect"]:
				if sha is None:
					state.pop(relative, None)
					owners.pop(relative, None)
				else:
					state[relative] = sha
					owners[relative] = index
		return state, owners

	# ================
	# dirty_step
	#
	# The earliest step whose recorded files the tree no longer holds,
	# or None when the tree is exactly the journal's. A file no step
	# recorded is a stray (a failed build's leavings, an outsider's
	# drop): it is removed and names no step. Files whose size and
	# time still match the settle ledger are trusted unread, as
	# settle trusts them; the rest are hashed.
	#
	# A recorded file that changed or went missing is laid back from
	# its blob, which holds exactly the bytes the journal names: the
	# tree is the journal's again and no step reruns for it. Only a
	# file whose blob is gone names its step. The r205-tree resume
	# rolled back to base for files the failed later-mall step had
	# rewritten after the last checkpoint, and replayed 72k files (80 s).
	# ================
	def dirty_step(self) -> int | None:
		expected, owners = self.final_state()
		ledger = variant_settle.load_ledger(variant_settle.ledger_path(self.variant))
		dirty: int | None = None
		seen: set[str] = set()
		for relative, absolute, stat in variant_settle.content_files(self.variant):
			seen.add(relative)
			sha = expected.get(relative)
			if sha is None:
				absolute.unlink(missing_ok=True)
				self.touched.add(relative)
				continue
			known = ledger.get(relative)
			# The ledger vouches for a file only for the bytes the journal
			# expects: a matching time over another digest is no match.
			if known and known[0] == stat.st_size and known[1] == stat.st_mtime_ns and known[2] == sha:
				continue
			if variant_blobs.identity_digest(self.variant, absolute, stat) != sha:
				dirty = self.repair(relative, sha, owners[relative], dirty)
		for relative, index in owners.items():
			if relative not in seen:
				dirty = self.repair(relative, expected[relative], index, dirty)
		if self.repaired:
			print(f"variant: tree check laid {self.repaired} changed or missing files back from the store", flush=True)
		return dirty

	# ================
	# repair
	#
	# One recorded file put back to the journal's bytes from its blob.
	# Returns the dirty step: unchanged when the blob laid it back, else
	# the earlier of the old one and the file's owner.
	# ================
	def repair(self, relative: str, sha: str, owner: int, dirty: int | None) -> int | None:
		if variant_blobs.blob_intact(self.variant, sha):
			variant_blobs.lay_blob(self.variant, sha, self.variant / relative)
			self.touched.add(relative)
			self.repaired += 1
			return dirty
		return owner if dirty is None or owner < dirty else dirty

	# ================
	# rollback
	#
	# Undo every step from the last down to `first`: each file goes
	# back to the bytes the steps before it left (or goes away), so
	# the walk forward starts from exactly the recorded prefix.
	# ================
	def rollback(self, first: int) -> int:
		# The tree as it stood before step first, and every path a later
		# step touched: each goes straight to that state (a file two undone
		# steps changed is not laid back once and then stashed). A file
		# whose blob no longer holds its bytes cannot be laid back: the
		# step that wrote it is undone too, and the walk starts there.
		while True:
			before_first: dict[str, str] = {}
			owner: dict[str, int] = {}
			for index, entry in enumerate((self.journal or [])[:first]):
				for relative, sha in entry["effect"]:
					if sha is None:
						before_first.pop(relative, None)
					else:
						before_first[relative] = sha
						owner[relative] = index
			touched: dict[str, None] = {}
			for entry in (self.journal or [])[first:]:
				for relative, _ in entry["effect"]:
					touched[relative] = None
			lost = [owner[relative] for relative in touched
				if relative in before_first and not variant_blobs.blob_intact(self.variant, before_first[relative])]
			if not lost:
				break
			first = min(lost)
		self.touched.update(touched)
		removed = set()
		for relative in touched:
			sha = before_first.get(relative)
			if sha is None:
				removed.add(relative)
			else:
				variant_blobs.lay_blob(self.variant, sha, self.variant / relative)
		# Kept, not deleted: a rerun step that lays the same file again
		# takes it back (variant_reuse.py, #4337).
		for relative in variant_reuse.stash_folders(self.variant, removed, variant_settle.CONTENT_ROOT):
			variant_reuse.stash_tree(self.variant, relative)
		for relative in removed:
			variant_reuse.stash(self.variant, relative)
		# Directories the undone steps leave empty go with them.
		content = self.variant / variant_settle.CONTENT_ROOT
		if content.is_dir():
			for folder, _, _ in os.walk(content, topdown=False):
				if Path(folder) != content:
					try:
						Path(folder).rmdir()
					except OSError:
						pass
		return first

	# ================
	# result
	#
	# One step's summary, in registration order. Before the first
	# moved step the journal's word is enough (its files were
	# verified); from there, a step whose key still matches replays
	# its recorded effect onto the rolled-back tree, and a step whose
	# key moved runs, recording a fresh effect.
	# ================
	def result(self, index: int):
		# The whole action is under the deadline (action_deadline.py): key
		# evaluation, the snapshot, the importer, the effect record, the
		# blob store and the checkpoint, not the importer alone. The
		# driver's budget (--budget) arms alongside it for the phases the
		# deadline does not name.
		name = self.steps[index]["name"]
		started = time.perf_counter()
		self.budget.arm(f"step {name}")
		profiler = None
		if self.profile == name:
			import cProfile
			profiler = cProfile.Profile()
			profiler.enable()
		try:
			with action_deadline.Watch(name, tree_state_root(self.variant)):
				build_progress.begin_step(name)
				try:
					value, how = self.settle_step(index)
				finally:
					build_progress.end_step()
				if how == "ran":
					self.checkpoint()
		finally:
			self.budget.disarm()
			if profiler is not None:
				profiler.disable()
				import io
				import pstats
				stream = io.StringIO()
				pstats.Stats(profiler, stream=stream).sort_stats("cumulative").print_stats(25)
				print(f"profile of step {name}:\n{stream.getvalue()}", flush=True)
		# One line a step, so a slow build names the step that cost it (#4251).
		print(f"step {name}: {how} in {time.perf_counter() - started:.1f} s", flush=True)
		if name == self.stop_after:
			raise StepReached(name)
		return value

	# ================
	# settle_step
	#
	# One step brought to its journaled state: kept (current), its effect
	# laid back down (replayed), or its importer run (ran).
	# ================
	def settle_step(self, index: int):
		step = self.steps[index]
		if self.fresh:
			entry = None
		elif index < self.matched:
			entry = self.journal[index]
		else:
			# Behind a change in the step list: judged below by its own key,
			# against the tree the steps in front of it really left.
			entry = self.behind.get(step["name"])
		if entry is not None and index < self.first:
			if self.legacy_staging is not None and step["later"]:
				entry = self.modern_entry(step, entry, tuple(step["later"]()))
			self.records.append(self.reached_entry(step, entry))
			self.advance(entry["effect"])
			return variant_codec.decode_result(entry["result"], self.variant), "current"
		# Every earlier step is settled, so their results are in hand.
		later = tuple(step["later"]()) if step["later"] else ()
		later_key = arguments_digest(later, (self.variant, self.code_root, *self.roots)) if later else ""
		if entry is not None:
			entry = self.modern_entry(step, entry, later)
		now = None if entry is None else self.key_parts(step, entry.get("reads"), self.state, later_key, self.tree)
		# A replay lays the effect from the store; with a blob gone it
		# cannot, so the step runs (a cleared or damaged store).
		if now is not None and entry.get("key") == parts_key(step["name"], now) and variant_blobs.blobs_present(self.variant, entry["effect"]):
			for relative, sha in entry["effect"]:
				self.touched.add(relative)
				target = self.variant / relative
				if sha is None:
					target.unlink(missing_ok=True)
				else:
					variant_blobs.lay_blob(self.variant, sha, target)
			self.records.append(self.reached_entry(step, entry))
			self.advance(entry["effect"])
			return variant_codec.decode_result(entry["result"], self.variant), "replayed"
		if now is not None:
			# Said, not silent: r204l's rebuild reran avatars-v1696 with no
			# source or script changed, and nothing named the part that moved.
			was = entry.get("parts") or {}
			moved = [name for name in now if was.get(name) != now[name]] if was else ["result not journaled"]
			print(f"step {step['name']}: stale: {', '.join(moved)}", flush=True)
		arguments = step["arguments"] + later
		started = time.perf_counter()
		if self.view is None:
			self.view = variant_snapshot.SnapshotView(self.variant)
		before = self.view.copy()
		viewed = time.perf_counter()
		value, reads, code, imported, functions, tree_reads = record_run(
			lambda: step["function"](*arguments), self.variant
		)
		ran = time.perf_counter()
		log = _last_run["writes"]
		if log is not None and log.opaque is None and any(
				os.path.normcase(path).startswith(root) and not child_outputs.read_only_package(path, root)
				for path in code for root in variant_tree_reads.PACKAGE_CODE):
			log.opaque = "ran installed package code"
		self.view.advance(log)
		effect = effect_between(self.variant, before, self.view.copy())
		# Said per step, so a slow step names whether the importer or the
		# record of what it changed cost it.
		print(
			f"step {step['name']}: importer {ran - viewed:.1f} s, effect {time.perf_counter() - ran:.1f} s "
			f"({len(effect)} files, {'full scan: ' + log.opaque if log is None or log.opaque else 'tracked writes'})"
			+ (f", first snapshot {viewed - started:.1f} s" if viewed - started > 0.05 else "")
			# Why the step stays chained to every earlier one (#4337).
			+ (f", reads unknown: {_last_run['readsUnknown']}" if _last_run.get("readsUnknown") else ""),
			flush=True,
		)
		classified = self.classify_pin(self.classify_reads(reads, code, imported, functions), _last_run.get("pin", ()))
		classified["tree"] = tree_reads
		try:
			encoded = variant_codec.encode_result(value, self.variant)
			parts = self.key_parts(step, classified, self.state, later_key, self.tree)
			key = parts_key(step["name"], parts)
		except variant_codec.Unrecordable as refusal:
			# Said, not silent: the skills step reran on every build for an
			# int-keyed summary nobody saw (#4251).
			print(f"step {step['name']}: not journaled ({refusal}); it runs on every build", flush=True)
			encoded, key, parts = None, None, None
		self.touched.update(relative for relative, _ in effect)
		self.advance(effect)
		self.records.append({
			"name": step["name"], "key": key, "parts": parts, "reads": classified, "effect": effect,
			"result": encoded, "laterKey": later_key,
		})
		return value, "ran"

	# ================
	# reached_entry
	#
	# A journal entry that held, as the next build should find it: one
	# recorded before Node scripts were keyed by reach (scriptReach.mjs)
	# held under whole-file keys, which proves the code is what ran, so
	# it is re-keyed by reach over that same code. Without this the first
	# build after the change re-ran every step behind a script: the
	# format, not the code, would have moved their keys.
	# ================
	def reached_entry(self, step: dict, entry: dict) -> dict:
		reads = entry.get("reads")
		if reads is None or entry.get("key") is None or reads.get("keying") == REACH_KEYING:
			return entry
		reached = {**reads, "keying": REACH_KEYING}
		parts = self.key_parts(step, reached, self.state, entry.get("laterKey", ""), self.tree)
		return {**entry, "reads": reached, "parts": parts, "key": parts_key(step["name"], parts)}

	# ================
	# advance
	#
	# One settled step's effect onto the chain state and the tree view:
	# the two always move together, so a later step's key never sees one
	# without the other.
	# ================
	def advance(self, effect: list[list]):
		self.state = chain(self.state, effect)
		self.tree.apply(effect)

	# ================
	# checkpoint
	#
	# The steps settled so far, journaled as a partial build after each
	# step that ran. r205's variant root failed in its last step after
	# 40 min and, with the journal written only by finish, the next build
	# ran every step again; a partial journal is a prefix load() matches
	# whole, so the next build replays it and runs from the failed step.
	# Steps that only replayed or were current change nothing the last
	# checkpoint lacks except their records, which the next one carries.
	# ================
	def checkpoint(self):
		variant_blobs.save_digests(self.variant)
		variant_code.save_content_digests(variant_stamp.code_digests_path(self.variant))
		state_document.write_document(
			journal_path(self.variant), JOURNAL_FORMAT, "journal",
			{"arguments": self.arguments, "steps": self.records, "partial": True}, JOURNAL_VERSION
		)

	# ================
	# finish
	#
	# Journal the build that succeeded, in the state beside the tree.
	# ================
	def finish(self):
		# The journal, the settle and the content ledger's commit: one action.
		with action_deadline.Watch("finish", tree_state_root(self.variant)):
			return self.finish_action()

	def finish_action(self):
		variant_blobs.save_digests(self.variant)
		variant_code.save_content_digests(variant_stamp.code_digests_path(self.variant))
		state_document.write_document(
			journal_path(self.variant), JOURNAL_FORMAT, "journal",
			{"arguments": self.arguments, "steps": self.records}, JOURNAL_VERSION
		)
		# The ledger the next build's verification trusts is settled here,
		# over the tree the journal now describes: a fresh build records the
		# whole tree, any other only the folders it wrote (the build's own
		# settle in main() afterwards finds nothing left to do).
		variant_settle.settle(self.variant, changed=None if self.fresh else self.touched)
		variant_reuse.clear(self.variant)
		# The journal now names every blob a later build can lay; the rest
		# are unreachable (variant_blobs.prune_unnamed).
		removed, freed = variant_blobs.prune_unnamed(self.variant, variant_blobs.named_blobs(self.records))
		if removed:
			print(f"variant: dropped {removed} blob(s) the journal no longer names ({freed / 1048576:.1f} MB)", flush=True)
