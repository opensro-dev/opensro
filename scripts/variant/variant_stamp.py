"""
===========================================================================

variant_stamp.py - an unchanged variant is not rebuilt

build_alexandria_variant.py reran every importer from extraction on every
release, about six minutes, even when nothing it reads had changed since
the last build of the same tree. The variant is a derivation: the same
code, flags and source files give the same tree. This module records what
one successful build read and lets the next one skip when all of it still
matches.

What the stamp covers:

	code       every file the builder can run (codeStamp.mjs codeClosure,
	           the owner the asset build's stamps use), plus the JSON files
	           beside those modules that a module names (the archive pins)
	env        every SRO_* variable except the ones that only name the asset
	           build's outputs or its parallelism (IGNORED_ENV); flags are
	           read under names that come from tables, so all are taken.
	           Only a digest of each value is stored: a shard secret set in
	           the same shell never reaches the stamp file
	arguments  the native, imported, VSRO and variant roots
	sources    every file under each source root: the native extraction,
	           the stage 1 import, the VSRO client, every importer source
	           variable that names an existing path (SOURCE_VARIABLE), and
	           the defaults their owners fall back to (the v1.696 inputs,
	           the Arabia population)

The variant tree itself must also still be what the last build left
(variant_settle.ledger_difference). A tree edited or half-deleted since then is
rebuilt, and the reason names the first file that differs.

A build clears the stamp before it writes anything and stamps only after it
succeeds, with the inputs it read before it started; if those changed during
the build the stamp is not written, so the next run rebuilds.

The large source roots are fingerprinted by (size, mtime), not hashed: the
native extraction and the pinned archives are never rewritten in place, so
a changed stat is at worst a needless rebuild. The stage 1 import is hashed
by content: the release train reruns stage 1 before every variant build
(ops variant_build.py), which rewrites the same bytes with fresh times,
and it is small (about 2,000 files, 150 MiB, about a second). So is any
single source file up to SMALL_FILE (the Arabia population).

===========================================================================
"""
from __future__ import annotations

import atexit
import hashlib
import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from core import build_progress
from core import child_outputs
from core import digest_cache
from core import state_document
from core import tree_scan
from variant import variant_settle
from core.atomic_write import file_digest
from core.sro_paths import REPO_ROOT, tree_state_root, trees_overlap
from core.named_variables import is_named_variable
from core import build_env
from core import game_tree

STAMP_FORMAT = "sro-variant-stamp"
STAMP_VERSION = 1
STAMP_NAME = "variant-stamp.json"
BUILDER = Path(__file__).with_name("build_alexandria_variant.py")
# The worker that answers codeStamp.mjs asks. Only the worker is named here:
# a Node script a Python file names is keyed whole as code it runs, and
# naming codeStamp.mjs itself took it whole into every key reaching this file.
CODE_STAMP_WORKER = REPO_ROOT / "scripts" / "build" / "shared" / "codeStampWorker.mjs"
# SRO_* variables the variant never reads: they name the asset build's own
# outputs (sro_paths resolves them, the importers never open them) or set
# how many workers run, not what they produce. SRO_CENSUS_JOBS is the UI
# census width the release now passes through (ops #507): r204l's rebuild
# read it as a variant input ("rebuilding: env:SRO_CENSUS_JOBS").
# The asset build's content caches (SRO_SHARED_CACHE_ROOT, generatedRoot.mjs)
# hold results named by their own inputs, never a variant input: r203's
# release walked the whole cache as a source, and each build's own cache
# writes made the next one rebuild the variant from scratch.
SHARED_CACHE_ROOT_ENV = "SRO_SHARED_CACHE_ROOT"
# The worker counts come from the one list every cache key shares
# (scripts/data/speed-variables.json).
SPEED_VARIABLES_PATH = REPO_ROOT / "scripts" / "data" / "speed-variables.json"
SPEED_VARIABLES = frozenset(json.loads(SPEED_VARIABLES_PATH.read_text(encoding="utf-8"))["variables"])
IGNORED_ENV = SPEED_VARIABLES | frozenset(("SRO_GENERATED_ROOT", "SRO_SERVER_GAME_DATA_ROOT", "SRO_CHECK_FORCE",
	SHARED_CACHE_ROOT_ENV))
ENV_PREFIX = "SRO_"
# The importers' source variables, by their naming convention:
# SRO_VSRO_ROOT, SRO_V1696_ROOT, SRO_AVATARS_ZIP, SRO_*_DATABASE,
# SRO_ARABIA_NESTS. A machine variable (the project folder) is named by no
# checked-in code and is never walked.
SOURCE_VARIABLE = re.compile(r"SRO_\w+_(?:ROOT|ZIP|DATABASE|NESTS)")
# The roots that name the asset build's trees and caches, not the variant's sources.
OUTPUT_ROOTS = frozenset(("SRO_GAME_ROOT", "SRO_GENERATED_ROOT", "SRO_SERVER_GAME_DATA_ROOT", SHARED_CACHE_ROOT_ENV))
# The key prefix of a root inside the variant's staging (portable_path).
STAGING_PREFIX = "@staging/"
# A single source file up to this size is hashed by content, not stat.
SMALL_FILE = 64 << 20
# Where the source files' content digests and the code keys' syntax-tree
# digests are kept between builds (source_digests_path, code_digests_path).
SOURCE_DIGESTS_NAME = "variant-source-digests.json"
CODE_DIGESTS_NAME = "variant-code-digests.json"
# The codeStamp.mjs exports the worker answers.
CODE_CLOSURE_EXPORT = "codeClosure"
MODULE_CLOSURES_EXPORT = "moduleClosureKeys"
CODE_HASH_EXPORT = "codeHash"
# The worker's rows in the build's phase tally.
CODE_STAMP_PHASE = "code-stamp"
WORKER_START_PHASE = "start"
WORKER_SOURCES_PHASE = "code-stamp/sources"
# How long the worker has to end once its input closes.
WORKER_EXIT_SECONDS = 5
# The parts of an input record: two compared whole, two key by key.
WHOLE_PARTS = ("code", "arguments")
KEYED_PARTS = ("env", "sources")

# The build's one stamp worker, made on the first ask (stamp_worker).
_worker = None


# ================
# stamp_path
# ================
def stamp_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / STAMP_NAME


# ================
# code_stamp
#
# One export of codeStamp.mjs (codeClosure or codeHash) on an entry file:
# the one owner of code closures, so the variant and the asset lanes agree
# on what counts as code (imports, named scripts, pin files beside a
# module). The entry defaults to the builder; the step journal keys each
# step from its own module through here (variant_steps.py).
# ================
def code_stamp(export: str, entry=BUILDER, repository_root: Path | None = None, rest=()):
	root = None if repository_root is None else str(repository_root)
	return stamp_worker().ask(export, [plain_argument(entry), root] + [plain_argument(item) for item in rest])


# ================
# plain_argument
# ================
def plain_argument(value):
	"""A worker argument as JSON holds it: a path as text, a list of them as a list."""
	return [plain_argument(item) for item in value] if isinstance(value, (list, tuple)) else str(value)


# ================
# StampWorker
#
# The build's one codeStampWorker.mjs process: started on the first ask,
# asked over JSON lines, ended at exit. Each ask used to start Node and
# load the stamp modules again (0.30 s of a 0.47 s answer, every step);
# the worker also keeps each unchanged file's text and parse between
# asks. Starts and asks are counted in the build's phase tally.
# ================
class StampWorker:
	def __init__(self):
		self.process = None

	# ================
	# running
	# ================
	def running(self) -> bool:
		return self.process is not None and self.process.poll() is None

	# ================
	# start
	#
	# Started inside whichever step asks first: it writes nothing and
	# reads only the checkout's code, never the variant tree, and its
	# answers are code identities the asker keys on.
	# ================
	def start(self):
		with build_progress.measure(WORKER_START_PHASE, files=1), child_outputs.read_only(reads=()):
			self.process = subprocess.Popen(
				["node", str(CODE_STAMP_WORKER)], cwd=REPO_ROOT, stdin=subprocess.PIPE,
				stdout=subprocess.PIPE, text=True, encoding="utf-8", bufsize=1,
			)

	# ================
	# exchange
	# ================
	def exchange(self, export: str, args: list) -> str:
		"""One request line out, one reply line back; "" when the worker ended."""
		if not self.running():
			self.start()
		self.process.stdin.write(json.dumps({"export": export, "args": args}) + "\n")
		self.process.stdin.flush()
		return self.process.stdout.readline()

	# ================
	# ask
	# ================
	def ask(self, export: str, args: list):
		with build_progress.measure(CODE_STAMP_PHASE):
			line = self.exchange(export, args)
		if not line:
			raise SystemExit(f"variant stamp: the code stamp worker ended while answering {export}")
		reply = json.loads(line)
		if not reply.get("ok"):
			raise SystemExit(f"variant stamp: {export} failed:\n{reply.get('error')}")
		counts = reply.get("counts") or {}
		build_progress.add(WORKER_SOURCES_PHASE, 0.0, files=counts.get("reads", 0))
		return reply["value"]

	# ================
	# close
	# ================
	def close(self):
		if self.running():
			self.end()
		self.process = None

	# ================
	# end
	# ================
	def end(self):
		"""Close the worker's input and wait for it; kill it when it does not end in time."""
		self.process.stdin.close()
		try:
			self.process.wait(timeout=WORKER_EXIT_SECONDS)
		except subprocess.TimeoutExpired:
			self.process.kill()


# ================
# stamp_worker
# ================
def stamp_worker() -> StampWorker:
	global _worker
	if _worker is None:
		_worker = StampWorker()
		atexit.register(_worker.close)
	return _worker


# ================
# code_closure
# ================
def code_closure(entry: Path = BUILDER, repository_root: Path | None = None) -> list[Path]:
	return [Path(file) for file in code_stamp(CODE_CLOSURE_EXPORT, entry, repository_root)]


# ================
# module_closures
#
# codeStamp's moduleClosures: for each (ran, imported) record of a step,
# what it ran and imported, their module-level imports and the pins beside
# them, and the scripts the files that ran name - every record in one Node
# start. Each closure comes with what its Node scripts can reach
# (scriptReach.mjs): {absolute path: {digest, flags} or None}, None for a
# script the step reaches none of.
# ================
def module_closures(records: list[tuple], repository_root: Path | None = None) -> list[tuple[list[Path], dict]]:
	if not records:
		return []
	return [
		([Path(file) for file in closure["files"]], closure["scripts"])
		for closure in code_stamp(MODULE_CLOSURES_EXPORT, records, repository_root)
	]


# ================
# code_hash
# ================
def code_hash() -> str:
	return code_stamp(CODE_HASH_EXPORT)


# ================
# source_roots
#
# Every file or folder the build may read data from, except the variant
# itself (a variable naming the variant or a folder that holds it is an
# output, not a source).
# ================
def source_roots(native: Path, imported: Path, vsro_root: Path, variant: Path, environ) -> list[Path]:
	# The Arabia nest extraction has no default (arabia_import.nests_path
	# refuses an unset SRO_ARABIA_NESTS); when set, the source-variable
	# walk below takes it, so a build without it still stamps.
	candidates = [native, imported, vsro_root, build_env.v1696_input_root(environ)]
	candidates += [Path(value.strip()) for key, value in environ.items() if names_source(key, value.strip())]
	output = variant.resolve()
	resolved = [Path(candidate).resolve() for candidate in candidates]
	return sorted({root for root in resolved if root.exists() and not trees_overlap(root, output)})


# ================
# names_source
# ================
def names_source(key: str, value: str) -> bool:
	"""Whether an environment variable names an importer's source by an absolute path."""
	if not SOURCE_VARIABLE.fullmatch(key) or key in OUTPUT_ROOTS:
		return False
	return bool(value) and Path(value).is_absolute()


# ================
# file_key
#
# One file's part of a fingerprint: its sha256 when content counts, else
# its size and mtime. A digest cache (digest_cache.py) answers the sha256
# of a file it already took, unread.
# ================
def file_key(path: Path, content: bool, stat: os.stat_result | None = None, cache=None) -> str:
	if content:
		return file_digest(path) if cache is None else cache.digest(path, stat)
	stat = path.stat() if stat is None else stat
	return f"{stat.st_size}\0{stat.st_mtime_ns}"


# ================
# native_skipped
#
# The top folders of the native root no variant build reads through it:
# the stage 1 import's own output. When that folder is the import in
# use it is a source root of its own (taken by content); when the build
# names another --imported-root (a release staging) it is never read. A
# stage 1 run in the hub rewrote it and so invalidated every variant
# step of an unrelated release build (r204h, 2188 s, #4251).
# ================
def native_skipped() -> tuple[str, ...]:
	# Imported here, not at load: it imports build_alexandria_variant, which
	# imports this module.
	from vsro import import_vsro_alexandria
	return (import_vsro_alexandria.OUTPUT_FOLDER,)


# ================
# tree_fingerprint
#
# sha256 over (relative path, file key) of a file or of every file under a
# folder. A single file up to SMALL_FILE is always taken by content. skip
# names top folders of root left out (native_skipped). The stat comes with
# the directory listing (tree_scan.py): 58k native files in 0.2 s, not 7 s.
# ================
def tree_fingerprint(root: Path, content: bool = False, skip: tuple[str, ...] = (), cache=None) -> str:
	digest = hashlib.sha256()
	if root.is_file():
		digest.update(file_key(root, content or root.stat().st_size <= SMALL_FILE, None, cache).encode())
		return digest.hexdigest()
	for relative, absolute, stat in tree_scan.scan_files(root, skip):
		digest.update(f"{relative}\0{file_key(absolute, content, stat, cache)}".encode("utf-8") + b"\n")
	return digest.hexdigest()


# ================
# source_fingerprint
#
# One source root's fingerprint under the build's arguments: the stage 1
# import in use is taken by content, and the native root leaves out the
# folders native_skipped names. The stamp and the step journal both ask
# here, so a root fingerprints the same way in both.
# ================
def source_fingerprint(root: Path, native=None, imported=None, cache=None) -> str:
	by_content = imported is not None and root == Path(imported).resolve()
	skip = native_skipped() if native is not None and root == Path(native).resolve() else ()
	return tree_fingerprint(root, by_content, skip, cache)


# ================
# portable_path
#
# A root's key text in the stamp. A root inside the staging that holds
# the variant (its stage 1 import, the variant itself) keys relative to
# that staging, so a staging copied or restored under another folder
# keeps its stamp: the content keys say whether anything moved. A root
# outside it (the checkout's native tree, the VSRO client) keys by its
# absolute path, as before. Keyed absolute, a staging copy rebuilt every
# step (#4337 bench: "rebuilding: arguments, sources:F:\...").
# ================
def portable_path(path: Path, variant: Path) -> str:
	resolved = Path(path).resolve()
	staging = Path(variant).resolve().parent
	try:
		return STAGING_PREFIX + resolved.relative_to(staging).as_posix()
	except ValueError:
		return str(resolved)


# ================
# env_text
#
# A variable's keyed text: an absolute path keys as portable_path does,
# so SRO_GAME_ROOT naming the staging's variant keys the same wherever
# that staging is; any other value keys as written.
# ================
def env_text(value: str, variant: Path) -> str:
	stripped = value.strip()
	if stripped and Path(stripped).is_absolute():
		return portable_path(Path(stripped), variant)
	return value


# ================
# read_inputs
#
# Everything the stamp covers, as one JSON-able record. The code digest is
# computed unless given (it runs node; a caller that already holds it
# passes it). It waits on node for about 0.7 s while the sources are stat
# calls, so the two run side by side: that 0.7 s was a quarter of the
# time an unchanged variant took to say so (#4337).
# ================
def read_inputs(native: Path, imported: Path, vsro_root: Path, variant: Path, environ=None, code=None) -> dict:
	environ = build_env.environment(environ)
	cache = digest_cache.DigestCache(source_digests_path(variant))
	with ThreadPoolExecutor(max_workers=1) as pool:
		pending = pool.submit(code_hash) if code is None else None
		sources = {
			portable_path(root, variant): source_fingerprint(root, native, imported, cache)
			for root in source_roots(native, imported, vsro_root, variant, environ)
		}
		code = code if pending is None else pending.result()
	inputs = {
		"code": code,
		"env": {
			key: hashlib.sha256(env_text(environ[key], variant).encode("utf-8")).hexdigest()
			for key in sorted(environ)
			if key.startswith(ENV_PREFIX) and key not in IGNORED_ENV and is_named_variable(REPO_ROOT, key)
		},
		"arguments": {
			"native": portable_path(native, variant),
			"imported": portable_path(imported, variant),
			"vsro": portable_path(vsro_root, variant),
			"variant": portable_path(variant, variant)
		},
		"sources": sources,
		"archives": native_archive_keys(native, cache)
	}
	cache.save()
	return inputs


# ================
# native_archive_keys
#
# The native client's archives by content: the variant reads its native
# files there in place (game_tree.variant_tree), so an archive that
# changes rebuilds it. The digest cache answers an unchanged archive
# without reading it again.
# ================
def native_archive_keys(native: Path, cache) -> dict:
	archive_root = Path(native).parent
	keys = {}
	for name in game_tree.GAME_ARCHIVES:
		archive = archive_root / f"{name}{game_tree.ARCHIVE_SUFFIX}"
		keys[name] = file_key(archive, True, cache=cache) if archive.is_file() else None
	return keys


# ================
# source_digests_path
#
# The digest cache of a variant's source files (digest_cache.py), in the
# tree's build state: the stamp and the step journal share it.
# ================
def source_digests_path(variant: Path) -> Path:
	return tree_state_root(variant) / SOURCE_DIGESTS_NAME


# ================
# code_digests_path
#
# Where the code keys' syntax-tree digests are kept between builds
# (variant_code.content_digest).
# ================
def code_digests_path(variant: Path) -> Path:
	return tree_state_root(variant) / CODE_DIGESTS_NAME


# ================
# differences
#
# The named parts of two input records that differ, for the log.
# ================
def differences(before: dict, after: dict) -> list[str]:
	changed = [part for part in WHOLE_PARTS if before.get(part) != after.get(part)]
	for part in KEYED_PARTS:
		old, new = before.get(part) or {}, after.get(part) or {}
		changed.extend(f"{part}:{key}" for key in sorted(set(old) | set(new)) if old.get(key) != new.get(key))
	return changed


# ================
# portable_stamp
#
# A stamp written before the staging-relative keys (portable_path) named
# its staging by absolute path. It is read as the record this code writes
# for the same build: its own variant argument says where that staging
# was, so the roots under it key relative. Read as written, every staging
# built before the change rebuilt once after it, on the spot or moved
# ("rebuilding: arguments, sources:H:\...\Alexandria_extracted"). The
# variables are kept as hashed: no release variable names a path inside
# its staging (the r-3e603747c stamp: 113 variables, none), and one that
# did rebuilds once.
# ================
def portable_stamp(stamp: dict) -> dict:
	arguments = stamp.get("arguments") or {}
	staging = recorded_staging(arguments)
	if staging is None:
		return stamp
	return {**stamp, "arguments": {name: portable_text(text, staging) for name, text in arguments.items()},
		"sources": {portable_text(root, staging): digest for root, digest in (stamp.get("sources") or {}).items()}}


# ================
# recorded_staging
#
# The staging a record's absolute arguments were written under (the
# folder that held its variant), or None for a record already keyed
# relative, or one that names no variant. The stamp and the step journal
# (variant_steps.py) both read their older records through it.
# ================
def recorded_staging(arguments: dict) -> Path | None:
	variant = arguments.get("variant") or ""
	if not variant or variant.startswith(STAGING_PREFIX):
		return None
	return Path(variant).parent


# ================
# portable_text
#
# A recorded absolute path as portable_path keys it, given the staging
# the record was written under; a path outside that staging is kept.
# ================
def portable_text(text: str, staging: Path) -> str:
	try:
		return STAGING_PREFIX + Path(text).relative_to(staging).as_posix()
	except ValueError:
		return text


# ================
# located_path
#
# The path a portable key text names for this variant: the reverse of
# portable_path.
# ================
def located_path(text: str, variant: Path) -> Path:
	if text.startswith(STAGING_PREFIX):
		return Path(variant).resolve().parent / text[len(STAGING_PREFIX):]
	return Path(text)


# ================
# load_stamp
#
# The inputs the last successful build recorded, or None.
# ================
def load_stamp(variant_root: Path) -> dict | None:
	stamp = state_document.read_document(stamp_path(variant_root), STAMP_FORMAT, "inputs", STAMP_VERSION)
	return None if stamp is None else portable_stamp(stamp)


# ================
# stale_parts
#
# Why the variant must be rebuilt for these inputs: an empty list when
# the stamp matches and the tree is still what that build left.
# ================
def stale_parts(variant_root: Path, inputs: dict, required_files=()) -> list[str]:
	stamp = load_stamp(variant_root)
	if stamp is None:
		return ["no stamp"]
	changed = differences(stamp, inputs)
	if changed:
		return changed
	missing = [name for name in required_files if not (Path(variant_root) / name).exists()]
	if missing:
		return [f"missing {name}" for name in missing]
	difference = variant_settle.tree_difference(variant_root)
	if difference:
		return [f"the variant tree changed since it was built: {difference}"]
	return []


# ================
# clear_stamp
#
# Called before a build writes anything, so a failed build leaves no stamp
# vouching for a half-written tree.
# ================
def clear_stamp(variant_root: Path) -> None:
	stamp_path(variant_root).unlink(missing_ok=True)


# ================
# write_stamp
# ================
def write_stamp(variant_root: Path, inputs: dict) -> None:
	state_document.write_document(stamp_path(variant_root), STAMP_FORMAT, "inputs", inputs, STAMP_VERSION)
