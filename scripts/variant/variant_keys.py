"""
===========================================================================

variant_keys.py - what a variant step's key is made of, and why it moved

A step is skipped when its key matches its journal entry's
(variant_steps.py walks the steps; this module keys them). The key's
parts are the step's arguments, its code, its sources, the settings
it read, and what it read of the tree in front of it:

	code      the files its last run ran and imported, by keyed content
	          (variant_code.py), with the settings it read, each by
	          its answer (build_env.py hears them while the step and its
	          children run); a step journaled before its reads were
	          heard keys none, so it reruns once and is heard from then
	sources   the source roots and loose files it opened
	tree      what it read of the tree the earlier steps left
	          (variant_tree_reads.py), or the chain state when its
	          reads cannot be known
	pin       the answers it got from the published-identity pin

Every part is a record of what the step's last run did, never a guess at
what it might do: a key built from what code could read reran steps on
reads they never made (a switch spelled in a module a step only
imported, 2026-12-03). Where this module cannot hear a read (a Node
child process), it falls back to the static reading and says so.

A stale step says which parts moved and, for each, what moved in it: the
code components, the switches with their values then and now and the
function that read each, the tree paths with the step that wrote them.
Every verdict goes to the stale log beside the journal.

Split out of variant_steps.py on its keys/walk boundary (size ledger).

===========================================================================
"""
from __future__ import annotations

import hashlib
import re
import typing
from datetime import datetime, timezone
from pathlib import Path

from core import build_env
from core import digest_cache
from core import published_ids
from core.sro_paths import resolve_shared_cache_root, tree_state_root
from variant import variant_code
from variant import variant_stamp
from variant import variant_tree_reads
from variant.variant_code import (
	code_key_parts, code_location, code_path, flag_values, frozen_functions, is_installed_code, parts_code_key,
)
from variant.variant_journal import PIN_PART, REACH_KEYING, STATE_PART, moved_code, moved_parts, parts_key

STALE_PREFIX = "stale: "
# sro_pk2.directory_cache_path and cap110_item_import.audit_cache_path
# shard a SHA-256 by its first byte. Only these two derived records qualify.
DERIVED_ENTRY = re.compile(r"(?:pk2-directories|resource-audit)/([0-9a-f]{2})/\1[0-9a-f]{62}\.json")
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
# Where a step's record keeps the switches it was heard reading
# ({"flag NAME" or "deployed NAME": its first reader, "file:function"}).
FLAG_READS = "flags"
# What a moved switch says of a step journaled before its reads were heard.
UNHEARD_NOTE = "journaled before its reads were heard"
# How many moved tree reads a stale line names; the log holds every one.
STATE_MOVES_SHOWN = 3
# How much of a content hash a moved tree read shows.
SHOWN_SHA = 12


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
# append_lines
# ================
def append_lines(path, lines: list[str]) -> None:
	"""Lines added to a log file; a log that cannot be written never stops a build."""
	try:
		path.parent.mkdir(parents=True, exist_ok=True)
		# Closed at once: a handle left to the collector held the log open
		# on Windows, where another build's append then failed.
		with path.open("a", encoding="utf-8") as log:
			log.write("".join(line + "\n" for line in lines))
	except OSError:
		pass


# ================
# CodeRecord
#
# What a step's code key is computed from: the files it ran and imported,
# the functions that started, whether its scripts key by reach, and the
# switches it was heard reading (None for a record from before they were
# heard: its code's spellings stand in). One key for the code key caches.
# ================
class CodeRecord(typing.NamedTuple):
	ran: tuple
	imported: tuple
	functions: tuple | None
	reach: bool
	heard: tuple | None


# ================
# code_record
# ================
def code_record(reads: dict) -> CodeRecord:
	"""A step's recorded reads as the code key's record."""
	heard = reads.get(FLAG_READS)
	return CodeRecord(
		tuple(reads.get("code", [])), tuple(reads.get("imported", [])), frozen_functions(reads.get("functions")),
		reads.get("keying") == REACH_KEYING, None if heard is None else tuple(sorted(heard)),
	)


# ================
# TreeTrail
#
# What explains a moved tree read: the tree the journal's steps left in
# front of the step (then), the tree this build's steps left (now), and
# which step of this build last wrote each path (writers, by folded path).
# ================
class TreeTrail(typing.NamedTuple):
	then: variant_tree_reads.TreeView
	now: variant_tree_reads.TreeView
	writers: dict


# ================
# shown_tree_value
# ================
def shown_tree_value(value: str) -> str:
	"""A tree read's value for a person: a hash shortened, a listing counted."""
	if variant_tree_reads.NAME_SEPARATOR in value:
		return f"{value.count(variant_tree_reads.NAME_SEPARATOR) + 1} names"
	return value[:SHOWN_SHA]


# ================
# state_changes
#
# Each tree read of a stale step that moved, said with who moved it.
# ================
def state_changes(entry: dict, trail: TreeTrail | None) -> list[str]:
	if trail is None:
		return []
	reads = (entry.get("reads") or {}).get("tree")
	changes = []
	for relative, then, now in variant_tree_reads.moved_reads(trail.then, trail.now, reads):
		writer = trail.writers.get(relative.rstrip("/").casefold(), "an earlier step")
		changes.append(f"tree {relative}: {shown_tree_value(then)} -> {shown_tree_value(now)} (written by {writer})")
	return changes


# ================
# reader_note
#
# A moved setting's line with who read it: the function its last run
# was heard reading it in.
# ================
def reader_note(change: str, heard: dict | None) -> str:
	component = change.split(":", 1)[0]
	if not component.startswith(variant_code.SETTING_COMPONENTS):
		return change
	if heard is None:
		return f"{change} ({UNHEARD_NOTE})"
	reader = heard.get(component)
	return change if reader is None else f"{change} (read by {reader})"


#============================================================================
# StepKeys
#============================================================================


# ================
# StepKeys
#
# The keys of one build's steps: the runner's fixed inputs, and the code
# keys and source fingerprints a build computes once and shares.
# ================
class StepKeys:
	def __init__(self, variant: Path, roots: list[Path], settings: dict, code_root: Path, repository_root: Path | None):
		self.variant = variant
		self.shared_cache = resolve_shared_cache_root()
		self.roots = roots
		# The build's settings document: what a heard read answers.
		self.settings = settings
		# The checkout code locations are relative to, and the one code
		# closures are taken from (None: the code stamp resolves it).
		self.code_root = code_root
		self.repository_root = repository_root
		# The journal's arguments as the driver gave them (Runner.load).
		self.located: dict | None = None
		self._root_fingerprints: dict[str, str] = {}
		# The sha256 of each source file the keys read, kept beside the
		# journal by (size, mtime) (digest_cache.py, the stamp's own
		# record): an unchanged file keys unread. Without it every step's
		# key re-read what earlier steps had hashed, 61 of explain's 124 s
		# on the release staging (#5204 item 12). Saved with the journal.
		self._source_digests = digest_cache.DigestCache(variant_stamp.source_digests_path(variant))
		# Set while explain judges the steps: it reports, it never writes
		# (a dry run on a staging another build owns, #5204 item 12).
		self.explaining = False
		self._code_keys: dict[tuple, str] = {}
		# What each code key is made of, by the same record (closure_code_key).
		self._code_parts: dict[tuple, dict[str, str]] = {}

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
	def recorded_code_key(self, record: CodeRecord) -> str:
		if record not in self._code_keys:
			self.key_code([record])
		return self._code_keys[record]

	# ================
	# key_code
	#
	# The code keys of these (ran, imported) records, in one closure
	# computation for all of them (variant_stamp.module_closures). A file
	# a record names that is gone keys as gone (code_key).
	# ================
	def key_code(self, keys: list[CodeRecord]):
		records = [
			([code_path(location, self.code_root) for location in key.ran],
				[code_path(location, self.code_root) for location in key.imported])
			for key in keys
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
	#
	# The settings table (build_env.BUILD_ROWS) is no step's code: the
	# rows a step reads key by their answers (key.heard) and its run block
	# keys nothing (build_env.run_rows). Keyed by its bytes through
	# build_env's closure, one new row reran every variant step.
	# ================
	def closure_code_key(self, key: CodeRecord, record: tuple, closure: tuple) -> str:
		"""One record's code key over its closure: the files, the functions that started, the scripts reached."""
		ran, imported = record
		files, scripts = closure
		functions = None if key.functions is None else dict(key.functions)
		# Resolved once a build for each path (variant_code.resolved_path):
		# resolving each step's whole closure again was 4.2 s of r-1f1bdebac's
		# explain, 5,368 Windows final-path queries for ~100 files (ops #625).
		table = variant_code.resolved_path(str(build_env.BUILD_ROWS))
		# codeStamp follows JSON literals in imported modules. The release
		# pin is already keyed by classify_pin, so discard that inferred
		# edge before adding the step's actual reads. A whole-file reader
		# still names the pin in ran. Keep older records conservative.
		if key.reach:
			pin = variant_code.resolved_path(str(published_ids.PIN))
			files = [path for path in files if variant_code.resolved_path(str(path)) != pin]
		code = sorted(
			path for path in set(files) | set(ran) | set(imported) if variant_code.resolved_path(str(path)) != table
		)
		self._code_parts[key] = code_key_parts(
			code, self.code_root, self.settings, frozenset(key.ran), functions,
			scripts if key.reach else None, key.heard,
		)
		return parts_code_key(self._code_parts[key])

	# ================
	# code_components
	#
	# A step's code key taken apart, as its journal entry keeps it: every
	# component of the key (each code file, each flag) and each flag's
	# answer, as this checkout and these settings key the step's
	# recorded reads now. None for a step with no record.
	# ================
	def code_components(self, reads: dict | None) -> dict | None:
		if reads is None:
			return None
		key = code_record(reads)
		if key not in self._code_parts:
			self.key_code([key])
		parts = self._code_parts[key]
		return {"parts": parts, "values": flag_values(parts, self.settings)}

	# ================
	# stale_text
	#
	# What a stale step says: the key parts that moved, and for its code
	# the components that moved (the first CODE_CHANGES_SHOWN on the line,
	# every one in the log). "stale: code" alone named nothing: all 55
	# steps of a finished staging read so on 2026-12-03, and the cause was
	# guessed three times before it was measured.
	# ================
	def stale_text(self, step: dict, entry: dict, now: dict, skip=(), trail: TreeTrail | None = None) -> str:
		moved = moved_parts(entry.get("parts") or {}, now, skip)
		changes = self.code_changes(entry) if CODE_PART in moved else []
		changes += state_changes(entry, trail) if STATE_PART in moved else []
		if not changes:
			self.log_stale(step["name"], moved, [])
			return STALE_PREFIX + ", ".join(moved)
		if self.explaining:
			# A dry run writes nothing (#5204 item 12): its line names every
			# moved component instead of leaving the rest to the log.
			return f"{STALE_PREFIX}{', '.join(moved)} [{'; '.join(changes)}]"
		self.log_stale(step["name"], moved, changes)
		more = len(changes) - CODE_CHANGES_SHOWN
		shown = "; ".join(changes[:CODE_CHANGES_SHOWN]) + (f"; and {more} more ({STALE_LOG_NAME})" if more > 0 else "")
		return f"{STALE_PREFIX}{', '.join(moved)} [{shown}]"

	# ================
	# code_changes
	#
	# A stale step's moved code components, each moved switch with the
	# function that read it.
	# ================
	def code_changes(self, entry: dict) -> list[str]:
		reads = entry.get("reads") or {}
		changes = moved_code(entry.get(CODE_COMPONENTS), self.code_components(entry.get("reads")))
		return [reader_note(change, reads.get(FLAG_READS)) for change in changes]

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
	def key_journal_code(self, journal: list[dict] | None):
		records = [code_record(entry.get("reads") or {}) for entry in journal or []]
		wanted = [record._replace(reach=reach) for record in records for reach in {record.reach, True}]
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
		files = recorded.get("files", {})
		for path in sorted(files):
			target = Path(path)
			if target.is_file():
				key = variant_stamp.file_key(target, True, None, self._source_digests)
			elif recorded.get("roots") and self.evicted_entry(target):
				# A cold build does not need the memo to derive the answer.
				# Keep its contribution to the old key across eviction. The
				# archive roots above, code, settings and tree still key the
				# step independently. A changed memo is checked as before.
				key = files[path]
			else:
				key = GONE
			digest.update(f"file\0{path}\0{key}\n".encode("utf-8"))
		return digest.hexdigest()

	# ================
	# evicted_entry
	#
	# Only a missing derived memo under this build's shared cache can
	# disappear without invalidating the step. Other loose inputs, even
	# a similarly named file under a source checkout, keep their checks.
	# ================
	def evicted_entry(self, target: Path) -> bool:
		if self.shared_cache is None or not target.is_relative_to(self.shared_cache):
			return False
		name = target.relative_to(self.shared_cache).as_posix()
		return DERIVED_ENTRY.fullmatch(name) is not None and not target.exists()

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
	# holder, the top id) keys by their answers ("pin"), so the pin leaves
	# its code, its files and its source roots: the pin is a named source
	# (variant_stamp.named_sources), and keyed as a root its bytes reran
	# every step that asked it on every release again. One that read the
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
			root = variant_stamp.portable_path(resolved, self.variant)
			roots = [value for value in recorded.get("roots", []) if value != root]
			return {**recorded, "roots": roots, "code": sorted(code), "files": files, PIN_PART: pin}
		if inside:
			code.add(location)
		elif resolved.is_file():
			files[location] = variant_stamp.file_key(resolved, True)
		return {**recorded, "code": sorted(code), "files": files}

	# ================
	# classify_flags
	#
	# The switches a run was heard reading (build_env.hear) into its
	# record: its code key is keyed by these, not by the names its code
	# spells (variant_code.spelled_flags).
	# ================
	def classify_flags(self, recorded: dict, heard: dict | None) -> dict:
		return {**recorded, FLAG_READS: dict(sorted((heard or {}).items()))}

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
		code = UNRECORDED if recorded_reads is None else self.recorded_code_key(code_record(recorded_reads))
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
