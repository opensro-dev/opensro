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
the settle ledger. A blob is a hard link to the file it names, never a
second copy (variant_blobs.py): a byte is on disk once.

This module is the runner. What a journal entry is made of and how it
is digested is variant_journal.py's; running one step with the recorders
on is variant_recorder.py's.

===========================================================================
"""
from __future__ import annotations

import cProfile
import concurrent.futures
import hashlib
import io
import os
import pstats
import time
import typing
from datetime import datetime, timezone
from pathlib import Path

from core import state_document
from core import build_progress
from variant import variant_settle
from variant import variant_stamp
from variant import variant_reuse
from variant import variant_tree_reads
from variant import variant_blobs
from variant import variant_codec
from variant import variant_recorder
from variant import variant_snapshot
from core import action_deadline
from core import child_outputs
from variant import variant_code
from core import published_ids
from core import digest_cache
from variant.variant_code import (
	code_key_parts, code_location, code_path, flag_values, frozen_functions, is_installed_code, parts_code_key,
)
from variant.variant_journal import (
	EMPTY_STATE, JOURNAL_FIELD, JOURNAL_FORMAT, JOURNAL_VERSION, PIN_PART, REACH_KEYING, STATE_PART,
	arguments_digest, chain, effects_state, journal_path, moved_code, moved_parts, parts_key, portable_journal,
)
from core.sro_paths import REPO_ROOT, tree_state_root
from core import build_env

# Threads storing one step's effect (effect_between): the stores wait on
# the disk, so more threads than cores still help.
EFFECT_STORE_THREADS = 16
# How a step was brought to its journaled state (Runner.settle_step).
CURRENT = "current"
REPLAYED = "replayed"
RAN = "ran"
STALE_PREFIX = "stale: "
# The key part that is a step's code, and where a journal entry keeps
# what that part was made of ({"parts": components, "values": flag
# values}; variant_code.code_key_parts, flag_values).
CODE_PART = "code"
CODE_COMPONENTS = "codeParts"
# How many moved code components a step's stale line names; the log
# beside the journal (STALE_LOG_NAME) holds every one.
CODE_CHANGES_SHOWN = 3
# Every stale verdict of every build, a line a moved component: the
# record of what a rebuild was paid for.
STALE_LOG_NAME = "variant-stale-steps.log"
# Key parts of a step with no record: sentinels nothing matches.
UNRECORDED = "unrecorded"
# What a loose source file that is gone keys as.
GONE = "gone"
# The pin part of a step that read the whole pin.
WHOLE_PIN = "whole"
PYTHON_SUFFIX = ".py"
# Compiled caches follow their source and are not recorded.
COMPILED_CACHE = "__pycache__"
# What one path a run read is to the journal (Runner.read_class).
ROOT_READ = "root"
CODE_READ = "code"
MODULE_READ = "module"
FILE_READ = "file"
# Why a step's writes cannot be told from its write log.
PACKAGE_CODE_RAN = "ran installed package code"
# The rows a step's profile prints (--profile-phase).
PROFILE_ROWS = 25
# A first snapshot shorter than this is not worth a word in the step's line.
SNAPSHOT_NOTE_SECONDS = 0.05
# A step's record (classifying its reads, keying it, journaling it) and the
# build's finish are named with their parts once they take this long. The
# staging build of 2026-12-03 spent up to 114 s in one step after its
# "importer, effect" line and 49 s after its last step, with no line for
# either (#5204).
RECORD_NOTE_SECONDS = 1.0
MEBIBYTE = 1048576


#============================================================================
# Effects: what one step did to the tree
#============================================================================


# ================
# Stored
#
# What storing one changed file came to: its sha, whether its writer had
# named it (else it was read back), whether it was relinked onto bytes
# the store already held, and its size.
# ================
class Stored(typing.NamedTuple):
	sha: str
	named: bool
	relinked: bool
	size: int


# ================
# EffectTally
#
# How one step's effect was recorded, for the step's line: the files
# their writer named, those that had to be read back to be hashed, and
# the paths relinked onto stored bytes (their snapshot rows are stale).
# ================
class EffectTally:
	def __init__(self):
		self.named = 0
		self.read_back = 0
		self.read_back_bytes = 0
		self.relinked: list[str] = []

	# ================
	# count
	# ================
	def count(self, relative: str, stored: Stored) -> None:
		self.named += stored.named
		self.read_back += not stored.named
		self.read_back_bytes += 0 if stored.named else stored.size
		if stored.relinked:
			self.relinked.append(relative)

	# ================
	# note
	# ================
	def note(self) -> str:
		"""The tally's part of a step's line: nothing when every file was named by its writer."""
		if not self.read_back:
			return ""
		return f", {self.read_back} read back ({self.read_back_bytes / MEBIBYTE:.1f} MB)"


# ================
# effect_between
#
# The rows one step changed between two snapshots: [path, sha] for a
# file it left, [path, None] for one it removed. Each file it left joins
# the store as it is found (variant_blobs.store_tree_file). named is the
# write log's word on the files a managed writer laid: such a file is
# never opened here. tally, when given, counts how each file was
# recorded.
# ================
def effect_between(variant_root: Path, before: dict, after: dict, named: dict | None = None,
		tally: EffectTally | None = None) -> list[list]:
	relatives = sorted(set(before) | set(after))
	changed = [relative for relative in relatives if row_moved(before.get(relative), after.get(relative))]
	stored = [relative for relative in changed if relative in after]
	if not stored:
		return [[relative, None] for relative in changed]
	# Each store waits on the file system, not the CPU, so the stores run
	# side by side.
	variant_blobs.load_digests(variant_root)
	with concurrent.futures.ThreadPoolExecutor(max_workers=EFFECT_STORE_THREADS) as pool:
		results = pool.map(lambda relative: store_row(variant_root, after[relative], named or {}), stored)
		blobbed = dict(zip(stored, results))
	for relative in [relative for relative in stored if tally is not None]:
		tally.count(relative, blobbed[relative])
	return [[relative, blobbed[relative].sha if relative in blobbed else None] for relative in changed]


# ================
# store_row
#
# One changed file joined to the store. The writer's word is taken only
# for the file as it stood when the word was given: a row whose size or
# time has moved since is read back.
# ================
def store_row(variant_root: Path, row: tuple, named: dict) -> Stored:
	size, mtime_ns, path = row[:variant_snapshot.PATH_FIELD + 1]
	word = named.get(os.path.normcase(os.path.abspath(path)))
	sha = word[0] if word is not None and word[1:] == (size, mtime_ns) else None
	stored_sha, relinked = variant_blobs.store_tree_file(variant_root, Path(path), sha)
	return Stored(stored_sha, sha is not None, relinked, size)


# ================
# row_moved
# ================
def row_moved(old, new) -> bool:
	"""Whether a file's snapshot row moved: gone, new, or another size or time."""
	if old is None or new is None:
		return True
	return old[:variant_snapshot.IDENTITY_FIELDS] != new[:variant_snapshot.IDENTITY_FIELDS]


# ================
# ran_package_code
#
# Whether a run's own code holds an installed package's file whose
# writes cannot be known (child_outputs' read-only list aside).
# ================
def ran_package_code(code: list[str]) -> bool:
	return any(
		os.path.normcase(path).startswith(package) and not child_outputs.read_only_package(path, package)
		for path in code for package in variant_tree_reads.PACKAGE_CODE
	)


# ================
# resolved_read
# ================
def resolved_read(raw: str) -> Path | None:
	"""A read path resolved, or None for one that cannot be."""
	try:
		return Path(raw).resolve()
	except (OSError, RuntimeError):
		return None


# ================
# remove_empty_folders
#
# Every directory below content that holds nothing, deepest first, so a
# folder left holding only empty folders goes too.
# ================
def remove_empty_folders(content: Path) -> None:
	if not content.is_dir():
		return
	folders = [Path(folder) for folder, _, _ in os.walk(content, topdown=False)]
	for folder in [folder for folder in folders if folder != content]:
		remove_if_empty(folder)


# ================
# remove_if_empty
# ================
def remove_if_empty(folder: Path) -> None:
	try:
		folder.rmdir()
	except OSError:
		pass


# ================
# print_profile
# ================
def print_profile(name: str, profiler) -> None:
	"""Where a profiled step's time went (--profile-phase); nothing without a profiler."""
	if profiler is None:
		return
	profiler.disable()
	stream = io.StringIO()
	pstats.Stats(profiler, stream=stream).sort_stats("cumulative").print_stats(PROFILE_ROWS)
	print(f"profile of step {name}:\n{stream.getvalue()}", flush=True)


# ================
# lap
# ================
def lap(clock: list[float], seconds: dict[str, float], name: str) -> None:
	"""The time since the last lap, kept under a name; clock holds the last lap's time."""
	now = time.perf_counter()
	seconds[name] = now - clock[0]
	clock[0] = now


# ================
# append_lines
# ================
def append_lines(path, lines: list[str]) -> None:
	"""Lines added to a log file; a log that cannot be written never stops a build."""
	try:
		path.parent.mkdir(parents=True, exist_ok=True)
		path.open("a", encoding="utf-8").write("".join(line + "\n" for line in lines))
	except OSError:
		pass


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
		# What the step that just ran cost to record, by part (say_record).
		self.record_seconds: dict[str, float] = {}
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
		# The sha256 of each source file the keys read, kept beside the
		# journal by (size, mtime) (digest_cache.py, the stamp's own
		# record): an unchanged file keys unread. Without it every step's
		# key re-read what earlier steps had hashed, 61 of explain's 124 s
		# on the release staging (#5204 item 12). Saved with the journal.
		self._source_digests = digest_cache.DigestCache(variant_stamp.source_digests_path(self.variant))
		# Set while explain judges the steps: it reports, it never writes
		# (a dry run on a staging another build owns, #5204 item 12).
		self.explaining = False
		self._code_keys: dict[tuple[str, ...], str] = {}
		# What each code key is made of, by the same record (closure_code_key).
		self._code_parts: dict[tuple[str, ...], dict[str, str]] = {}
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
			"argumentsKey": arguments_digest(tuple(arguments), self.key_roots()),
			"roots": [variant_stamp.portable_path(Path(root), self.variant) for root in roots],
		})

	# ================
	# index
	#
	# A registered step's position, by name: the builder takes each
	# result by name, so a step added or split never shifts the others.
	# ================
	def index(self, name: str) -> int:
		position = next((position for position, step in enumerate(self.steps) if step["name"] == name), None)
		if position is None:
			raise KeyError(f"no variant step {name}")
		return position

	# ================
	# key_roots
	# ================
	def key_roots(self) -> tuple:
		"""The roots a path argument keys relative to: the variant, the checkout, each source root."""
		return (self.variant, self.code_root, *self.roots)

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
		body = state_document.read_document(journal_path(self.variant), JOURNAL_FORMAT, JOURNAL_FIELD, JOURNAL_VERSION)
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
		return arguments_digest(values, path_text=self.legacy_path_text)

	# ================
	# legacy_path_text
	# ================
	def legacy_path_text(self, value: Path) -> str:
		"""A path argument's absolute text when the older journal was written."""
		staging = self.variant.resolve().parent
		try:
			return str(self.legacy_staging / value.resolve().relative_to(staging))
		except ValueError:
			return str(value)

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
			modern["laterKey"] = parts["later"] = arguments_digest(later, self.key_roots())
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
				root, arguments.get("native"), arguments.get("imported"), self._source_digests)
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
		records = [
			([code_path(location, self.code_root) for location in ran],
				[code_path(location, self.code_root) for location in imported])
			for ran, imported, _, _ in keys
		]
		closures = variant_stamp.module_closures(
			[([f for f in ran if f.is_file()], [f for f in imported if f.is_file()]) for ran, imported in records],
			self.repository_root,
		)
		parsed = len(variant_code.CONTENT_DIGESTS)
		with variant_code.one_reading():
			self._code_keys.update({
				key: self.closure_code_key(key, record, closure)
				for key, record, closure in zip(keys, records, closures)
			})
		if len(variant_code.CONTENT_DIGESTS) != parsed and not self.explaining:
			# Kept at once, not at the first checkpoint: a start stopped at its
			# budget parsed the same files again on every try and never got
			# further (#4337).
			variant_code.save_content_digests(variant_stamp.code_digests_path(self.variant))

	# ================
	# closure_code_key
	# ================
	def closure_code_key(self, key: tuple, record: tuple, closure: tuple) -> str:
		"""One record's code key over its closure: the files, the functions that started, the scripts reached."""
		ran, imported = record
		files, scripts = closure
		functions = None if key[2] is None else dict(key[2])
		self._code_parts[key] = code_key_parts(
			sorted(set(files) | set(ran) | set(imported)), self.code_root, self.environ, frozenset(key[0]), functions,
			scripts if key[3] else None
		)
		return parts_code_key(self._code_parts[key])

	# ================
	# code_components
	#
	# A step's code key taken apart, as its journal entry keeps it: every
	# component of the key (each code file, each flag) and each flag's
	# value, as this checkout and this environment key the step's
	# recorded reads now. None for a step with no record.
	# ================
	def code_components(self, reads: dict | None) -> dict | None:
		if reads is None:
			return None
		key = (
			tuple(reads.get("code", [])), tuple(reads.get("imported", [])), frozen_functions(reads.get("functions")),
			reads.get("keying") == REACH_KEYING,
		)
		if key not in self._code_parts:
			self.key_code([key])
		parts = self._code_parts[key]
		return {"parts": parts, "values": flag_values(parts, self.environ)}

	# ================
	# stale_text
	#
	# What a stale step says: the key parts that moved, and for its code
	# the components that moved (the first CODE_CHANGES_SHOWN on the line,
	# every one in the log). "stale: code" alone named nothing: all 55
	# steps of a finished staging read so on 2026-12-03, and the cause was
	# guessed three times before it was measured.
	# ================
	def stale_text(self, step: dict, entry: dict, now: dict, skip=()) -> str:
		moved = moved_parts(entry.get("parts") or {}, now, skip)
		if CODE_PART not in moved:
			self.log_stale(step["name"], moved, [])
			return STALE_PREFIX + ", ".join(moved)
		changes = moved_code(entry.get(CODE_COMPONENTS), self.code_components(entry.get("reads")))
		if self.explaining:
			# A dry run writes nothing (#5204 item 12): its line names every
			# moved component instead of leaving the rest to the log.
			return f"{STALE_PREFIX}{', '.join(moved)} [{'; '.join(changes)}]"
		self.log_stale(step["name"], moved, changes)
		more = len(changes) - CODE_CHANGES_SHOWN
		shown = "; ".join(changes[:CODE_CHANGES_SHOWN]) + (f"; and {more} more ({STALE_LOG_NAME})" if more > 0 else "")
		return f"{STALE_PREFIX}{', '.join(moved)} [{shown}]"

	# ================
	# log_stale
	#
	# One stale verdict into the log beside the journal: the step, the
	# parts that moved, and a line for every code component that moved.
	# Best effort: a log that cannot be written never stops a build. A dry
	# run (explain) logs nothing: it writes nothing (#5204 item 12).
	# ================
	def log_stale(self, name: str, moved: list[str], changes: list[str]) -> None:
		if self.explaining:
			return
		stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
		lines = [f"{stamp} step {name}: {STALE_PREFIX}{', '.join(moved)}"] + [f"{stamp} step {name}:   {change}" for change in changes]
		append_lines(tree_state_root(self.variant) / STALE_LOG_NAME, lines)

	# ================
	# key_journal_code
	#
	# Every journaled step's code key at once, before begin or explain
	# walks the steps: one Node start for the build instead of one a step.
	# A record keyed before scripts were keyed by reach is judged as it
	# was keyed, and upgraded (reached_entry) once it holds: both keys.
	# ================
	def key_journal_code(self):
		reads = [entry.get("reads") or {} for entry in self.journal or []]
		records = [
			(tuple(read.get("code", [])), tuple(read.get("imported", [])), frozen_functions(read.get("functions")),
				read.get("keying") == REACH_KEYING)
			for read in reads
		]
		wanted = [record[:3] + (reach,) for record in records for reach in {record[3], True}]
		keys = list(dict.fromkeys(key for key in wanted if key not in self._code_keys))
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
			return UNRECORDED
		digest = hashlib.sha256()
		# A root keys under the text its record was taken with (rootKeys,
		# portable_journal), in that text's order, and is read where it is now.
		keyed = recorded.get("rootKeys") or {}
		for label, root in sorted((keyed.get(root, root), root) for root in recorded.get("roots", [])):
			located = variant_stamp.located_path(root, self.variant)
			digest.update(f"root\0{label}\0{self.root_fingerprint(located)}\n".encode("utf-8"))
		for path in sorted(recorded.get("files", {})):
			target = Path(path)
			key = variant_stamp.file_key(target, True, None, self._source_digests) if target.is_file() else GONE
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
		resolved = [path for path in (resolved_read(raw) for raw in reads) if path is not None]
		classes = [found for found in (self.read_class(path, own, checkout) for path in resolved) if found is not None]
		roots = {value for kind, value in classes if kind == ROOT_READ}
		locations = {code_location(Path(path), checkout) for path in code}
		locations |= {value for kind, value in classes if kind == CODE_READ}
		modules = {code_location(Path(path), checkout) for path in imported}
		modules |= {value for kind, value in classes if kind == MODULE_READ}
		files = {str(path): variant_stamp.file_key(path, True) for kind, path in classes if kind == FILE_READ}
		started = {
			code_location(Path(path), checkout): sorted(names)
			for path, names in (functions or {}).items() if Path(path).suffix == PYTHON_SUFFIX
		}
		return {
			"roots": sorted(roots), "code": sorted(locations), "imported": sorted(modules - locations),
			"files": files, "functions": dict(sorted(started.items())), "keying": REACH_KEYING,
		}

	# ================
	# read_class
	#
	# What one resolved path a run read is to the journal, with the value
	# it records: a source root (the root, portable), a checkout data file
	# (its location), a checkout module (its location: a module's source is
	# opened by its import, which is not a sign it ran; monitoring says
	# which code did), a loose file (the path). None for the variant's own
	# files, installed code, compiled caches and paths that are no file.
	# ================
	def read_class(self, path: Path, own: str, checkout: Path) -> tuple | None:
		text = str(path)
		if text.startswith(own) or is_installed_code(text) or COMPILED_CACHE in path.parts:
			return None
		owner = next((root for root in self.roots if path == root or root in path.parents), None)
		if owner is not None:
			return ROOT_READ, variant_stamp.portable_path(owner, self.variant)
		if not path.is_file():
			return None
		if checkout != path and checkout not in path.parents:
			return FILE_READ, path
		return (MODULE_READ if path.suffix == PYTHON_SUFFIX else CODE_READ), code_location(path, checkout)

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
		if published_ids.observation_key(pin) is not None:
			code.discard(location)
			files.pop(location, None)
			return {**recorded, "code": sorted(code), "files": files, PIN_PART: pin}
		if inside:
			code.add(location)
		elif resolved.is_file():
			files[location] = variant_stamp.file_key(resolved, True)
		return {**recorded, "code": sorted(code), "files": files}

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
		code = UNRECORDED if recorded_reads is None else self.recorded_code_key(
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
		if recorded_reads is not None and recorded_reads.get(PIN_PART):
			parts[PIN_PART] = published_ids.observation_key(recorded_reads[PIN_PART]) or WHOLE_PIN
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
		self.explaining = True
		self.key_journal_code()
		for step, entry in zip(self.steps[:self.matched], self.journal):
			lines.append((step["name"], self.placed_verdict(step, entry, state, tree)))
			state = chain(state, entry["effect"])
			tree.apply(entry["effect"])
		return lines + [(step["name"], self.behind_verdict(step, state)) for step in self.steps[self.matched:]]

	# ================
	# placed_verdict
	# ================
	def placed_verdict(self, step: dict, entry: dict, state: str, tree) -> str:
		"""The verdict of a step that keeps its place in the list, against the tree in front of it."""
		now = self.key_parts(step, entry.get("reads"), state, entry.get("laterKey", ""), tree)
		if parts_key(step["name"], now) == entry.get("key"):
			return CURRENT
		return self.stale_text(step, entry, now)

	# ================
	# behind_verdict
	#
	# The verdict of a step behind a change in the list. What the steps in
	# front of it will leave is not known until they settle, so only the
	# parts that do not depend on the tree are judged.
	# ================
	def behind_verdict(self, step: dict, state: str) -> str:
		entry = self.behind.get(step["name"])
		if entry is None:
			return "new in the step list: runs"
		now = self.key_parts(step, entry.get("reads"), state, entry.get("laterKey", ""), None)
		if moved_parts(entry.get("parts") or {}, now, skip=(STATE_PART,)):
			return self.stale_text(step, entry, now, skip=(STATE_PART,))
		return "moved in the step list: laid back from the store if what it read is unchanged"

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

	# ================
	# begin_action
	# ================
	def begin_action(self, force: bool = False):
		# What an earlier build kept and never took back is stale now.
		variant_reuse.clear(self.variant)
		self.fresh = force or self.journal is None
		if self.fresh:
			self.first = 0
			return
		started = time.perf_counter()
		self.key_journal_code()
		coded = time.perf_counter()
		first = self.held_steps()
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
	# held_steps
	#
	# How many steps, from the front, keep both their place in the list
	# and their key. A changed step list ends what can replay at the last
	# shared step (matched); the rollback undoes every recorded step from
	# the count returned. Over a prefix that still matches, every earlier
	# result is the journal's, so the arguments they supplied are the
	# recorded ones.
	# ================
	def held_steps(self) -> int:
		state, tree = EMPTY_STATE, variant_tree_reads.TreeView()
		held = 0
		while held < self.matched and self.entry_holds(held, state, tree):
			state = chain(state, self.journal[held]["effect"])
			tree.apply(self.journal[held]["effect"])
			held += 1
		return held

	# ================
	# entry_holds
	# ================
	def entry_holds(self, index: int, state: str, tree) -> bool:
		step, entry = self.steps[index], self.journal[index]
		return entry.get("key") == self.key_of(step, entry.get("reads"), state, entry.get("laterKey", ""), tree)

	# ================
	# final_state
	#
	# ({relative path: sha} the journal's build left, each path's
	# owning step index).
	# ================
	def final_state(self) -> tuple[dict[str, str], dict[str, int]]:
		return effects_state(self.journal or [])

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
		files = variant_settle.content_files(self.variant)
		for relative, absolute, _ in [item for item in files if item[0] not in expected]:
			absolute.unlink(missing_ok=True)
			self.touched.add(relative)
		recorded = [item for item in files if item[0] in expected]
		changed = [item[0] for item in recorded if not self.holds_recorded(ledger, item, expected[item[0]])]
		seen = {relative for relative, _, _ in files}
		missing = [relative for relative in owners if relative not in seen]
		dirty: int | None = None
		for relative in changed + missing:
			dirty = self.repair(relative, expected[relative], owners[relative], dirty)
		if self.repaired:
			print(f"variant: tree check laid {self.repaired} changed or missing files back from the store", flush=True)
		return dirty

	# ================
	# holds_recorded
	#
	# Whether a tree file holds the bytes the journal names. The ledger
	# vouches for a file only for the bytes the journal expects: a
	# matching time over another digest is no match, and the file is
	# hashed.
	# ================
	def holds_recorded(self, ledger: dict, item: tuple, sha: str) -> bool:
		relative, absolute, stat = item
		if variant_settle.trusted_digest(ledger, relative, stat.st_size, stat.st_mtime_ns) == sha:
			return True
		return variant_blobs.identity_digest(self.variant, absolute, stat) == sha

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
		# A file whose blob no longer holds its bytes cannot be laid back:
		# the step that wrote it is undone too, and the walk starts there.
		before_first, touched, lost = self.undo_plan(first)
		while lost:
			first = min(lost)
			before_first, touched, lost = self.undo_plan(first)
		self.touched.update(touched)
		for relative in [relative for relative in touched if relative in before_first]:
			variant_blobs.lay_blob(self.variant, before_first[relative], self.variant / relative)
		removed = {relative for relative in touched if relative not in before_first}
		# Kept, not deleted: a rerun step that lays the same file again
		# takes it back (variant_reuse.py, #4337).
		for relative in variant_reuse.stash_folders(self.variant, removed, variant_settle.CONTENT_ROOT):
			variant_reuse.stash_tree(self.variant, relative)
		for relative in removed:
			variant_reuse.stash(self.variant, relative)
		# Directories the undone steps leave empty go with them.
		remove_empty_folders(self.variant / variant_settle.CONTENT_ROOT)
		return first

	# ================
	# undo_plan
	#
	# What undoing the steps from `first` takes: the tree as it stood
	# before step first, every path a later step touched (each goes
	# straight to that state: a file two undone steps changed is not laid
	# back once and then stashed), and the owning steps of the files whose
	# blobs are gone.
	# ================
	def undo_plan(self, first: int) -> tuple[dict[str, str], dict[str, None], list[int]]:
		journal = self.journal or []
		before_first, owner = effects_state(journal[:first])
		touched = dict.fromkeys(relative for entry in journal[first:] for relative, _ in entry["effect"])
		kept = [relative for relative in touched if relative in before_first]
		lost = [owner[relative] for relative in kept if not variant_blobs.blob_intact(self.variant, before_first[relative])]
		return before_first, touched, lost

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
		name = self.steps[index]["name"]
		started = time.perf_counter()
		self.budget.arm(f"step {name}")
		profiler = cProfile.Profile() if self.profile == name else None
		if profiler is not None:
			profiler.enable()
		try:
			value, how = self.watched_step(index)
		finally:
			self.budget.disarm()
			print_profile(name, profiler)
		# One line a step, so a slow build names the step that cost it (#4251).
		print(f"step {name}: {how} in {time.perf_counter() - started:.1f} s", flush=True)
		if name == self.stop_after:
			raise StepReached(name)
		return value

	# ================
	# watched_step
	#
	# One step under the action deadline (action_deadline.py): key
	# evaluation, the snapshot, the importer, the effect record, the blob
	# store and the checkpoint, not the importer alone. The driver's
	# budget (--budget) arms alongside it for the phases the deadline does
	# not name.
	# ================
	def watched_step(self, index: int):
		name = self.steps[index]["name"]
		with action_deadline.Watch(name, tree_state_root(self.variant)):
			return self.checkpointed_step(index)

	# ================
	# checkpointed_step
	# ================
	def checkpointed_step(self, index: int):
		"""One step settled; a step that ran is journaled at once (checkpoint)."""
		value, how = self.named_step(index)
		if how == RAN:
			journaling = time.perf_counter()
			self.checkpoint()
			self.say_record(self.steps[index]["name"], time.perf_counter() - journaling)
		return value, how

	# ================
	# say_record
	#
	# What a step cost after its importer and effect: classifying what it
	# read, keying it, and journaling it. Said once it is worth a line.
	# ================
	def say_record(self, name: str, journal_seconds: float) -> None:
		parts = {**self.record_seconds, "journal": journal_seconds}
		total = sum(parts.values())
		if total < RECORD_NOTE_SECONDS:
			return
		shown = ", ".join(f"{part} {seconds:.1f} s" for part, seconds in parts.items())
		print(f"step {name}: record {total:.1f} s ({shown})", flush=True)

	# ================
	# named_step
	# ================
	def named_step(self, index: int):
		"""One step settled, with the build's progress naming it while it runs."""
		build_progress.begin_step(self.steps[index]["name"])
		try:
			return self.settle_step(index)
		finally:
			build_progress.end_step()

	# ================
	# settle_step
	#
	# One step brought to its journaled state: kept (current), its effect
	# laid back down (replayed), or its importer run (ran).
	# ================
	def settle_step(self, index: int):
		step = self.steps[index]
		entry = self.recorded_entry(index)
		if entry is not None and index < self.first:
			return self.keep_step(step, entry), CURRENT
		# Every earlier step is settled, so their results are in hand.
		later = tuple(step["later"]()) if step["later"] else ()
		later_key = arguments_digest(later, self.key_roots()) if later else ""
		if entry is not None:
			entry = self.modern_entry(step, entry, later)
		now = None if entry is None else self.key_parts(step, entry.get("reads"), self.state, later_key, self.tree)
		if now is not None and self.replayable(step, entry, now):
			return self.replay_step(step, entry), REPLAYED
		if now is not None:
			# Said, not silent: r204l's rebuild reran avatars-v1696 with no
			# source or script changed, and nothing named the part that moved.
			print(f"step {step['name']}: {self.stale_text(step, entry, now)}", flush=True)
		return self.run_step(step, later, later_key), RAN

	# ================
	# recorded_entry
	# ================
	def recorded_entry(self, index: int) -> dict | None:
		"""The journal's entry for a step: by place while the lists match, by name behind a change."""
		if self.fresh:
			return None
		if index < self.matched:
			return self.journal[index]
		# Behind a change in the step list: judged by its own key, against
		# the tree the steps in front of it really left.
		return self.behind.get(self.steps[index]["name"])

	# ================
	# keep_step
	# ================
	def keep_step(self, step: dict, entry: dict):
		"""A step in front of the first moved one: the journal's word is enough."""
		if self.legacy_staging is not None and step["later"]:
			entry = self.modern_entry(step, entry, tuple(step["later"]()))
		self.records.append(self.reached_entry(step, entry))
		self.advance(entry["effect"])
		return variant_codec.decode_result(entry["result"], self.variant)

	# ================
	# replayable
	#
	# Whether a step's key still matches and the store can lay its effect.
	# A replay lays the effect from the store; with a blob gone it cannot,
	# so the step runs (a cleared or damaged store).
	# ================
	def replayable(self, step: dict, entry: dict, now: dict) -> bool:
		if entry.get("key") != parts_key(step["name"], now):
			return False
		return variant_blobs.blobs_present(self.variant, entry["effect"])

	# ================
	# replay_step
	# ================
	def replay_step(self, step: dict, entry: dict):
		"""A step whose key held: its recorded effect laid onto the rolled-back tree."""
		for relative, sha in entry["effect"]:
			self.lay_row(relative, sha)
		self.records.append(self.reached_entry(step, entry))
		self.advance(entry["effect"])
		return variant_codec.decode_result(entry["result"], self.variant)

	# ================
	# lay_row
	# ================
	def lay_row(self, relative: str, sha: str | None) -> None:
		self.touched.add(relative)
		target = self.variant / relative
		if sha is None:
			target.unlink(missing_ok=True)
			return
		variant_blobs.lay_blob(self.variant, sha, target)

	# ================
	# run_step
	#
	# A step whose key moved: its importer run with the recorders on, the
	# effect taken from the tree's snapshot view, and the record the next
	# build judges it by.
	# ================
	def run_step(self, step: dict, later: tuple, later_key: str):
		arguments = step["arguments"] + later
		started = time.perf_counter()
		if self.view is None:
			self.view = variant_snapshot.SnapshotView(self.variant)
		before = self.view.copy()
		viewed = time.perf_counter()
		value, reads, code, imported, functions, tree_reads = variant_recorder.record_run(
			lambda: step["function"](*arguments), self.variant
		)
		ran = time.perf_counter()
		last = variant_recorder.last_run()
		log = last["writes"]
		if log is not None and log.opaque is None and ran_package_code(code):
			log.opaque = PACKAGE_CODE_RAN
		self.view.advance(log)
		tally = EffectTally()
		effect = effect_between(self.variant, before, self.view.copy(), None if log is None else log.named, tally)
		self.view.refresh(tally.relinked)
		# Said per step, so a slow step names whether the importer or the
		# record of what it changed cost it.
		print(
			f"step {step['name']}: importer {ran - viewed:.1f} s, effect {time.perf_counter() - ran:.1f} s "
			f"({len(effect)} files, {'full scan: ' + log.opaque if log is None or log.opaque else 'tracked writes'}"
			# Said, so a writer that does not name its bytes shows in every log.
			f"{tally.note()})"
			+ (f", first snapshot {viewed - started:.1f} s" if viewed - started > SNAPSHOT_NOTE_SECONDS else "")
			# Why the step stays chained to every earlier one (#4337).
			+ (f", reads unknown: {last['readsUnknown']}" if last.get("readsUnknown") else ""),
			flush=True,
		)
		classifying = time.perf_counter()
		classified = self.classify_pin(self.classify_reads(reads, code, imported, functions), last.get("pin", ()))
		classified["tree"] = tree_reads
		keying = time.perf_counter()
		encoded, key, parts = self.journaled(step, value, classified, later_key)
		self.record_seconds = {"reads": keying - classifying, "key": time.perf_counter() - keying}
		self.touched.update(relative for relative, _ in effect)
		self.advance(effect)
		self.records.append({
			"name": step["name"], "key": key, "parts": parts, CODE_COMPONENTS: self.code_components(classified),
			"reads": classified, "effect": effect,
			"result": encoded, "laterKey": later_key,
		})
		return value

	# ================
	# journaled
	#
	# A run's result, key and key parts as the journal holds them, or
	# three Nones for a result it cannot hold: the step then runs on every
	# build. Said, not silent: the skills step reran on every build for an
	# int-keyed summary nobody saw (#4251).
	# ================
	def journaled(self, step: dict, value, classified: dict, later_key: str) -> tuple:
		try:
			encoded = variant_codec.encode_result(value, self.variant)
			parts = self.key_parts(step, classified, self.state, later_key, self.tree)
			return encoded, parts_key(step["name"], parts), parts
		except variant_codec.Unrecordable as refusal:
			print(f"step {step['name']}: not journaled ({refusal}); it runs on every build", flush=True)
			return None, None, None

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
		if reads is None or entry.get("key") is None:
			return entry
		if reads.get("keying") == REACH_KEYING:
			return self.itemized_entry(entry)
		reached = {**reads, "keying": REACH_KEYING}
		parts = self.key_parts(step, reached, self.state, entry.get("laterKey", ""), self.tree)
		return self.itemized_entry({**entry, "reads": reached, "parts": parts, "key": parts_key(step["name"], parts)})

	# ================
	# itemized_entry
	#
	# A journal entry that held, with its code components: one journaled
	# before they were kept held under its key, so what the key is made of
	# now is what it was made of then, and the entry learns it here, on
	# the build it earned, without running again.
	# ================
	def itemized_entry(self, entry: dict) -> dict:
		if entry.get(CODE_COMPONENTS):
			return entry
		return {**entry, CODE_COMPONENTS: self.code_components(entry.get("reads"))}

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
	# write_journal
	# ================
	def write_journal(self, partial: bool) -> None:
		"""The digests kept between builds, then the journal of the steps settled so far."""
		variant_blobs.save_digests(self.variant)
		variant_code.save_content_digests(variant_stamp.code_digests_path(self.variant))
		self._source_digests.save()
		body = {"arguments": self.arguments, "steps": self.records}
		if partial:
			body["partial"] = True
		state_document.write_document(journal_path(self.variant), JOURNAL_FORMAT, JOURNAL_FIELD, body, JOURNAL_VERSION)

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
		self.write_journal(partial=True)

	# ================
	# finish
	#
	# Journal the build that succeeded, in the state beside the tree.
	# ================
	def finish(self):
		# The journal, the settle and the content ledger's commit: one action.
		with action_deadline.Watch("finish", tree_state_root(self.variant)):
			return self.finish_action()

	# ================
	# finish_action
	# ================
	def finish_action(self):
		clock = [time.perf_counter()]
		seconds = {}
		self.write_journal(partial=False)
		lap(clock, seconds, "journal")
		# The ledger the next build's verification trusts is settled here,
		# over the tree the journal now describes: a fresh build records the
		# whole tree, any other only the folders it wrote (the build's own
		# settle in main() afterwards finds nothing left to do).
		variant_settle.settle(self.variant, changed=None if self.fresh else self.touched)
		variant_reuse.clear(self.variant)
		lap(clock, seconds, "settle")
		# The journal now names every blob a later build can lay; the rest
		# are unreachable (variant_blobs.prune_unnamed).
		removed, freed = variant_blobs.prune_unnamed(self.variant, variant_blobs.named_blobs(self.records))
		lap(clock, seconds, "unnamed blobs")
		if removed:
			print(f"variant: dropped {removed} blob(s) the journal no longer names ({freed / MEBIBYTE:.1f} MB)", flush=True)
		if sum(seconds.values()) >= RECORD_NOTE_SECONDS:
			shown = ", ".join(f"{part} {taken:.1f} s" for part, taken in seconds.items())
			print(f"variant: finish: {shown}", flush=True)
