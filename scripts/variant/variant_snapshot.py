"""
===========================================================================

variant_snapshot.py - the variant tree's snapshot, moved by what a step wrote

A step's effect is the difference between the tree's snapshot before and
after it ran. Scanning all of it twice per step cost about 3 s a scan on
72k files; instead the runner keeps one SnapshotView across the build and
moves it by the paths a step's audit events name (WriteLog). A step that
starts a process, loads a native library or runs installed package code
can write where no event reports, and is scanned in full. variant_steps.py
records the events and diffs the views; this module owns the view.

===========================================================================
"""
from __future__ import annotations

import hashlib
import os
from pathlib import Path

from core import child_outputs
from core import tree_scan
from core.prepare_client_resources import WROTE_EVENT
from variant import variant_settle
from variant import variant_tree_reads

# The audit events Python raises for every way it changes a file other
# than an open, each with the positions of the paths it changes.
#
# os.mkdir is not one of them: a new folder holds no file the snapshot
# counts, and each file later put in it raises its own event. Counted,
# it rescanned the folder named, and mkdir(parents=True) names the first
# folder that exists: a step adding a folder under Data_extracted
# rescanned its 65,045 files (about 4.5 s) for no change (r205 rehearsal,
# opensro #4337).
WRITE_EVENTS = {
	"os.remove": (0,), "os.rmdir": (0,), "os.rename": (0, 1), "os.replace": (0, 1), "os.link": (1,),
	"os.symlink": (1,), "os.truncate": (0,), "os.utime": (0,), "os.chmod": (0,),
	"shutil.copyfile": (1,), "shutil.copymode": (1,), "shutil.copystat": (1,), "shutil.copytree": (1,),
	"shutil.rmtree": (0,), "shutil.move": (0, 1),
	# shutil.copy2 on Windows copies through CopyFile2 and raises no
	# shutil.copyfile event.
	"_winapi.CopyFile2": (1,),
}
OPEN_EVENT = "open"
# A truncate writes into the bytes it keeps, as an open for writing does.
TRUNCATE_EVENT = "os.truncate"
DLOPEN_EVENT = "ctypes.dlopen"
# The marks of an open() mode that writes, and the one that only ever
# creates: an exclusive create cannot be an in-place write.
WRITE_MODE_MARKS = ("w", "a", "x", "+")
EXCLUSIVE_MODE_MARK = "x"
# The same of an os.open: the flags that write, and those that can write
# into a file that is already there.
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC
IN_PLACE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_TRUNC
# What leaves a step opaque when a managed writer's manifest is missing.
UNREADABLE_MANIFEST = "a managed writer named no readable output manifest"
# A file no other name shares.
SINGLE_LINK = 1
# The snapshot row of a file that is not there, for comparing two views.
NO_FILE = (None, None)
# A snapshot row's size and time: what says whether a file changed.
IDENTITY_FIELDS = 2
# A snapshot row's absolute path, after them.
PATH_FIELD = 2


# ================
# snapshot
#
# {relative path: (size, mtime_ns, absolute)} of the variant's content.
# ================
def snapshot(variant_root: Path) -> dict[str, tuple[int, int, Path]]:
	return {
		relative: (stat.st_size, stat.st_mtime_ns, absolute)
		for relative, absolute, stat in variant_settle.content_files(variant_root)
	}


# ================
# absolute_path
#
# An audit event's path argument as an absolute path, or None for what
# names no path: a file descriptor, nothing, or a type os.fspath refuses.
# ================
def absolute_path(path) -> str | None:
	if isinstance(path, int) or path is None:
		return None
	try:
		return os.path.abspath(os.fsdecode(os.fspath(path)))
	except TypeError:
		return None


# ================
# link_count
#
# How many names share a file's bytes; 0 for a file that cannot be read.
# ================
def link_count(absolute: str) -> int:
	try:
		return os.lstat(absolute).st_nlink
	except OSError:
		return 0


# ================
# open_intent
#
# What an open event's mode and flags say it does: (whether it writes,
# whether it can write into a file that is already there). A text mode
# decides alone; without one the os.open flags do.
# ================
def open_intent(mode, flags) -> tuple[bool, bool]:
	if isinstance(mode, str):
		writes = any(mark in mode for mark in WRITE_MODE_MARKS)
		return writes, writes and EXCLUSIVE_MODE_MARK not in mode
	if not isinstance(flags, int) or not flags & WRITE_FLAGS:
		return False, False
	return True, bool(flags & IN_PLACE_FLAGS) and not flags & os.O_EXCL


# ================
# changed_keys
#
# The paths whose size or time differ between two snapshots, sorted.
# ================
def changed_keys(before: dict, after: dict) -> list[str]:
	return sorted(
		key for key in set(before) | set(after)
		if (before.get(key) or NO_FILE)[:IDENTITY_FIELDS] != (after.get(key) or NO_FILE)[:IDENTITY_FIELDS]
	)


# ================
# fold
#
# A snapshot key as paths are matched: keys keep the case the scan found;
# a write names a path in whatever case the importer spelled it.
# ================
def fold(relative: str) -> str:
	return os.path.normcase(relative).replace(os.sep, "/")


# ================
# WriteLog
#
# The paths one step may have changed, from the audit events Python
# raises for every way it changes a file: an open for writing (open,
# os.open, tempfile), a remove, rename or replace, a link, a truncate,
# a time or mode change, a shutil copy or tree removal. Each step took a
# full snapshot of the tree before and after it ran (72k files, about
# 3 s each on an idle disk): 45 steps paid about 4.5 min a build for
# what these events already name. A step that starts a process, loads a
# native library or runs installed package code can change files no
# event reports; it is opaque, and its snapshot is taken in full, unless
# its caller declared what the child writes (child_outputs.declared):
# the declared paths join the log instead.
# ================
class WriteLog:
	def __init__(self, content_root: Path | None = None):
		# The variant content root (absolute, case-folded): an in-place write
		# of a shared file under it is refused (in_place).
		self.content = None if content_root is None else os.path.normcase(os.path.abspath(content_root))
		self.paths: set[str] = set()
		# What a managed writer said a content file holds once it laid it:
		# {case-folded absolute path: (sha256, size, mtime_ns)}. Any later
		# write of the path takes the word back (add).
		self.named: dict[str, tuple[str, int, int]] = {}
		self.opaque: str | None = None
		# A child process or native call ran under a declaration: what the
		# full verification checks (advance).
		self.declared = False
		self.declarations: list = []

	# ================
	# in_place
	#
	# Refuses, before it runs, a write into the bytes of a content file that
	# shares its inode (with the blob store, the native tree, another
	# variant): it would change every other name of those bytes. The audit
	# event comes before the open, so raising here leaves the file as it
	# was; a managed writer replaces a shared file instead
	# (prepare_client_resources.write_atomically). Nothing is changed on
	# disk here.
	# ================
	def in_place(self, path):
		absolute = self.content_path(path)
		if absolute is None:
			return
		links = link_count(absolute)
		if links > SINGLE_LINK:
			raise PermissionError(
				f"refused an in-place write of {absolute}: it shares its bytes with {links - SINGLE_LINK} other "
				"name(s); write it with write_atomically"
			)

	# ================
	# content_path
	#
	# A written path as an absolute path when it is under the content
	# root, else None.
	# ================
	def content_path(self, path) -> str | None:
		absolute = None if self.content is None else absolute_path(path)
		if absolute is None or not os.path.normcase(absolute).startswith(self.content + os.sep):
			return None
		return absolute

	# ================
	# add
	# ================
	def add(self, path):
		absolute = absolute_path(path)
		if absolute is not None:
			self.paths.add(absolute)
			self.named.pop(os.path.normcase(absolute), None)

	# ================
	# audit
	#
	# One audit event of the running step, by its kind.
	# ================
	def audit(self, event, args):
		if event == OPEN_EVENT:
			self.audit_open(args)
		elif event in WRITE_EVENTS:
			self.audit_write(event, args)
		elif event == WROTE_EVENT:
			self.audit_named(args)
		elif event in variant_tree_reads.OPAQUE_EVENTS:
			self.audit_opaque(event, args)

	# ================
	# audit_open
	# ================
	def audit_open(self, args):
		mode = args[1] if len(args) > 1 else None
		flags = args[2] if len(args) > 2 else 0
		writes, shares = open_intent(mode, flags)
		if writes:
			self.add(args[0])
		if shares:
			self.in_place(args[0])

	# ================
	# audit_named
	#
	# A managed writer's word on a content file it just laid (WROTE_EVENT,
	# with the path and the bytes): kept with the size and time the file
	# has now, so the runner takes the word only for the file as it stood
	# then (variant_steps.effect_between). The writer holds the bytes; the
	# recorder that read each file back to hash it paid a second open of
	# every file a step wrote.
	# ================
	def audit_named(self, args):
		absolute = self.content_path(args[0])
		if absolute is None:
			return
		stat = os.stat(absolute)
		sha = args[2] if len(args) > 2 and args[2] else hashlib.sha256(args[1]).hexdigest()
		# A file laid from the store raised no write event the log heard
		# (variant_recorder.lay_from_store): the word is also its write.
		self.paths.add(absolute)
		self.named[os.path.normcase(absolute)] = (sha, stat.st_size, stat.st_mtime_ns)

	# ================
	# audit_write
	# ================
	def audit_write(self, event, args):
		for path in [args[position] for position in WRITE_EVENTS[event] if position < len(args)]:
			self.add(path)
		if event == TRUNCATE_EVENT and args:
			self.in_place(args[0])

	# ================
	# audit_opaque
	#
	# The three classes of child_outputs.py: a library on the read-only
	# list, a call under a declaration (read-only, or a managed writer
	# whose manifest is read when the step ends), or unknown, which keeps
	# the full scan.
	# ================
	def audit_opaque(self, event, args):
		if event == DLOPEN_EVENT and args and child_outputs.read_only_library(args[0]):
			return
		declaration = child_outputs.active()
		if declaration is None:
			self.opaque = self.opaque or event
			return
		self.declared = True
		if declaration not in self.declarations:
			self.declarations.append(declaration)

	# ================
	# close
	#
	# After the step: each managed writer's manifest joins the log, and a
	# writer whose manifest could not be read leaves the step unknown.
	# ================
	def close(self):
		if any(declaration.writes is None for declaration in self.declarations):
			self.opaque = self.opaque or UNREADABLE_MANIFEST
		readable = [declaration.writes for declaration in self.declarations if declaration.writes is not None]
		for path in [path for writes in readable for path in writes]:
			self.add(path)


# ================
# SnapshotView
#
# The tree's snapshot (snapshot's {relative: (size, mtime, absolute)}),
# kept across the steps of one build and brought forward by the paths a
# step's WriteLog names: each is stat'ed again, a folder among them is
# scanned again, and anything under a path now gone leaves. Keys are
# matched folded (fold).
# ================
class SnapshotView:
	def __init__(self, variant_root: Path):
		self.variant = Path(variant_root)
		self.root = os.path.abspath(self.variant)
		self.content = variant_settle.CONTENT_ROOT
		self.content_folded = os.path.normcase(os.path.join(self.root, self.content))
		self.rescan()

	# ================
	# rescan
	# ================
	def rescan(self):
		self.files: dict[str, tuple[int, int, Path]] = snapshot(self.variant)
		self.folded = {fold(key): key for key in self.files}

	# ================
	# relative
	#
	# A written path as a snapshot key, or None when no snapshot holds it
	# (outside the content root, or in a folder the snapshot skips).
	# ================
	def relative(self, absolute: str) -> str | None:
		folded, root = os.path.normcase(absolute), os.path.normcase(self.root)
		if not folded.startswith(root + os.sep):
			return None
		relative = absolute[len(self.root) + 1:].replace(os.sep, "/")
		parts = relative.split("/")
		if parts[0].casefold() != self.content.casefold() or len(parts) < 2:
			return None
		if parts[1] in variant_settle.ASSET_BUILD_FOLDERS:
			return None
		return relative

	# ================
	# covers_content
	#
	# Whether a path no snapshot holds is the content root or a folder
	# above it: a write there can have changed anything.
	# ================
	def covers_content(self, absolute: str) -> bool:
		folded = os.path.normcase(absolute)
		return folded == self.content_folded or self.content_folded.startswith(folded + os.sep)

	# ================
	# drop_under
	# ================
	def drop_under(self, relative: str):
		prefix = fold(relative) + "/"
		for folded in [f for f in self.folded if f.startswith(prefix)]:
			self.files.pop(self.folded.pop(folded), None)

	# ================
	# put
	# ================
	def put(self, relative: str, absolute: Path, stat: os.stat_result):
		folded = fold(relative)
		key = self.folded.setdefault(folded, relative)
		self.files[key] = (stat.st_size, stat.st_mtime_ns, absolute)

	# ================
	# remove
	# ================
	def remove(self, relative: str):
		key = self.folded.pop(fold(relative), None)
		if key is not None:
			self.files.pop(key, None)

	# ================
	# refresh
	# ================
	def refresh(self, relatives):
		"""Rows whose file the runner replaced after the step (a relink onto stored bytes), stat'ed again."""
		for relative in relatives:
			self.track(os.path.join(self.root, relative.replace("/", os.sep)), relative)

	# ================
	# advance
	#
	# The view after a step that changed these paths (a WriteLog), or a
	# full scan when the log is opaque or missing, or names the content
	# root or a folder above it. Under full verification
	# (SRO_VERIFY_VARIANT_TREE=1) a log that leaned on a declaration is
	# checked against a full scan, and a change it did not name refuses
	# the build: a declaration that lies must not become trusted.
	# ================
	def advance(self, log: "WriteLog | None"):
		if log is None or log.opaque is not None:
			self.rescan()
			return
		self.advance_tracked(log)
		if log.declared and os.environ.get(variant_settle.VERIFY_ENV) == "1":
			self.verify_tracked()

	# ================
	# verify_tracked
	#
	# The tracked view against a full scan; any difference is a write
	# nobody named.
	# ================
	def verify_tracked(self):
		tracked = self.files
		self.rescan()
		moved = changed_keys(tracked, self.files)
		if moved:
			raise RuntimeError(f"a declared child process wrote {len(moved)} undeclared file(s), first {moved[0]}")

	# ================
	# advance_tracked
	#
	# Each written path stat'ed again, then each folder among them (or
	# left where a path went) scanned again. A write naming the content
	# root or a folder above it scans the whole tree instead.
	# ================
	def advance_tracked(self, log: "WriteLog"):
		written = [(absolute, self.relative(absolute)) for absolute in sorted(log.paths)]
		if any(relative is None and self.covers_content(absolute) for absolute, relative in written):
			self.rescan()
			return
		folders = []
		for absolute, relative in [pair for pair in written if pair[1] is not None]:
			folders += self.track(absolute, relative)
		for relative in folders:
			self.rescan_folder(relative)

	# ================
	# track
	#
	# One written path brought forward: a file put, a path now gone
	# removed. Returns the folders to scan again because of it: the path
	# itself when it is a folder now, or was anything and is gone.
	# ================
	def track(self, absolute: str, relative: str) -> list[str]:
		try:
			stat = os.stat(absolute)
		except OSError:
			self.remove(relative)
			return [relative]
		if os.path.isdir(absolute):
			return [relative]
		self.put(relative, Path(absolute), stat)
		return []

	# ================
	# rescan_folder
	# ================
	def rescan_folder(self, relative: str):
		self.drop_under(relative)
		absolute = Path(self.root) / relative
		if not absolute.is_dir():
			return
		for inner, path, stat in tree_scan.scan_files(absolute):
			self.put(f"{relative}/{inner}", path, stat)

	# ================
	# copy
	# ================
	def copy(self) -> dict:
		return dict(self.files)
