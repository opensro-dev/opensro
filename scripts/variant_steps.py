"""
===========================================================================

variant_steps.py - each variant importer reruns only on its own change

build_alexandria_variant.py folds about thirty importers into one tree,
one after another. The whole-build stamp (variant_stamp.py) could only
skip all of them or rerun all of them: one changed input cost the whole
fold, 12-17 minutes, however late the changed input was read (#3993).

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
import hashlib
import json
import os
import shutil
import sys
import time
from pathlib import Path

import state_document
import build_progress
import digest_cache
import variant_settle
import variant_stamp
import variant_reuse
import variant_tree_reads
import variant_code
from variant_code import code_key, code_location, code_path, frozen_functions, is_installed_code
from prepare_client_resources import file_digest, write_atomically
from sro_paths import REPO_ROOT, tree_state_root

JOURNAL_FORMAT = "sro-variant-steps"
# 2: a step's code is what it ran, keyed by repository-relative path (#4251).
# The runner's own code is no step's input; a change to what the journal
# means bumps this instead, and an older journal starts the record over.
JOURNAL_VERSION = 2
JOURNAL_NAME = "variant-steps.json"
# The keying a step's recorded reads carry when its Node scripts are keyed
# by what it reaches (scriptReach.mjs); a record without it keyed them whole.
REACH_KEYING = "reach"
BLOB_ROOT = "variant-blobs"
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


# ================
# checkpoint_path
#
# The build in progress, one line a settled step (Runner.checkpoint).
# The journal is written only when a whole build succeeds, so without
# this a build that stopped at its 23rd step kept nothing of the 22
# before it: r205's stopped at the tomb boxes after about 40 minutes,
# and its rerun would have spent them again (owner 2026-11-29: resume
# from any failed step).
# ================
def checkpoint_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / CHECKPOINT_NAME


CHECKPOINT_NAME = "variant-steps-checkpoint.jsonl"
CHECKPOINT_FORMAT = "sro-variant-steps-checkpoint"


# ================
# read_checkpoint
#
# The records a stopped build settled, in step order, when it ran with
# these arguments; else none. A torn last line (the build was killed
# while writing it) ends the records there.
# ================
def read_checkpoint(variant_root: Path, arguments: dict) -> list[dict]:
	try:
		lines = checkpoint_path(variant_root).read_text(encoding="utf-8").splitlines()
	except (OSError, ValueError):
		return []
	records = []
	for number, line in enumerate(lines):
		try:
			value = json.loads(line)
		except ValueError:
			break
		if number == 0:
			if not isinstance(value, dict) or value.get("format") != CHECKPOINT_FORMAT \
					or value.get("version") != JOURNAL_VERSION or value.get("arguments") != arguments:
				return []
			continue
		if not isinstance(value, dict):
			break
		records.append(value)
	return records


# ================
# blob_path
# ================
def blob_path(variant_root: Path, sha: str) -> Path:
	return tree_state_root(variant_root) / BLOB_ROOT / sha[:2] / sha


# ================
# store_blob_bytes
#
# The blob for these bytes, written if the store lacks it.
# ================
def store_blob_bytes(variant_root: Path, content: bytes) -> str:
	sha = hashlib.sha256(content).hexdigest()
	target = blob_path(variant_root, sha)
	if not target.exists():
		write_atomically(target, content)
	return sha


# ================
# measured_digest
#
# file_digest, counted in the phase tally with the bytes it read.
# ================
def measured_digest(path: Path) -> str:
	with build_progress.measure("hash", files=1, read=os.path.getsize(path)):
		return file_digest(path)


# ================
# store_blob_file
#
# The blob for a file's bytes. Always a copy, never a hard link: a
# linked blob would share its inode with the tree file, and a rewrite
# of either in place would rewrite the other. held is the digest the
# settle ledger vouches for, when it does; the file is then not read
# unless the store lacks its blob.
# ================
def store_blob_file(variant_root: Path, source: Path, held: str | None = None) -> str:
	sha = held or measured_digest(source)
	target = blob_path(variant_root, sha)
	with build_progress.measure("blob-lookup", files=1):
		present = target.exists()
	if not present:
		with build_progress.measure("blob-copy", files=1, written=os.path.getsize(source)):
			target.parent.mkdir(parents=True, exist_ok=True)
			shutil.copy2(source, target)
	return sha


# ================
# lay_blob
#
# Put a blob's bytes at target, as a copy (never a link, for the same
# reason store_blob_file copies). A target that already holds exactly
# these bytes is left alone; held is the digest the settle ledger
# vouches the target holds, when it does, so it is not read.
# ================
def lay_blob(variant_root: Path, sha: str, target: Path, held: str | None = None) -> None:
	if held == sha:
		return
	if held is None and target.is_file() and measured_digest(target) == sha:
		return
	blob = blob_path(variant_root, sha)
	with build_progress.measure("blob-copy", files=1, written=os.path.getsize(blob)):
		# Hashed as it is copied: a blob whose bytes are not its name is
		# corrupt and is never laid as a record's (CorruptBlob), and it is
		# removed, so the next build sees it missing and reruns the step.
		target.parent.mkdir(parents=True, exist_ok=True)
		staged = target.with_name(target.name + BLOB_STAGING_SUFFIX)
		digest = hashlib.sha256()
		with open(blob, "rb") as source, open(staged, "wb") as sink:
			for chunk in iter(lambda: source.read(BLOB_CHUNK), b""):
				digest.update(chunk)
				sink.write(chunk)
		if digest.hexdigest() != sha:
			staged.unlink(missing_ok=True)
			blob.unlink(missing_ok=True)
			raise CorruptBlob(f"blob {sha[:12]} for {target.name} does not hash to its name; removed")
		shutil.copystat(blob, staged)
		os.replace(staged, target)


BLOB_CHUNK = 1 << 20
BLOB_STAGING_SUFFIX = ".sro-laying"


# ================
# CorruptBlob
# ================
class CorruptBlob(Exception):
	pass


#============================================================================
# The read log: what a run opened, and what that costs next time
#============================================================================

_recording: dict = {"reads": None, "tree": None}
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


# ================
# write_phases
#
# The build's phase tally, printed and written beside the journal
# (PHASES_NAME): {phase: [spans, seconds, files, read, written]}, the
# measured record a benchmark compares, never an estimate.
# ================
PHASES_NAME = "variant-phases.json"


def write_phases(variant_root: Path) -> None:
	tally = build_progress.build_tally()
	for line in build_progress.tally_lines("variant phases", tally):
		print(line, flush=True)
	write_atomically(tree_state_root(variant_root) / PHASES_NAME,
		(json.dumps({"phases": tally}, indent=1, sort_keys=True) + "\n").encode("utf-8"))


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

	def recording_import(name, globals=None, locals=None, fromlist=(), level=0):
		module = original_import(name, globals, locals, fromlist, level)
		imported.add(module.__name__.partition(".")[0] if level else name.partition(".")[0])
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
	builtins.__import__ = recording_import
	if tree is not None:
		tree.start()
	try:
		value = run()
	finally:
		if tree is not None:
			tree.stop()
		builtins.__import__ = original_import
		_recording["reads"] = None
		_recording["tree"] = None
		monitoring.set_events(CODE_TOOL, 0)
		monitoring.register_callback(CODE_TOOL, monitoring.events.PY_START, None)
		monitoring.free_tool_id(CODE_TOOL)
	own = str(Path(__file__).resolve())

	def own_code(paths):
		return {str(Path(path).resolve()) for path in paths if path and not is_installed_code(path)} - {own}

	code = own_code(ran)
	modules = own_code(getattr(sys.modules.get(name), "__file__", None) for name in imported) - code
	functions: dict[str, set[str]] = {}
	for path, names in started_functions.items():
		resolved = str(Path(path).resolve())
		if resolved in code:
			functions.setdefault(resolved, set()).update(names)
	if tree is not None:
		tree.ran_code(ran)
	functions_ran = {path: sorted(names) for path, names in functions.items()}
	return value, reads, sorted(code), sorted(modules), functions_ran, None if tree is None else tree.reads()


#============================================================================
# The journal codec: a step's summary, held exactly
#============================================================================


class Unrecordable(Exception):
	"""A summary holds a type the journal cannot carry."""


# The single-key dicts encode_result writes in place of a value.
RESULT_MARKERS = ({"@bytes"}, {"@tuple"}, {"@pairs"})


# ================
# encode_result
#
# JSON, with bytes held as blobs and tuples kept tuples. A dict keyed by
# anything but strings (the skill summary's counts by mastery), or one
# whose keys would read as a marker, is held as its pairs, so it comes
# back with the same keys. Anything else the journal cannot hold raises
# Unrecordable, and the step runs on every build and says why.
# ================
def encode_result(value, variant_root: Path):
	if value is None or isinstance(value, (bool, int, float, str)):
		return value
	if isinstance(value, bytes):
		return {"@bytes": store_blob_bytes(variant_root, value)}
	if isinstance(value, tuple):
		return {"@tuple": [encode_result(item, variant_root) for item in value]}
	if isinstance(value, list):
		return [encode_result(item, variant_root) for item in value]
	if isinstance(value, dict):
		if all(isinstance(key, str) for key in value) and set(value) not in RESULT_MARKERS:
			return {key: encode_result(item, variant_root) for key, item in value.items()}
		for key in value:
			if key is not None and not isinstance(key, (bool, int, float, str, tuple)):
				raise Unrecordable(f"a summary key of type {type(key).__name__}")
		return {"@pairs": [[encode_result(key, variant_root), encode_result(item, variant_root)]
			for key, item in value.items()]}
	raise Unrecordable(f"a summary value of type {type(value).__name__}")


# ================
# decode_result
# ================
def decode_result(value, variant_root: Path):
	if isinstance(value, dict):
		if set(value) == {"@bytes"}:
			return blob_path(variant_root, value["@bytes"]).read_bytes()
		if set(value) == {"@tuple"}:
			return tuple(decode_result(item, variant_root) for item in value["@tuple"])
		if set(value) == {"@pairs"}:
			return {decode_result(key, variant_root): decode_result(item, variant_root)
				for key, item in value["@pairs"]}
		return {key: decode_result(item, variant_root) for key, item in value.items()}
	if isinstance(value, list):
		return [decode_result(item, variant_root) for item in value]
	return value


#============================================================================
# Effects: what one step did to the tree
#============================================================================


# ================
# snapshot
#
# {relative path: (size, mtime_ns, absolute)} of the variant's content.
# ================
def snapshot(variant_root: Path) -> dict[str, tuple[int, int, Path]]:
	with build_progress.measure("snapshot") as span:
		files = {
			relative: (stat.st_size, stat.st_mtime_ns, absolute)
			for relative, absolute, stat in variant_settle.content_files(variant_root)
		}
		span.files = len(files)
	return files


# ================
# effect_between
#
# The rows one step changed between two snapshots: [path, sha] for a
# file it left, [path, None] for one it removed. Files the step wrote
# are blobbed as they are found; one whose size and mtime the settle
# ledger still vouches for (a link the step laid to an unchanged file)
# is not read again.
# ================
def effect_between(variant_root: Path, before: dict, after: dict, ledger: dict | None = None) -> list[list]:
	ledger = ledger or {}
	rows = []
	for relative in sorted(set(before) | set(after)):
		old, new = before.get(relative), after.get(relative)
		if new is None:
			rows.append([relative, None])
		elif old is None or old[:2] != new[:2]:
			held = variant_settle.trusted_digest(ledger, relative, new[0], new[1])
			rows.append([relative, store_blob_file(variant_root, new[2], held)])
	return rows


# ================
# StepReached
#
# Raised once the step --step names is committed: the build stops there
# with every step before it checkpointed, and the next build resumes
# after it.
# ================
class StepReached(Exception):
	pass


# ================
# print_profile
#
# The top of one profiled action (--profile-phase), by cumulative time.
# ================
def print_profile(profiler, label: str, rows: int = 25):
	import io as text_io
	import pstats
	out = text_io.StringIO()
	pstats.Stats(profiler, stream=out).sort_stats("cumulative").print_stats(rows)
	for line in out.getvalue().splitlines():
		if line.strip():
			print(f"profile {label}: {line}", flush=True)


# ================
# effect_stats / laid_stats
#
# {path: [size, mtime_ns]} of the files a committed effect left, as
# they stand when it commits: a resumed build's verify trusts a file
# still showing them unread, as it trusts the settle ledger's.
# ================
def effect_stats(effect: list[list], after: dict) -> dict[str, list]:
	return {relative: list(after[relative][:2]) for relative, sha in effect if sha is not None and relative in after}


def laid_stats(variant_root: Path, effect: list[list]) -> dict[str, list]:
	stats = {}
	for relative, sha in effect:
		if sha is None:
			continue
		try:
			stat = os.stat(variant_root / relative)
		except OSError:
			continue
		stats[relative] = [stat.st_size, stat.st_mtime_ns]
	return stats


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
	return hashlib.sha256("\0".join(ordered).encode("utf-8")).hexdigest()


# ================
# arguments_digest
#
# A step's own arguments by value, so a flag the builder reads for it
# (the shops' port_stock) keys the step that receives it. Paths key as
# their text, bytes by content, sets in order.
# ================
def arguments_digest(values) -> str:
	def plain(value):
		if isinstance(value, Path):
			return {"@path": str(value)}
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
		raise Unrecordable(f"a step argument of type {type(value).__name__}")
	return hashlib.sha256(json.dumps(plain(values), sort_keys=True).encode("utf-8")).hexdigest()


#============================================================================
# The runner
#============================================================================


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
		self.environ = os.environ if environ is None else environ
		# The checkout code closures are taken from; None lets the code
		# stamp resolve this checkout itself (the step tests key a
		# scratch repository instead).
		self.repository_root = None if repository_root is None else Path(repository_root)
		# The checkout code locations are relative to.
		self.code_root = REPO_ROOT if repository_root is None else Path(repository_root)
		self.steps: list[dict] = []
		self.journal: list[dict] | None = None
		# How many of the journal's steps are this build's steps, in
		# order (load): only those can be judged; the rest are undone.
		self.matched = 0
		self.arguments: dict | None = None
		self.fresh = True
		self.first = 0
		self.state = EMPTY_STATE
		# The tree the settled steps' effects leave, moved with state
		# (advance): what a step read is looked up in it.
		self.tree = variant_tree_reads.TreeView()
		self.records: list[dict] = []
		self._root_fingerprints: dict[str, str] = {}
		self._code_keys: dict[tuple[str, ...], str] = {}
		# The settle ledger, read once (ledger): what the last build left.
		self._ledger: dict[str, list] | None = None
		# Source files' digests, kept between builds (digest_cache.py).
		self.digests = digest_cache.DigestCache(variant_stamp.source_digests_path(self.variant))
		# Set once this build's first record is in its checkpoint.
		self._checkpointing = False
		# Set by explain: a run that only reports writes nothing, not even
		# its caches (owner 2026-11-29: --explain against a release
		# staging must leave that staging as it found it).
		self.read_only = False
		# The action budget (build_progress.Budget), the step to stop after
		# (--step) and the step to profile (--profile-phase); none by default.
		self.budget = build_progress.Budget(None)
		self.stop_after: str | None = None
		self.profile: str | None = None
		# How many records the checkpoint of a stopped build gave (load).
		self.resumed = 0
		variant_code.load_content_digests(variant_stamp.code_digests_path(self.variant))
		self._code_digests = len(variant_code.CONTENT_DIGESTS)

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
			"argumentsKey": arguments_digest(tuple(arguments)),
			"roots": [str(Path(root).resolve()) for root in roots],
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
	# anything else (or nothing readable) starts the record over. Its
	# steps are judged as far as they are the registered ones, in order
	# (matched): a step added, renamed or split ends the match there,
	# and begin rolls the tree back to that point, so the steps in front
	# still replay. Required to match whole, #4598's split of
	# later-layers threw the record away and r204n laid the whole
	# variant down again (base 658 s, every step run, #4337).
	# ================
	def load(self, arguments: dict) -> bool:
		self.arguments = arguments
		body = state_document.read_document(journal_path(self.variant), JOURNAL_FORMAT, "journal", JOURNAL_VERSION)
		entries = body.get("steps") if body and body.get("arguments") == arguments else []
		if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
			entries = []
		# A build that stopped settled its first steps over the tree as it
		# found it: those records describe the tree now, and the journal's
		# entries after them are what the stopped build had rolled back,
		# which the rollback below undoes again from wherever the tree is
		# (dirty_step verifies every recorded file, so no record is taken
		# on trust).
		resumed = read_checkpoint(self.variant, arguments)
		if resumed:
			print(f"variant steps: resuming: {len(resumed)} steps settled by the build that stopped after "
				  f"{resumed[-1].get('name')}", flush=True)
			entries = resumed + entries[len(resumed):]
		self.resumed = len(resumed)
		if not entries:
			return False
		names = [step["name"] for step in self.steps]
		matched = 0
		while matched < min(len(entries), len(names)) and entries[matched].get("name") == names[matched]:
			matched += 1
		if matched == 0:
			return False
		if matched < len(names) or matched < len(entries):
			print(f"variant steps: the step list changed after {names[matched - 1]}: "
				  f"{matched} of {len(names)} steps keep their record", flush=True)
		self.journal = entries
		self.matched = matched
		return True

	# ================
	# root_fingerprint
	#
	# One source root's fingerprint, computed at most once a build, the
	# same way the stamp takes it (variant_stamp.source_fingerprint).
	# ================
	def root_fingerprint(self, root: Path) -> str:
		key = str(root)
		if key not in self._root_fingerprints:
			arguments = self.arguments or {}
			self._root_fingerprints[key] = variant_stamp.source_fingerprint(
				root, arguments.get("native"), arguments.get("imported"), self.digests)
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
		for key, (ran, imported), (closure, scripts) in zip(keys, records, closures):
			files = set(closure) | set(ran) | set(imported)
			functions = None if key[2] is None else dict(key[2])
			self._code_keys[key] = code_key(
				sorted(files), self.code_root, self.environ, frozenset(key[0]), functions, scripts if key[3] else None
			)
		if not self.read_only and len(variant_code.CONTENT_DIGESTS) != self._code_digests:
			variant_code.save_content_digests(variant_stamp.code_digests_path(self.variant))
			self._code_digests = len(variant_code.CONTENT_DIGESTS)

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
		for root in recorded.get("roots", []):
			digest.update(f"root\0{root}\0{self.root_fingerprint(Path(root))}\n".encode("utf-8"))
		for path in sorted(recorded.get("files", {})):
			target = Path(path)
			key = variant_stamp.file_key(target, True, None, self.digests) if target.is_file() else "gone"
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
				roots.add(str(owner))
			elif checkout == path or checkout in path.parents:
				if path.is_file():
					# A module's source is opened by its import, which is not a
					# sign it ran; monitoring says which code did.
					(modules if path.suffix == ".py" else locations).add(code_location(path, checkout))
			elif path.is_file():
				files[text] = variant_stamp.file_key(path, True, None, self.digests)
		started = {
			code_location(Path(path), checkout): sorted(names)
			for path, names in (functions or {}).items() if Path(path).suffix == ".py"
		}
		return {
			"roots": sorted(roots), "code": sorted(locations), "imported": sorted(modules - locations),
			"files": files, "functions": dict(sorted(started.items())), "keying": REACH_KEYING,
		}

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
		return {
			"arguments": step["argumentsKey"], "later": later_key, "code": code,
			"sources": self.sources_key(recorded_reads), "state": state if read is None else read,
		}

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
		self.read_only = True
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
		lines += [(step["name"], "new in the step list: runs") for step in self.steps[self.matched:]]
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
		with build_progress.measure("code-keys"):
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
		# Kept now, not only at finish, so a build that fails later still
		# leaves its source digests for the next one.
		self.digests.save()
		build_progress.add("journal-keys", keyed - coded)
		with build_progress.measure("verify"):
			dirty = self.dirty_step()
		if dirty is not None and dirty < first:
			first = dirty
		self.first = first
		verified = time.perf_counter()
		if first < len(self.journal):
			with build_progress.measure("rollback"):
				self.rollback(first)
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
	# ledger
	#
	# The settle ledger (variant_settle.py), read on first use: the tree
	# as the last successful build left it. It is written only after a
	# build, so it holds for the whole of this one.
	# ================
	def ledger(self) -> dict[str, list]:
		if self._ledger is None:
			self._ledger = variant_settle.load_ledger(variant_settle.ledger_path(self.variant))
		return self._ledger

	# ================
	# held
	#
	# The digest the ledger vouches a tree file holds, or None.
	# ================
	def held(self, relative: str, target: Path) -> str | None:
		try:
			stat = target.stat()
		except OSError:
			return None
		return variant_settle.trusted_digest(self.ledger(), relative, stat.st_size, stat.st_mtime_ns)

	# ================
	# dirty_step
	#
	# The earliest step whose recorded files the tree no longer holds,
	# or None when the tree is exactly the journal's. A file no step
	# recorded is a stray (a failed build's leavings, an outsider's
	# drop): it is removed and names no step. Files whose size and
	# time still match the settle ledger are trusted unread, as
	# settle trusts them; the rest are hashed.
	# ================
	def dirty_step(self) -> int | None:
		expected, owners = self.final_state()
		ledger = dict(self.ledger())
		# A record's stats vouch only for the bytes that record wrote: they
		# are taken for a file only from the entry that wrote it last
		# (owners), whose effect names the sha the tree must hold.
		for index, entry in enumerate(self.journal or []):
			written = dict(entry["effect"])
			for relative, (size, mtime_ns) in (entry.get("stats") or {}).items():
				if owners.get(relative) == index and written.get(relative) == expected.get(relative):
					ledger[relative] = [size, mtime_ns, expected[relative]]
		dirty: int | None = None
		seen: set[str] = set()
		for relative, absolute, stat in variant_settle.content_files(self.variant):
			seen.add(relative)
			sha = expected.get(relative)
			if sha is None:
				absolute.unlink(missing_ok=True)
				continue
			# The ledger's word stands for the bytes, not for the record: a
			# resumed build's records (checkpoint) are newer than the ledger,
			# so a vouched digest is still compared with the expected one.
			held = variant_settle.trusted_digest(ledger, relative, stat.st_size, stat.st_mtime_ns)
			if held is None:
				held = measured_digest(absolute)
			if held != sha and not self.repair(relative, sha) and (dirty is None or owners[relative] < dirty):
				dirty = owners[relative]
		for relative, index in owners.items():
			if relative not in seen and not self.repair(relative, expected[relative]) and (dirty is None or index < dirty):
				dirty = index
		return dirty

	# ================
	# repair
	#
	# Lay one recorded file's bytes back from the blob store: a file an
	# outsider changed, or one a killed step left half written, is the
	# recorded effect's again without rerunning or replaying anything
	# after its step. False when the store lacks the blob; that file's
	# step reruns instead.
	# ================
	def repair(self, relative: str, sha: str) -> bool:
		blob = blob_path(self.variant, sha)
		if not blob.is_file():
			return False
		with build_progress.measure("repair", files=1):
			# A blob is named by its content; one whose bytes no longer
			# hash to its name is corrupt, never laid as the record's.
			if measured_digest(blob) != sha:
				print(f"variant steps: blob {sha[:12]} for {relative} is corrupt; its step reruns", flush=True)
				return False
			lay_blob(self.variant, sha, self.variant / relative)
		return True

	# ================
	# rollback
	#
	# Undo every step from the last down to `first`: each file goes
	# back to the bytes the steps before it left (or goes away), so
	# the walk forward starts from exactly the recorded prefix.
	# ================
	def rollback(self, first: int):
		befores: list[dict[str, str | None]] = []
		current: dict[str, str] = {}
		for entry in self.journal or []:
			befores.append({relative: current.get(relative) for relative, _ in entry["effect"]})
			for relative, sha in entry["effect"]:
				if sha is None:
					current.pop(relative, None)
				else:
					current[relative] = sha
		for index in range(len(self.journal or []) - 1, first - 1, -1):
			for relative, _ in (self.journal or [])[index]["effect"]:
				before = befores[index][relative]
				target = self.variant / relative
				if before is None:
					# Kept, not deleted: a rerun step that lays the same file
					# again takes it back (variant_reuse.py, #4337).
					variant_reuse.stash(self.variant, relative)
				else:
					lay_blob(self.variant, before, target, self.held(relative, target))
		# Directories the undone steps leave empty go with them.
		content = self.variant / variant_settle.CONTENT_ROOT
		if content.is_dir():
			for folder, _, _ in os.walk(content, topdown=False):
				if Path(folder) != content:
					try:
						Path(folder).rmdir()
					except OSError:
						pass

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
		started = time.perf_counter()
		name = self.steps[index]["name"]
		build_progress.begin_step(name)
		self.budget.arm(f"step {name}")
		profiler = None
		if self.profile == name:
			import cProfile
			profiler = cProfile.Profile()
			profiler.enable()
		try:
			value, how = self.settle_step(index)
			self.checkpoint()
		finally:
			self.budget.disarm()
			build_progress.end_step()
			if profiler is not None:
				profiler.disable()
				print_profile(profiler, f"step {name}")
		# One line a step, so a slow build names the step that cost it (#4251),
		# and its phases under it, so the line says what the time was.
		print(f"step {name}: {how} in {time.perf_counter() - started:.1f} s", flush=True)
		for line in build_progress.tally_lines(f"step {name}", build_progress.take_step_tally()):
			print(line, flush=True)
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
		entry = None if self.fresh or index >= self.matched else self.journal[index]
		if entry is not None and index < self.first:
			self.records.append(self.reached_entry(step, entry))
			self.advance(entry["effect"])
			return decode_result(entry["result"], self.variant), "current"
		# Every earlier step is settled, so their results are in hand.
		later = tuple(step["later"]()) if step["later"] else ()
		later_key = arguments_digest(later) if later else ""
		now = None if entry is None else self.key_parts(step, entry.get("reads"), self.state, later_key, self.tree)
		if now is not None and entry.get("key") == parts_key(step["name"], now):
			replayed = self.replay(step, entry)
			if replayed is not None:
				return replayed
		if now is not None:
			# Said, not silent: r204l's rebuild reran avatars-v1696 with no
			# source or script changed, and nothing named the part that moved.
			was = entry.get("parts") or {}
			moved = [name for name in now if was.get(name) != now[name]] if was else ["result not journaled"]
			print(f"step {step['name']}: stale: {', '.join(moved)}", flush=True)
		arguments = step["arguments"] + later
		before = snapshot(self.variant)
		# The step is a transaction over the committed tree: until its
		# record is checkpointed, anything that stops it (a raise, the
		# budget's interrupt) takes its writes back here, and a kill is
		# taken back by the next build's verify (repair_tree). Either
		# way the steps committed before it stand.
		try:
			with build_progress.measure("importer"):
				value, reads, code, imported, functions, tree_reads = record_run(
					lambda: step["function"](*arguments), self.variant
				)
			after = snapshot(self.variant)
			with build_progress.measure("effect") as span:
				effect = effect_between(self.variant, before, after, self.ledger())
				span.files = len(effect)
		except BaseException:
			with build_progress.measure("discard"):
				self.discard(before)
			raise
		classified = {**self.classify_reads(reads, code, imported, functions), "tree": tree_reads}
		try:
			with build_progress.measure("key"):
				encoded = encode_result(value, self.variant)
				parts = self.key_parts(step, classified, self.state, later_key, self.tree)
				key = parts_key(step["name"], parts)
		except Unrecordable as refusal:
			# Said, not silent: the skills step reran on every build for an
			# int-keyed summary nobody saw (#4251).
			print(f"step {step['name']}: not journaled ({refusal}); it runs on every build", flush=True)
			encoded, key, parts = None, None, None
		self.advance(effect)
		self.records.append({
			"name": step["name"], "key": key, "parts": parts, "reads": classified, "effect": effect,
			"result": encoded, "laterKey": later_key, "stats": effect_stats(effect, after),
		})
		return value, "ran"

	# ================
	# replay
	#
	# Lay a step's recorded effect back, or None when a blob it needs is
	# missing or corrupt: whatever it had laid is discarded and the step
	# runs instead.
	# ================
	def replay(self, step: dict, entry: dict):
		try:
			with build_progress.measure("replay", files=len(entry["effect"])):
				for relative, sha in entry["effect"]:
					target = self.variant / relative
					if sha is None:
						target.unlink(missing_ok=True)
					else:
						lay_blob(self.variant, sha, target, self.held(relative, target))
		except (CorruptBlob, FileNotFoundError) as missing:
			print(f"step {step['name']}: cannot replay ({missing}); it runs", flush=True)
			# Only the effect's own paths were touched: each goes back to
			# its committed bytes, or goes, with no walk of the tree.
			for relative, _ in entry["effect"]:
				committed = self.tree.files.get(relative.casefold())
				target = self.variant / relative
				if committed is None:
					target.unlink(missing_ok=True)
				else:
					lay_blob(self.variant, committed, target)
			return None
		self.records.append({**self.reached_entry(step, entry), "stats": laid_stats(self.variant, entry["effect"])})
		self.advance(entry["effect"])
		return decode_result(entry["result"], self.variant), "replayed"

	# ================
	# discard
	#
	# Take back what a step that did not commit wrote: every file whose
	# size or time moved since before goes back to its committed bytes
	# (from the blob store, which holds every recorded effect), and every
	# file it added goes. Costs what the step touched, not the tree.
	# ================
	def discard(self, before: dict):
		after = snapshot(self.variant)
		restored = removed = 0
		for relative in set(before) | set(after):
			old, new = before.get(relative), after.get(relative)
			if old is not None and new is not None and old[:2] == new[:2]:
				continue
			target = self.variant / relative
			sha = self.tree.files.get(relative.casefold())
			if sha is None:
				target.unlink(missing_ok=True)
				removed += 1
			else:
				lay_blob(self.variant, sha, target)
				restored += 1
		print(f"variant steps: discarded the stopped step's writes: {restored} restored, {removed} removed", flush=True)

	# ================
	# checkpoint
	#
	# The record of the step just settled, appended to the build's
	# checkpoint (checkpoint_path) and flushed to disk before the next
	# step starts. The file is begun afresh on the build's first record,
	# not at begin: a build that stops before settling any step leaves
	# the last one's checkpoint in force, which still matches the tree
	# its rollback was undoing. Each line holds one step's effect, so a
	# step costs the checkpoint what that step changed.
	# ================
	def checkpoint(self):
		path = checkpoint_path(self.variant)
		mode = "a"
		if not self._checkpointing:
			path.parent.mkdir(parents=True, exist_ok=True)
			mode = "w"
		with build_progress.measure("checkpoint"):
			with open(path, mode, encoding="utf-8", newline="\n") as handle:
				if mode == "w":
					header = {"format": CHECKPOINT_FORMAT, "version": JOURNAL_VERSION, "arguments": self.arguments}
					handle.write(json.dumps(header, separators=(",", ":"), sort_keys=True) + "\n")
				handle.write(json.dumps(self.records[-1], separators=(",", ":"), sort_keys=True) + "\n")
				handle.flush()
				os.fsync(handle.fileno())
		self._checkpointing = True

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
	# finish
	#
	# Journal the build that succeeded, in the state beside the tree.
	# ================
	def finish(self):
		self.digests.save()
		with build_progress.measure("journal"):
			state_document.write_document(
				journal_path(self.variant), JOURNAL_FORMAT, "journal",
				{"arguments": self.arguments, "steps": self.records}, JOURNAL_VERSION
			)
		# The ledger the next build's verification trusts is settled here,
		# over the tree the journal now describes (the build's own settle
		# in main() afterwards finds nothing left to do).
		with build_progress.measure("settle") as span:
			settled = variant_settle.settle(self.variant)
			span.files = settled["hashed"]
		with build_progress.measure("reuse-clear"):
			variant_reuse.clear(self.variant)
		# The journal now holds every step; a checkpoint left beside it
		# would resume a build that did not stop.
		checkpoint_path(self.variant).unlink(missing_ok=True)
		write_phases(self.variant)
