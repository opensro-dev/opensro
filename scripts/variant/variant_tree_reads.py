"""
===========================================================================

variant_tree_reads.py - what a variant step read of the tree it builds

variant_steps.py keyed each step by the chain of every earlier step's
effect: one changed effect reran every step after it, whether it read
the change or not. r204n's try 8 (#4337): services' new shop slots
reran later-mall, world-layers, music and environment, 190 s, and a
change near the front of the 46 steps reran all the rest.

This module records, while a step runs, every way it can depend on the
tree in front of it: the files it opens for reading, the directories it
lists, and the paths whose existence or type it tests (stat, exists,
mkdir, remove, rename, link, an exclusive create). The step is then
keyed by those paths' values in the tree the earlier steps' effects
leave (TreeView): a file's content hash, "dir" or "gone", and the
names a listed directory holds. A step whose reads come back the same
is current whatever else moved, and replays its recorded effect.

What the recorder cannot see makes a step opaque, and an opaque step
keeps the chain key:

  - a process it starts: the child's reads are its own, unless the call
    declares them (child_outputs.read_only(reads=));
  - code outside the checkout and the standard library (site-packages):
    an extension may read files without an audit event;
  - an access to the variant outside its content root, which no effect
    records.

Paths are matched case-insensitively, as the Windows file system
matches them: a step that names a file in another case reads the same
file, and its key must follow that file.

===========================================================================
"""
from __future__ import annotations

import hashlib
import os
import sys
import sysconfig

from core import child_outputs

# The audit event of every open, by name or by flags.
OPEN_EVENT = "open"
# Where an open audit event carries its mode and flags (sys.addaudithook).
OPEN_MODE_ARGUMENT = 1
OPEN_FLAGS_ARGUMENT = 2
# The audit event of a library load.
DLOPEN_EVENT = "ctypes.dlopen"
# The audit events after which what a step read cannot be known.
OPAQUE_EVENTS = frozenset({
	"subprocess.Popen", "os.system", "os.posix_spawn", "os.spawn", "os.exec", "os.startfile", "os.fork",
	DLOPEN_EVENT, "sqlite3.connect",
})
# Audit events whose path arguments a step depends on, by position: the
# path's content or existence decides what the call does.
PROBE_EVENTS = {
	"os.remove": (0,), "os.rmdir": (0,), "os.mkdir": (0,), "os.utime": (0,), "os.chmod": (0,),
	"os.truncate": (0,), "os.rename": (0, 1), "os.replace": (0, 1), "os.link": (0, 1), "os.symlink": (1,),
	"shutil.copyfile": (0, 1), "shutil.copymode": (0, 1), "shutil.copystat": (0, 1),
	# shutil.copy2 on Windows: CopyFile2 reads its source with no open
	# or shutil.copyfile event, so a copied tree file went unrecorded.
	"_winapi.CopyFile2": (0, 1),
}
# Audit events that list a directory (os.walk, glob and Path.iterdir
# all reach one of them).
LIST_EVENTS = frozenset({"os.listdir", "os.scandir"})
# The os and os.path functions that test a path without an audit event,
# wrapped while a step runs. pathlib reaches os.stat; Windows' os.path
# tests are C functions of their own.
STAT_FUNCTIONS = ("stat", "lstat", "access")
PATH_TESTS = ("exists", "lexists", "isfile", "isdir", "islink", "isjunction")
WRAPPED_TESTS = tuple((os, name) for name in STAT_FUNCTIONS) + tuple((os.path, name) for name in PATH_TESTS)
# Third-party code: running it makes a step opaque.
PACKAGE_CODE = tuple(
	os.path.normcase(path) for path in {sysconfig.get_paths()["purelib"], sysconfig.get_paths()["platlib"]}
)
# The standard library, skipped when naming the code behind a call.
STANDARD_LIBRARY = tuple(
	os.path.normcase(path) for path in {sysconfig.get_paths()["stdlib"], sysconfig.get_paths()["platstdlib"]}
)
# This module, as a frame names it.
OWN_FILE = os.path.normcase(os.path.abspath(__file__))
# How an opaque step is recorded in place of its reads.
OPAQUE = "opaque"
# The two lists a step's recorded reads hold.
READ_PATHS = "paths"
READ_LISTS = "lists"
# The variant root's own relative path, and the listing of "no path given".
VARIANT_ROOT = ""
CURRENT_FOLDER = "."
# An open mode that replaces the file whatever it held, unless it also reads.
REPLACING_MODE_MARK = "w"
READING_MODE_MARK = "+"
# What a path holds in a TreeView when it is not a file.
DIRECTORY = "dir"
GONE = "gone"
# A listed directory's names are joined by a byte no name holds.
NAME_SEPARATOR = "\0"
TREE_KEY_PREFIX = "tree:"


# ================
# Recorder
#
# One step's accesses to the variant tree, collected while it runs
# (start, then stop). paths and lists are variant-relative POSIX paths;
# opaque names why the step's reads cannot be known, or is None.
# ================
class Recorder:
	def __init__(self, variant_root, content_root: str):
		root = os.path.abspath(os.fspath(variant_root))
		self.root = root
		self.folded_root = os.path.normcase(root)
		self.content = content_root
		self.paths: set[str] = set()
		self.lists: set[str] = set()
		self.opaque: str | None = None
		self._saved: list[tuple[object, str, object]] = []

	# ================
	# relative
	#
	# A path's variant-relative POSIX form, or None outside the variant.
	# An fd, or anything not a path, is None: its file was opened by path.
	# ================
	def relative(self, path) -> str | None:
		if isinstance(path, int) or path is None:
			return None
		try:
			text = os.fsdecode(os.fspath(path))
		except TypeError:
			return None
		absolute = os.path.abspath(text)
		folded = os.path.normcase(absolute)
		if folded == self.folded_root:
			return VARIANT_ROOT
		if not folded.startswith(self.folded_root + os.sep):
			return None
		return absolute[len(self.root) + 1:].replace(os.sep, "/")

	# ================
	# note
	#
	# One access. The variant root and its content root are there for
	# the whole build: only a listing of one is a read. Anything else
	# outside the content root is no effect's, so the step's reads cannot
	# be keyed.
	# ================
	def note(self, path, listed: bool = False):
		relative = self.relative(path)
		if relative is None:
			return
		is_root = relative in (VARIANT_ROOT, self.content)
		if is_root and not listed:
			return
		if not is_root and not self.in_content(relative):
			self.opaque = self.opaque or f"reads {relative} outside the content root"
			return
		(self.lists if listed else self.paths).add(relative)

	# ================
	# in_content
	# ================
	def in_content(self, relative: str) -> bool:
		"""Whether a variant-relative path lies under the content root."""
		return (relative + "/").casefold().startswith(self.content.casefold() + "/")

	# ================
	# audit
	#
	# The audit hook's share: opens, listings, path probes, and the
	# events that make a step opaque.
	# ================
	def audit(self, event, args):
		if event == OPEN_EVENT:
			self.audit_open(args)
		elif event in LIST_EVENTS:
			self.note(args[0] if args and args[0] is not None else CURRENT_FOLDER, listed=True)
		elif event in PROBE_EVENTS:
			self.audit_probe(event, args)
		elif event in OPAQUE_EVENTS:
			self.child(event, args)

	# ================
	# audit_open
	#
	# An open depends on what is there, unless it replaces the file
	# whatever it held (replaces_file).
	# ================
	def audit_open(self, args):
		mode = args[OPEN_MODE_ARGUMENT] if len(args) > OPEN_MODE_ARGUMENT else None
		flags = args[OPEN_FLAGS_ARGUMENT] if len(args) > OPEN_FLAGS_ARGUMENT else 0
		if not replaces_file(mode, flags):
			self.note(args[0])

	# ================
	# audit_probe
	#
	# A call whose path arguments decide what it does: each one given.
	# ================
	def audit_probe(self, event, args):
		for position in [position for position in PROBE_EVENTS[event] if position < len(args)]:
			self.note(args[position])

	# ================
	# child
	#
	# A process, library or connection the recorder cannot follow. A
	# library on the read-only list reads no tree file, and a child under
	# a declaration that names its reads (child_outputs.read_only(reads=))
	# reads those paths; its code is in the step's code key already (the
	# reach of the scripts the step's Python names). Anything else leaves
	# the reads unknown.
	# ================
	def child(self, event, args):
		if event == DLOPEN_EVENT and args and child_outputs.read_only_library(args[0]):
			return
		declaration = child_outputs.active()
		if declaration is None or declaration.reads is None:
			# Named with the build code that made the call, so a step's log
			# line says which call to declare.
			self.opaque = self.opaque or f"ran {event}{caller_location()}"
			return
		for path in declaration.reads:
			self.note(path)

	# ================
	# start
	#
	# Wrap the path tests no audit event reports. Undone by stop.
	# ================
	def start(self):
		present = [(module, name) for module, name in WRAPPED_TESTS if hasattr(module, name)]
		for module, name in present:
			function = getattr(module, name)
			self._saved.append((module, name, function))
			setattr(module, name, self.noting(function))

	# ================
	# noting
	# ================
	def noting(self, function):
		"""A path test that notes its path before it runs."""
		def test(path, *args, **kwargs):
			self.note(path)
			return function(path, *args, **kwargs)

		return test

	# ================
	# stop
	# ================
	def stop(self):
		for module, name, function in reversed(self._saved):
			setattr(module, name, function)
		self._saved.clear()

	# ================
	# ran_code
	#
	# The code files the step ran: any third-party file makes it opaque.
	# ================
	def ran_code(self, files):
		foreign = next((path for path in files if path and is_unreadable_package_code(path)), None)
		if foreign is not None:
			self.opaque = self.opaque or f"ran installed package code {foreign}"

	# ================
	# reads
	#
	# What the journal keeps: the sorted paths and listings, or OPAQUE.
	# ================
	def reads(self):
		if self.opaque is not None:
			return OPAQUE
		return {READ_PATHS: sorted(self.paths), READ_LISTS: sorted(self.lists)}


# ================
# replaces_file
#
# Whether an open replaces the file whatever it held: a plain write
# ("w" with no "+"), or O_TRUNC without O_RDWR when the open gives flags
# and no text mode.
# ================
def replaces_file(mode, flags) -> bool:
	if isinstance(mode, str):
		return REPLACING_MODE_MARK in mode and READING_MODE_MARK not in mode
	return bool(flags & os.O_TRUNC and not flags & os.O_RDWR)


# ================
# is_unreadable_package_code
#
# Whether a code file is an installed package's whose reads cannot be
# known. A package on child_outputs' read-only list computes in memory
# (pycryptodome's pk2 Blowfish): it reads no tree file, as it writes
# none, so base keeps its reads.
# ================
def is_unreadable_package_code(path) -> bool:
	folded = os.path.normcase(path)
	package = next((package for package in PACKAGE_CODE if folded.startswith(package)), None)
	return package is not None and not child_outputs.read_only_package(folded, package)


# ================
# caller_location
#
# " at <file>:<line>" for the innermost frame of the build's own code
# (outside the standard library, installed packages and this module),
# or "" when there is none.
# ================
def caller_location() -> str:
	frame = next((frame for frame in frames_from(sys._getframe(1)) if is_build_code(frame)), None)
	if frame is None:
		return ""
	return f" at {os.path.basename(frame.f_code.co_filename)}:{frame.f_lineno}"


# ================
# frames_from
# ================
def frames_from(frame):
	"""A frame and each frame that called it, innermost first."""
	while frame is not None:
		yield frame
		frame = frame.f_back


# ================
# is_build_code
# ================
def is_build_code(frame) -> bool:
	"""Whether a frame runs the build's own code: not this module, a package or the standard library."""
	path = os.path.normcase(os.path.abspath(frame.f_code.co_filename))
	return path != OWN_FILE and not path.startswith(PACKAGE_CODE + STANDARD_LIBRARY)


#============================================================================
# The tree the earlier steps' effects leave
#============================================================================


# ================
# TreeView
#
# The variant's content as the effects so far describe it: each file's
# content hash, and each directory's entries, kept as effects apply so
# a step's reads are looked up, never walked. Keys are casefolded.
# ================
class TreeView:
	def __init__(self):
		self.files: dict[str, str] = {}
		# folded directory -> {folded entry name: entry name as written}
		self.entries: dict[str, dict[str, str]] = {}

	# ================
	# copy
	# ================
	def copy(self) -> TreeView:
		view = TreeView()
		view.files = dict(self.files)
		view.entries = {folder: dict(names) for folder, names in self.entries.items()}
		return view

	# ================
	# apply
	#
	# One step's effect rows: [path, sha] lays a file, [path, None]
	# removes it, and a directory goes with its last entry.
	# ================
	def apply(self, rows):
		for relative, sha in rows:
			self.apply_row(relative, sha)

	# ================
	# apply_row
	# ================
	def apply_row(self, relative: str, sha: str | None):
		if sha is None:
			self.remove(relative)
			return
		self.add(relative, sha)

	# ================
	# add
	# ================
	def add(self, relative: str, sha: str):
		folded = relative.casefold()
		if folded not in self.files:
			self.name_entries(relative)
		self.files[folded] = sha

	# ================
	# name_entries
	#
	# A new file's name in its directory, and each directory's in its own.
	# ================
	def name_entries(self, relative: str):
		parent = ""
		for name in relative.split("/"):
			key = name.casefold()
			self.entries.setdefault(parent, {})[key] = name
			parent = f"{parent}/{key}" if parent else key

	# ================
	# remove
	# ================
	def remove(self, relative: str):
		folded = relative.casefold()
		if self.files.pop(folded, None) is None:
			return
		while folded:
			folded = self.drop_entry(folded)

	# ================
	# drop_entry
	#
	# Takes a path's name out of its directory. Returns the directory when
	# that emptied it, so it goes next; "" when nothing more goes.
	# ================
	def drop_entry(self, folded: str) -> str:
		parent, _, name = folded.rpartition("/")
		names = self.entries.get(parent)
		if names is None:
			return ""
		names.pop(name, None)
		if names or not parent:
			return ""
		del self.entries[parent]
		return parent

	# ================
	# value
	#
	# What a path holds: its content hash, DIRECTORY, or GONE.
	# ================
	def value(self, relative: str) -> str:
		folded = relative.casefold()
		sha = self.files.get(folded)
		if sha is not None:
			return sha
		return DIRECTORY if folded in self.entries else GONE

	# ================
	# listing
	#
	# A directory's entry names, or the path's value when it holds none.
	# ================
	def listing(self, relative: str) -> str:
		names = self.entries.get(relative.casefold())
		if not names:
			return self.value(relative)
		return NAME_SEPARATOR.join(sorted(names.values()))


# ================
# tree_key
#
# A step's tree part: its recorded reads looked up in the tree in front
# of it. None when the step has no recorded reads (opaque, or journaled
# before reads were recorded): it keeps the chain.
# ================
def tree_key(view: TreeView, reads) -> str | None:
	if not isinstance(reads, dict):
		return None
	digest = hashlib.sha256()
	for relative in reads[READ_PATHS]:
		digest.update(f"path\0{relative}\0{view.value(relative)}\n".encode("utf-8"))
	for relative in reads[READ_LISTS]:
		digest.update(f"list\0{relative}\0{view.listing(relative)}\n".encode("utf-8"))
	return TREE_KEY_PREFIX + digest.hexdigest()


# ================
# moved_reads
#
# What a step read of the tree that differs between the tree its last
# run read (then) and the tree in front of it now: (path, then, now)
# for each, a listing's value being its names. The stale line names
# them: "stale: state" alone left the cause to be guessed.
# ================
def moved_reads(then: TreeView, now: TreeView, reads) -> list[tuple[str, str, str]]:
	if not isinstance(reads, dict):
		return []
	paths = [(relative, then.value(relative), now.value(relative)) for relative in reads[READ_PATHS]]
	lists = [(relative + "/", then.listing(relative), now.listing(relative)) for relative in reads[READ_LISTS]]
	return [(path, then_value, now_value) for path, then_value, now_value in paths + lists if then_value != now_value]
