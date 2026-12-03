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

import os
from pathlib import Path

from core import child_outputs
from core import tree_scan
from variant import variant_settle
from variant import variant_tree_reads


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
#
# os.mkdir is not one of them: a new folder holds no file the snapshot
# counts, and each file later put in it raises its own event. Counted,
# it rescanned the folder named, and mkdir(parents=True) names the first
# folder that exists: a step adding a folder under Data_extracted
# rescanned its 65,045 files (about 4.5 s) for no change (r205 rehearsal,
# opensro #4337).
# ================
WRITE_EVENTS = {
	"os.remove": (0,), "os.rmdir": (0,), "os.rename": (0, 1), "os.replace": (0, 1), "os.link": (1,),
	"os.symlink": (1,), "os.truncate": (0,), "os.utime": (0,), "os.chmod": (0,),
	"shutil.copyfile": (1,), "shutil.copymode": (1,), "shutil.copystat": (1,), "shutil.copytree": (1,),
	"shutil.rmtree": (0,), "shutil.move": (0, 1),
	# shutil.copy2 on Windows copies through CopyFile2 and raises no
	# shutil.copyfile event.
	"_winapi.CopyFile2": (1,),
}


class WriteLog:
	def __init__(self, content_root: Path | None = None):
		# The variant content root (absolute, case-folded): an in-place write
		# of a shared file under it is refused (in_place).
		self.content = None if content_root is None else os.path.normcase(os.path.abspath(content_root))
		self.paths: set[str] = set()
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
		if self.content is None or isinstance(path, int) or path is None:
			return
		try:
			absolute = os.path.abspath(os.fsdecode(os.fspath(path)))
			if not os.path.normcase(absolute).startswith(self.content + os.sep):
				return
			links = os.lstat(absolute).st_nlink
		except (OSError, TypeError):
			return
		if links > 1:
			raise PermissionError(
				f"refused an in-place write of {absolute}: it shares its bytes with {links - 1} other name(s); "
				"write it with write_atomically"
			)

	def add(self, path):
		if isinstance(path, int) or path is None:
			return
		try:
			self.paths.add(os.path.abspath(os.fsdecode(os.fspath(path))))
		except TypeError:
			pass

	def audit(self, event, args):
		if event == "open":
			mode = args[1] if len(args) > 1 else None
			flags = args[2] if len(args) > 2 else 0
			if isinstance(mode, str):
				if any(mark in mode for mark in ("w", "a", "x", "+")):
					self.add(args[0])
					if "x" not in mode:
						self.in_place(args[0])
			elif isinstance(flags, int) and flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC):
				self.add(args[0])
				if flags & (os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_TRUNC) and not flags & os.O_EXCL:
					self.in_place(args[0])
		elif event in WRITE_EVENTS:
			for position in WRITE_EVENTS[event]:
				if position < len(args):
					self.add(args[position])
			if event == "os.truncate" and args:
				self.in_place(args[0])
		elif event in variant_tree_reads.OPAQUE_EVENTS:
			# The three classes of child_outputs.py: a library on the
			# read-only list, a call under a declaration (read-only, or a
			# managed writer whose manifest is read when the step ends), or
			# unknown, which keeps the full scan.
			if event == "ctypes.dlopen" and args and child_outputs.read_only_library(args[0]):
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
		for declaration in self.declarations:
			if declaration.writes is None:
				self.opaque = self.opaque or "a managed writer named no readable output manifest"
				continue
			for path in declaration.writes:
				self.add(path)


# ================
# SnapshotView
#
# The tree's snapshot (snapshot's {relative: (size, mtime, absolute)}),
# kept across the steps of one build and brought forward by the paths a
# step's WriteLog names: each is stat'ed again, a folder among them is
# scanned again, and anything under a path now gone leaves. Keys keep
# the case the scan found; a write names a path in whatever case the
# importer spelled it, so they are matched folded (normcase).
# ================
def fold(relative: str) -> str:
	return os.path.normcase(relative).replace(os.sep, "/")


class SnapshotView:
	def __init__(self, variant_root: Path):
		self.variant = Path(variant_root)
		self.root = os.path.abspath(self.variant)
		self.content = variant_settle.CONTENT_ROOT
		self.rescan()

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

	def drop_under(self, relative: str):
		prefix = fold(relative) + "/"
		for folded in [f for f in self.folded if f.startswith(prefix)]:
			self.files.pop(self.folded.pop(folded), None)

	def put(self, relative: str, absolute: Path, stat: os.stat_result):
		folded = fold(relative)
		key = self.folded.setdefault(folded, relative)
		self.files[key] = (stat.st_size, stat.st_mtime_ns, absolute)

	def remove(self, relative: str):
		key = self.folded.pop(fold(relative), None)
		if key is not None:
			self.files.pop(key, None)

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
			tracked = self.files
			self.rescan()
			moved = sorted(key for key in set(tracked) | set(self.files)
				if (tracked.get(key) or (None, None))[:2] != (self.files.get(key) or (None, None))[:2])
			if moved:
				raise RuntimeError(
					f"a declared child process wrote {len(moved)} undeclared file(s), first {moved[0]}"
				)

	def advance_tracked(self, log: "WriteLog"):
		content = os.path.normcase(os.path.join(self.root, self.content))
		folders = []
		for absolute in sorted(log.paths):
			relative = self.relative(absolute)
			if relative is None:
				folded = os.path.normcase(absolute)
				if folded == content or content.startswith(folded + os.sep):
					self.rescan()
					return
				continue
			try:
				stat = os.stat(absolute)
			except OSError:
				stat = None
			if stat is None:
				self.remove(relative)
				folders.append(relative)
			elif os.path.isdir(absolute):
				folders.append(relative)
			else:
				self.put(relative, Path(absolute), stat)
		for relative in folders:
			self.drop_under(relative)
			absolute = Path(self.root) / relative
			if absolute.is_dir():
				for inner, path, stat in tree_scan.scan_files(absolute):
					self.put(f"{relative}/{inner}", path, stat)

	def copy(self) -> dict:
		return dict(self.files)
