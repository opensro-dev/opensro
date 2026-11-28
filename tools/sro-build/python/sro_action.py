"""
===========================================================================

sro_action.py - run one importer call for sro-build and report what it read

	python sro_action.py <request.json> <reply.json>

The engine (Go) decides whether an action must run; when it must, it starts
this worker under a hard deadline. The worker imports the action's module,
calls its function with the request's arguments, and reports the action's
actual dependencies so the engine can key the next build by them alone:

	files	every path the action opened for reading (the audit hook's
		"open" event: builtins.open, io.open, os.open, and the open
		behind mmap and pathlib)
	dirs	every directory it listed (os.listdir, os.scandir)
	env	every environment variable it read, with the value it saw
		(None for an unset one)

Python's audit hooks are the interpreter's own reporting interface, not a
patch of the filesystem functions; they cannot redirect anything and need
no privilege on any OS. Writes are not intercepted: the action writes into
the staging folder the request names, which the engine adopts into its
content store only after the worker exits cleanly.

===========================================================================
"""
import json
import os
import sys

WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC


# ================
# Recorder
#
# What the action read. Paths are absolute and normalised; the engine
# classifies them (repository, pinned asset, staging, toolchain).
# ================
class Recorder:
	def __init__(self):
		self.files, self.dirs, self.env = set(), set(), {}
		self.active = False

	def hook(self, event, args):
		if not self.active:
			return
		if event == "open":
			path, mode, flags = args
			if isinstance(path, int) or path is None:
				return
			if isinstance(mode, str) and set(mode) & set("wax+"):
				return
			if isinstance(flags, int) and flags & WRITE_FLAGS:
				return
			self.files.add(os.path.abspath(os.fsdecode(path)))
		elif event in ("os.listdir", "os.scandir"):
			path = args[0]
			if isinstance(path, int):
				return
			self.dirs.add(os.path.abspath(os.fsdecode(path if path is not None else ".")))


# ================
# RecordingEnviron
#
# os.environ for the action: every read is recorded with its value.
# os.getenv and os.environ.get both go through __getitem__ / get.
# ================
class RecordingEnviron(dict):
	def __init__(self, base, recorder):
		super().__init__(base)
		self.recorder = recorder

	def __getitem__(self, key):
		self.recorder.env[key] = dict.get(self, key)
		return dict.__getitem__(self, key)

	def get(self, key, default=None):
		self.recorder.env[key] = dict.get(self, key)
		return dict.get(self, key, default)

	def __contains__(self, key):
		self.recorder.env[key] = dict.get(self, key)
		return dict.__contains__(self, key)


# ================
# decode
#
# A request argument: {"path": text} is a pathlib.Path, a list decodes
# item by item, anything else is passed as is.
# ================
def decode(value):
	from pathlib import Path
	if isinstance(value, dict) and set(value) == {"path"}:
		return Path(value["path"])
	if isinstance(value, list):
		return [decode(item) for item in value]
	return value


# ================
# main
#
# request: {paths: [import folders], module, function, args, env: {k: v}}
# reply:   {ok, deps: {files, dirs, env}, modules, error}
# ================
def main(request_path, reply_path):
	with open(request_path, "r", encoding="utf-8") as handle:
		request = json.load(handle)
	sys.path[:0] = request.get("paths", [])
	os.environ.update(request.get("env", {}))
	recorder = Recorder()
	sys.addaudithook(recorder.hook)
	os.environ = RecordingEnviron(os.environ, recorder)
	reply = {"ok": False}
	recorder.active = True
	try:
		module = __import__(request["module"], fromlist=["_"])
		getattr(module, request["function"])(*[decode(arg) for arg in request.get("args", [])])
		reply["ok"] = True
	except BaseException as failure:
		reply["error"] = f"{type(failure).__name__}: {failure}"
	recorder.active = False
	# Every module the action loaded is code it depends on, whether or not
	# the audit hook saw its open (a cached .pyc is read for its source).
	modules = sorted({os.path.abspath(m.__file__) for m in list(sys.modules.values())
		if getattr(m, "__file__", None)})
	reply["deps"] = {"files": sorted(recorder.files), "dirs": sorted(recorder.dirs),
		"env": dict(sorted(recorder.env.items()))}
	reply["modules"] = modules
	# The toolchain: files under these prefixes are the interpreter's own,
	# keyed by the executable's identity instead of one dep per file.
	import site
	prefixes = {sys.prefix, sys.base_prefix, sys.exec_prefix}
	prefixes.update(site.getsitepackages() + [site.getusersitepackages()])
	reply["tool"] = {"executable": os.path.abspath(sys.executable), "version": sys.version,
		"prefixes": sorted(os.path.abspath(p) for p in prefixes if p)}
	with open(reply_path, "w", encoding="utf-8") as handle:
		json.dump(reply, handle)
	return 0 if reply["ok"] else 1


if __name__ == "__main__":
	raise SystemExit(main(sys.argv[1], sys.argv[2]))
