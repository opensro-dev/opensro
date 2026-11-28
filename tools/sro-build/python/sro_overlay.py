"""
===========================================================================

sro_overlay.py - an importer's view of the tree, written only to its overlay

sro-build runs each action (one importer call) as a transaction over the
committed tree. The committed tree is a manifest (path -> blob), never a
directory the action can write: this module redirects Python's filesystem
calls for paths under the action's virtual root.

	read a path	the overlay's file, else the committed blob (read-only),
			else FileNotFoundError; a tombstone hides the blob
	write a path	a file in the overlay; the committed blob is untouched
	remove a path	a tombstone in the overlay (an overlay file goes too)
	list a folder	the committed folder's entries merged with the overlay's

Paths outside the root pass through unchanged and are recorded as reads, so
the engine keys the action by what it opened. Patched: builtins.open /
io.open, os.stat, os.lstat, os.replace, os.rename, os.remove, os.unlink,
os.mkdir, os.makedirs, os.rmdir, os.listdir, os.scandir, and the C fast
paths ntpath binds for isdir / isfile / exists / islink on Windows.

An importer that starts a child process cannot be seen here; Overlay.run
refuses subprocess launches unless the action was declared unisolated, so
a missed write is an error, never a silent change to the committed tree.

===========================================================================
"""
from __future__ import annotations

import builtins
import io
import json
import ntpath
import os
import stat as stat_module
import subprocess
import sys
from pathlib import Path

_real = {
	"open": io.open,
	"stat": os.stat,
	"lstat": os.lstat,
	"replace": os.replace,
	"rename": os.rename,
	"remove": os.remove,
	"unlink": os.unlink,
	"mkdir": os.mkdir,
	"makedirs": os.makedirs,
	"rmdir": os.rmdir,
	"listdir": os.listdir,
	"scandir": os.scandir,
	"isdir": ntpath.isdir,
	"isfile": ntpath.isfile,
	"exists": ntpath.exists,
	"islink": ntpath.islink,
	"popen": subprocess.Popen.__init__,
}

TOMBSTONE = None
WRITE_MODES = frozenset("wax+")


# ================
# Overlay
#
# One action's view: root is the virtual tree path the importer was given;
# committed maps a casefolded relative path to (relative path as written,
# blob path); overlay is the action's own folder. written and removed are
# what the action changed, by casefolded path; reads are the paths outside
# the root it opened.
# ================
class Overlay:
	def __init__(self, root: str, committed: dict[str, tuple[str, str]], overlay: str, isolated: bool = True):
		self.root = os.path.normcase(os.path.abspath(root))
		self.committed = committed
		self.overlay = os.path.abspath(overlay)
		self.isolated = isolated
		self.written: dict[str, str] = {}
		self.removed: dict[str, str] = {}
		self.reads: set[str] = set()
		# folded folder -> {folded name: name}, for the committed entries, and
		# folded folder -> how many committed files under it are not removed:
		# a listing never walks the manifest.
		self.folders: dict[str, dict[str, str]] = {}
		self.live: dict[str, int] = {}
		for folded, (relative, _) in committed.items():
			self.index(relative)

	# ================
	# index
	# ================
	def index(self, relative: str) -> None:
		parent = ""
		for name in relative.split("/"):
			self.folders.setdefault(parent, {})[name.casefold()] = name
			parent = f"{parent}/{name.casefold()}" if parent else name.casefold()
		self.count(relative.casefold(), 1)

	# ================
	# count
	#
	# Move the live count of every folder above one committed file.
	# ================
	def count(self, folded: str, by: int) -> None:
		folder = folded.rpartition("/")[0]
		while folder:
			self.live[folder] = self.live.get(folder, 0) + by
			folder = folder.rpartition("/")[0]

	# ================
	# relative
	#
	# The path's place under the root, "/"-joined and as written, or None
	# for a path outside it.
	# ================
	def relative(self, path) -> str | None:
		if isinstance(path, int):
			return None
		text = os.path.normcase(os.path.abspath(os.fspath(path)))
		if isinstance(text, bytes):
			return None
		if text == self.root:
			return ""
		if not text.startswith(self.root + os.sep):
			return None
		written = os.path.abspath(os.fspath(path))
		return written[len(self.root) + 1:].replace(os.sep, "/")

	def overlay_path(self, relative: str) -> str:
		return os.path.join(self.overlay, "files", *relative.split("/"))

	# ================
	# source
	#
	# Where the bytes of a file under the root live now: the overlay's file,
	# the committed blob, or None (absent or removed).
	# ================
	def source(self, relative: str) -> str | None:
		folded = relative.casefold()
		if folded in self.written:
			return self.overlay_path(self.written[folded])
		if folded in self.removed:
			return None
		known = self.committed.get(folded)
		return known[1] if known else None

	def is_folder(self, relative: str) -> bool:
		folded = relative.casefold()
		if folded == "":
			return True
		if folded in self.written or (folded in self.committed and folded not in self.removed):
			return False
		if self.live.get(folded, 0) > 0:
			return True
		return _real["isdir"](os.path.join(self.overlay, "files", *relative.split("/")))

	# ================
	# entries
	#
	# A folder's names (as written) now: committed entries not removed, and
	# the overlay's.
	# ================
	def entries(self, relative: str) -> dict[str, str]:
		folded = relative.casefold()
		names = {}
		for key, name in self.folders.get(folded, {}).items():
			child = f"{folded}/{key}" if folded else key
			if child in self.removed and child not in self.written:
				continue
			if child in self.committed or self.live.get(child, 0) > 0:
				names[key] = name
		overlay_folder = os.path.join(self.overlay, "files", *relative.split("/")) if relative else os.path.join(self.overlay, "files")
		try:
			for name in _real["listdir"](overlay_folder):
				names[name.casefold()] = name
		except OSError:
			pass
		return names

	# ================
	# open
	# ================
	def open(self, file, mode="r", *args, **kwargs):
		relative = self.relative(file)
		if relative is None:
			if not isinstance(file, int) and not set(mode) & WRITE_MODES:
				self.reads.add(os.path.abspath(os.fspath(file)))
			return _real["open"](file, mode, *args, **kwargs)
		folded = relative.casefold()
		if set(mode) & WRITE_MODES:
			target = self.overlay_path(relative)
			_real["makedirs"](os.path.dirname(target), exist_ok=True)
			if folded not in self.written and ("a" in mode or "+" in mode or "r" in mode):
				# An append or update starts from the bytes the file holds now.
				source = self.source(relative)
				if source is not None:
					with _real["open"](source, "rb") as old, _real["open"](target, "wb") as new:
						new.write(old.read())
			self.written[folded] = relative
			if self.removed.pop(folded, None) is not None:
				self.count(folded, 1)
			return _real["open"](target, mode, *args, **kwargs)
		source = self.source(relative)
		if source is None:
			raise FileNotFoundError(2, "No such file or directory", os.fspath(file))
		return _real["open"](source, mode, *args, **kwargs)

	# ================
	# stat
	# ================
	def stat(self, path, *args, **kwargs):
		relative = self.relative(path)
		if relative is None:
			return _real["stat"](path, *args, **kwargs)
		source = self.source(relative)
		if source is not None:
			return _real["stat"](source)
		if self.is_folder(relative):
			return os.stat_result((stat_module.S_IFDIR | 0o777, 0, 0, 1, 0, 0, 0, 0, 0, 0))
		raise FileNotFoundError(2, "No such file or directory", os.fspath(path))

	# ================
	# replace
	# ================
	def replace(self, source, target, *args, **kwargs):
		from_relative, to_relative = self.relative(source), self.relative(target)
		if from_relative is None and to_relative is None:
			return _real["replace"](source, target, *args, **kwargs)
		if from_relative is None or to_relative is None:
			raise OSError(18, "sro_overlay: a move across the action's root", os.fspath(target))
		if from_relative.casefold() not in self.written:
			# Moving a committed file: its bytes come into the overlay first.
			with self.open(source, "rb") as old:
				data = old.read()
			with self.open(target, "wb") as new:
				new.write(data)
		else:
			destination = self.overlay_path(to_relative)
			_real["makedirs"](os.path.dirname(destination), exist_ok=True)
			_real["replace"](self.overlay_path(from_relative), destination)
			self.written.pop(from_relative.casefold())
			self.written[to_relative.casefold()] = to_relative
			if self.removed.pop(to_relative.casefold(), None) is not None:
				self.count(to_relative.casefold(), 1)
		self.remove_path(from_relative)

	# ================
	# remove_path
	# ================
	def remove_path(self, relative: str) -> None:
		folded = relative.casefold()
		if folded in self.written:
			_real["unlink"](self.overlay_path(self.written.pop(folded)))
		if folded in self.committed and folded not in self.removed:
			self.removed[folded] = relative
			self.count(folded, -1)

	def remove(self, path, *args, **kwargs):
		relative = self.relative(path)
		if relative is None:
			return _real["remove"](path, *args, **kwargs)
		if self.source(relative) is None:
			raise FileNotFoundError(2, "No such file or directory", os.fspath(path))
		self.remove_path(relative)

	def mkdir(self, path, *args, **kwargs):
		relative = self.relative(path)
		if relative is None:
			return _real["mkdir"](path, *args, **kwargs)
		if self.source(relative) is not None or self.is_folder(relative):
			raise FileExistsError(17, "File exists", os.fspath(path))
		_real["makedirs"](os.path.join(self.overlay, "files", *relative.split("/")), exist_ok=True)

	def makedirs(self, name, mode=0o777, exist_ok=False):
		relative = self.relative(name)
		if relative is None:
			return _real["makedirs"](name, mode, exist_ok)
		if self.source(relative) is not None:
			raise FileExistsError(17, "File exists", os.fspath(name))
		if self.is_folder(relative) and not exist_ok:
			raise FileExistsError(17, "File exists", os.fspath(name))
		_real["makedirs"](os.path.join(self.overlay, "files", *relative.split("/")), exist_ok=True)

	def rmdir(self, path, *args, **kwargs):
		relative = self.relative(path)
		if relative is None:
			return _real["rmdir"](path, *args, **kwargs)
		if self.entries(relative):
			raise OSError(41, "Directory not empty", os.fspath(path))
		try:
			_real["rmdir"](os.path.join(self.overlay, "files", *relative.split("/")))
		except FileNotFoundError:
			pass

	def listdir(self, path="."):
		relative = self.relative(path)
		if relative is None:
			return _real["listdir"](path)
		if not self.is_folder(relative):
			raise NotADirectoryError(20, "Not a directory", os.fspath(path))
		return sorted(self.entries(relative).values())

	def scandir(self, path="."):
		relative = self.relative(path)
		if relative is None:
			return _real["scandir"](path)
		return _Listing([Entry(self, os.path.join(os.fspath(path), name)) for name in self.listdir(path)])

	def isdir(self, path):
		relative = self.relative(path)
		return _real["isdir"](path) if relative is None else self.is_folder(relative)

	def isfile(self, path):
		relative = self.relative(path)
		return _real["isfile"](path) if relative is None else self.source(relative) is not None

	def exists(self, path):
		relative = self.relative(path)
		if relative is None:
			return _real["exists"](path)
		return self.source(relative) is not None or self.is_folder(relative)

	def islink(self, path):
		return _real["islink"](path) if self.relative(path) is None else False

	# ================
	# install / uninstall
	# ================
	def install(self) -> None:
		builtins.open = io.open = self.open
		os.stat = self.stat
		os.lstat = self.stat
		os.replace = os.rename = self.replace
		os.remove = os.unlink = self.remove
		os.mkdir, os.makedirs, os.rmdir = self.mkdir, self.makedirs, self.rmdir
		os.listdir, os.scandir = self.listdir, self.scandir
		ntpath.isdir, ntpath.isfile, ntpath.exists, ntpath.islink = self.isdir, self.isfile, self.exists, self.islink
		os.path.isdir, os.path.isfile, os.path.exists, os.path.islink = self.isdir, self.isfile, self.exists, self.islink
		if self.isolated:
			def refuse(*args, **kwargs):
				raise RuntimeError("sro_overlay: an isolated action started a child process; declare it unisolated")
			subprocess.Popen.__init__ = refuse

	def uninstall(self) -> None:
		builtins.open = io.open = _real["open"]
		os.stat, os.lstat = _real["stat"], _real["lstat"]
		os.replace, os.rename = _real["replace"], _real["rename"]
		os.remove, os.unlink = _real["remove"], _real["unlink"]
		os.mkdir, os.makedirs, os.rmdir = _real["mkdir"], _real["makedirs"], _real["rmdir"]
		os.listdir, os.scandir = _real["listdir"], _real["scandir"]
		ntpath.isdir, ntpath.isfile, ntpath.exists, ntpath.islink = _real["isdir"], _real["isfile"], _real["exists"], _real["islink"]
		os.path.isdir, os.path.isfile, os.path.exists, os.path.islink = ntpath.isdir, ntpath.isfile, ntpath.exists, ntpath.islink
		subprocess.Popen.__init__ = _real["popen"]

	# ================
	# effect
	#
	# What the action changed: [relative, overlay file] for each file it
	# left, [relative, None] for each committed file it removed.
	# ================
	def effect(self) -> list[list]:
		rows = [[relative, self.overlay_path(relative)] for relative in self.written.values()]
		rows += [[relative, TOMBSTONE] for folded, relative in self.removed.items() if folded not in self.written]
		return sorted(rows)


# ================
# Entry / _Listing
#
# What os.scandir yields under the root: the DirEntry surface importers
# use (name, path, is_dir, is_file, is_symlink, stat).
# ================
class Entry:
	def __init__(self, view: Overlay, path: str):
		self.view, self.path, self.name = view, path, os.path.basename(path)

	def is_dir(self, follow_symlinks=True):
		return self.view.isdir(self.path)

	def is_file(self, follow_symlinks=True):
		return self.view.isfile(self.path)

	def is_symlink(self):
		return False

	def is_junction(self):
		return False

	def stat(self, follow_symlinks=True):
		return self.view.stat(self.path)

	def inode(self):
		return 0

	def __fspath__(self):
		return self.path


class _Listing:
	def __init__(self, entries):
		self._entries = iter(entries)

	def __iter__(self):
		return self

	def __next__(self):
		return next(self._entries)

	def __enter__(self):
		return self

	def __exit__(self, *_):
		return False

	def close(self):
		pass


# ================
# decode_argument
#
# A request argument: {"path": text} is a Path (importers join onto
# their roots), a list is decoded item by item, anything else as is.
# ================
def decode_argument(value):
	if isinstance(value, dict) and set(value) == {"path"}:
		return Path(value["path"])
	if isinstance(value, list):
		return [decode_argument(item) for item in value]
	return value


# ================
# main
#
# The worker the engine starts for one action:
#   python sro_overlay.py <request.json> <reply.json>
# request: {root, committed: [[relative, blob], ...], overlay, isolated,
#           paths: [import folders], module, function, args}
# reply:   {ok, effect, reads, result} or {ok: false, error}
# The reply is written outside the root, after the view is uninstalled.
# ================
def main(request_path: str, reply_path: str) -> int:
	with _real["open"](request_path, "r", encoding="utf-8") as handle:
		request = json.load(handle)
	sys.path[:0] = request.get("paths", [])
	committed = {relative.casefold(): (relative, blob) for relative, blob in request["committed"]}
	view = Overlay(request["root"], committed, request["overlay"], request.get("isolated", True))
	module = __import__(request["module"], fromlist=["_"])
	function = getattr(module, request["function"])
	arguments = [decode_argument(value) for value in request.get("args", [])]
	view.install()
	try:
		result = function(*arguments)
		reply = {"ok": True, "effect": None, "reads": None, "result": result}
	except BaseException as failure:
		reply = {"ok": False, "error": f"{type(failure).__name__}: {failure}"}
	finally:
		view.uninstall()
	if reply["ok"]:
		reply["effect"] = view.effect()
		reply["reads"] = sorted(view.reads)
	with _real["open"](reply_path, "w", encoding="utf-8") as handle:
		json.dump(reply, handle, default=str)
	return 0 if reply["ok"] else 1


if __name__ == "__main__":
	raise SystemExit(main(sys.argv[1], sys.argv[2]))
