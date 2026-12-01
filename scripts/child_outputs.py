"""
===========================================================================

child_outputs.py - what a child process or native library writes, said aloud

A variant step's write log (variant_snapshot.WriteLog) follows the audit
events Python raises for its own file writes. A process the step starts,
a native library it loads or installed package code it runs can write
behind those events, so each made the log opaque and the runner rescanned
the whole tree after the step: 72k files, 122.7 s for base (pycryptodome's
Blowfish for the pk2 archives), 4.7-7.5 s for items and the three avatar
steps (the Node resource audit and model screen), r205 rehearsal,
opensro #4337.

Each such call now has one of three classes, named where it is made:

  read-only        writes nothing in the variant tree:
                     with child_outputs.read_only():
                         subprocess.run(...)
                   and the native libraries and installed packages that
                   only compute in memory (READ_ONLY_LIBRARIES,
                   READ_ONLY_PACKAGES), whose own file writes, if any,
                   go through Python's audited open;
  managed writer   writes files and names every one in an output manifest
                   (one path per line, UTF-8) at the path the child finds
                   in SRO_OUTPUT_MANIFEST:
                     with child_outputs.writer() as manifest:
                         subprocess.run(..., env={**os.environ, **manifest.env})
                   A manifest that is missing or unreadable makes the step
                   unknown again;
  unknown          anything else: the log goes opaque and the tree is
                   scanned in full, as before.

A read-only declaration may also say what the child reads of the variant
tree (variant_tree_reads.py, the step's read key): reads= names the tree
paths it opens, () for a child whose whole input arrives on its stdin.
Without reads= the child's reads are unknown and the step keeps the
chain key, so any earlier change reruns it (r-3e603747c: 20 of 52 steps,
about 700 s, opensro #4337):
                     with child_outputs.read_only(reads=()):
                         subprocess.run(..., input=request)
The child's own code is already in the step's code key: the closure of
the step's Python takes the reach of every Node script it names
(codeStamp.mjs moduleClosureKeys, scriptReach.mjs).

A declaration is a claim, and SRO_VERIFY_VARIANT_TREE=1 checks it: the
runner then rescans after every declared step as well and refuses the
build when the tree moved anywhere the log did not name
(variant_snapshot.SnapshotView.advance).

This module imports nothing of the build: an importer, the lock and the
runner all use it without pulling each other in.

===========================================================================
"""
from __future__ import annotations

import contextlib
import os
import tempfile

MANIFEST_ENV = "SRO_OUTPUT_MANIFEST"
# Native libraries loaded inside a step that only compute in memory:
# kernel32 (ctypes' own import, the lock's liveness probe) and
# pycryptodome's raw cipher libraries (the pk2 Blowfish).
READ_ONLY_LIBRARIES = frozenset({"kernel32"})
READ_ONLY_LIBRARY_PREFIXES = ("_raw_",)
# Installed packages whose code a step runs without leaving Python's
# audited file calls: pycryptodome (in-memory ciphers).
READ_ONLY_PACKAGES = frozenset({"Crypto"})

# The declarations in force, innermost last.
_declared: list["Declaration"] = []


# ================
# Declaration
#
# One block's class: "read-only", or "writer" with the paths its manifest
# named once the block ended (None until then, or when it named nothing
# readable). reads is the tree paths the child reads, or None when they
# are unknown.
# ================
class Declaration:
	def __init__(self, kind: str, reads=None):
		self.kind = kind
		self.writes: list[str] | None = [] if kind == "read-only" else None
		self.manifest: str | None = None
		self.env: dict[str, str] = {}
		self.reads: tuple | None = None if reads is None else tuple(reads)


# ================
# read_only
#
# reads: the tree paths the child reads (the module header); left out,
# its reads are unknown.
# ================
@contextlib.contextmanager
def read_only(reads=None):
	declaration = Declaration("read-only", reads)
	_declared.append(declaration)
	try:
		yield declaration
	finally:
		_declared.pop()


# ================
# writer
#
# A managed writer: the block's children find the manifest path in
# declaration.env; when the block ends its lines are the declared writes.
# ================
@contextlib.contextmanager
def writer():
	declaration = Declaration("writer")
	handle, declaration.manifest = tempfile.mkstemp(prefix="sro-output-manifest-", suffix=".txt")
	os.close(handle)
	declaration.env = {MANIFEST_ENV: declaration.manifest}
	_declared.append(declaration)
	try:
		yield declaration
	finally:
		_declared.pop()
		try:
			with open(declaration.manifest, encoding="utf-8") as lines:
				named = [line.rstrip("\r\n") for line in lines if line.strip()]
			declaration.writes = [os.path.abspath(path) for path in named]
		except OSError:
			declaration.writes = None
		with contextlib.suppress(OSError):
			os.unlink(declaration.manifest)


# ================
# active
#
# The innermost declaration in force, else None (unknown).
# ================
def active() -> Declaration | None:
	return _declared[-1] if _declared else None


# ================
# read_only_library
#
# Whether a ctypes.dlopen of this name loads a library on the read-only
# list.
# ================
def read_only_library(name) -> bool:
	if not isinstance(name, str):
		return False
	stem = os.path.splitext(os.path.basename(name))[0].lower()
	return stem in READ_ONLY_LIBRARIES or stem.startswith(READ_ONLY_LIBRARY_PREFIXES)


# ================
# read_only_package
#
# Whether an installed code path belongs to a package on the read-only
# list (its top-level folder under site-packages).
# ================
def read_only_package(path: str, package_root: str) -> bool:
	relative = os.path.normcase(path)[len(package_root):].lstrip("\\/")
	top = relative.replace("\\", "/").split("/", 1)[0]
	return top in {os.path.normcase(name) for name in READ_ONLY_PACKAGES}
