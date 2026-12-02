"""
===========================================================================

variant_settle.py - a rebuilt variant keeps the timestamps of unchanged files

build_alexandria_variant.py rebuilds the expanded game root in place: it
re-adds 13,633 VSRO files, restores native tables and re-imports every
layer on each run. Most files end with the bytes they held before, but
with a fresh mtime, and every cache downstream keys on (size, mtime): the
image discovery and conversion (convert_images.py), the resource build
fingerprint, the lane memo, the file hash cache. One variant rebuild
therefore reconverted all 25,629 images (release 55e35e3e3, 2026-11-16)
and replayed no lane at all.

settle() runs after a successful variant build. A ledger beside the tree
records each file's size, mtime and SHA-256 as the last build left it. A
file whose size and mtime still match is trusted unread; any other is
hashed, and when its bytes equal the ledger's its old mtime is restored,
so the downstream caches see the tree exactly as unchanged as it is. A
file whose bytes did change keeps its new mtime. The ledger is rewritten
with what the tree now holds, so files that left the tree leave it too.

The ledger lives in the build state beside the tree (<root>/.state), never
in the checkout, so every worktree that rebuilds the variant shares it.

settle only re-times files the variant owns. The variant build hard-links
the native extraction's folders (variant_files.link_tree), and
a time set on a link is set on the native file too, so a file with more
than one link keeps whatever time it has: settle records it as it stands.

The asset build writes a few imports of its own beside the extraction
(ASSET_BUILD_FOLDERS). They are not variant content: a full variant build
removes them and the asset build writes them again, so a ledger that counted
them saw a "changed" tree on every run and rebuilt the variant (7.4 minutes)
to produce no change at all (r201, 2026-11-18).

The ledger is sharded by folder (GROUP_DEPTH levels below the content
root): one shard per folder holds its files' entries, and an index holds
each folder's file count, content digest and shard digest, the root
digest over the folders, the stat of every directory and the content
root's top-level names. A settle told which paths a build changed
(changed=) rescans, hashes and rewrites only those folders' shards, plus
any folder whose recorded directory moved (a write nothing reported), and
writes the index last: one changed file rewrites one shard and the index,
never the whole ledger (#4337). The index is the producer's committed
content identity of the tree; the asset build's fingerprint reads it
instead of walking the tree (treeIdentity.mjs).

quick_difference compares the directory stats and top-level names only:
a file added, removed or renamed moves its directory. ledger_difference
is the full verification (every file read and hashed), run when
SRO_VERIFY_VARIANT_TREE=1 and when the quick check fails
(moved_difference: a tree that reads back whole is still the build's).

===========================================================================
"""
from __future__ import annotations

import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from core import state_document
from core import tree_scan
from vsro.import_vsro_optional_teleport import OUTPUT_FOLDER as OPTIONAL_TELEPORT_FOLDER
from core.prepare_client_resources import file_digest
from core.sro_paths import tree_state_root

LEDGER_FORMAT = "sro-variant-content"
# 2: sharded by folder behind an index (the v1 ledger was one document).
LEDGER_VERSION = 2
LEGACY_LEDGER_VERSION = 1
LEGACY_LEDGER = "variant-content.json"
INDEX_FORMAT = "sro-variant-content-index"
LEDGER_FOLDER = "variant-content"
INDEX_NAME = "index.json"
# Written before a commit touches any shard and removed after its index:
# while it stands the ledger is mid-commit, the identity and the quick
# check refuse the tree, and the next settle redoes the folders it names.
PENDING_NAME = "pending.json"
PENDING_FORMAT = "sro-variant-content-pending"
# Folders this many levels below the content root are the ledger's
# shards and the identity's lines ("Data_extracted/prim").
GROUP_DEPTH = 2
# The trees settle walks: the game data the build reads. The build state,
# the generated tree and loose root files are not variant content.
CONTENT_ROOT = "extracted"
# Folders under the content root that the asset build writes, not the
# variant build: laterClientImports.mjs runs their importers after the
# variant is settled, and the server game data reads them from there.
ASSET_BUILD_FOLDERS = frozenset((OPTIONAL_TELEPORT_FOLDER,))
# The full verification runs when this is VERIFY_ON, with VERIFY_THREADS
# files read at once.
VERIFY_ENV = "SRO_VERIFY_VARIANT_TREE"
VERIFY_ON = "1"
VERIFY_THREADS = 16
# A shard's file name: the head of its folder's SHA-256.
SHARD_NAME_HEX = 24
SHARD_SUFFIX = ".json"
# A ledger entry is [size, mtime_ns, sha256].
ENTRY_SIZE = 0
ENTRY_MTIME = 1
ENTRY_SHA = 2
# An index record of one folder is [file count, content digest, shard digest].
GROUP_FILES = 0
GROUP_SHARD = 2
# A file no other name shares: the only kind settle re-times.
SINGLE_LINK = 1
# What a recorded directory did since the index was written.
DIRECTORY_CHANGED = "changed"
DIRECTORY_GONE = "is gone"
# How many files settle hashes at once unless told.
DEFAULT_JOBS = 8


# ================
# ledger_path
#
# The index; the shards sit beside it.
# ================
def ledger_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / LEDGER_FOLDER / INDEX_NAME


# ================
# group_of
#
# The folder a content path ("extracted/a/b/c") belongs to ("a/b").
# ================
def group_of(relative: str) -> str:
	return "/".join(relative.split("/")[1:1 + GROUP_DEPTH])


# ================
# shard_name
# ================
def shard_name(group: str) -> str:
	return hashlib.sha256(group.encode("utf-8")).hexdigest()[:SHARD_NAME_HEX] + SHARD_SUFFIX


# ================
# group_digest
#
# A folder's content: its files' tree-relative paths, sizes and SHA-256,
# no mtimes. treeIdentity.mjs takes it as is.
# ================
def group_digest(entries: dict[str, list]) -> str:
	hasher = hashlib.sha256()
	prefix = len(CONTENT_ROOT) + 1
	for relative in sorted(entries):
		size, _, sha = entries[relative]
		hasher.update(f"{relative[prefix:]}|{size}|{sha}\n".encode("utf-8"))
	return hasher.hexdigest()


# ================
# root_digest
# ================
def root_digest(groups: dict[str, list]) -> str:
	hasher = hashlib.sha256()
	for group in sorted(groups):
		files, digest, _ = groups[group]
		hasher.update(f"{group}|{files}|{digest}\n".encode("utf-8"))
	return hasher.hexdigest()


# ================
# load_index
# ================
def load_index(variant_root: Path) -> dict | None:
	index = state_document.read_document(ledger_path(variant_root), INDEX_FORMAT, "index", LEDGER_VERSION)
	if index is None or not isinstance(index.get("groups"), dict) or not isinstance(index.get("directories"), dict):
		return None
	return index


# ================
# load_shard
#
# One folder's entries, or None when the shard is gone or is not the one
# the index committed (its bytes' digest differs).
# ================
def load_shard(variant_root: Path, group: str, index: dict) -> dict | None:
	recorded = index["groups"].get(group)
	if recorded is None:
		return {}
	try:
		data = (ledger_path(variant_root).parent / shard_name(group)).read_bytes()
	except OSError:
		return None
	if hashlib.sha256(data).hexdigest() != recorded[GROUP_SHARD]:
		return None
	try:
		document = json.loads(data)
	except ValueError:
		return None
	entries = document.get("entries") if isinstance(document, dict) else None
	return entries if isinstance(entries, dict) else None


# ================
# pending_path
# ================
def pending_path(variant_root: Path) -> Path:
	return ledger_path(variant_root).parent / PENDING_NAME


# ================
# pending_groups
#
# The folders an interrupted commit was writing, None when none was
# interrupted, or every recorded folder when the marker is unreadable.
# ================
def pending_groups(variant_root: Path, index: dict | None) -> set[str] | None:
	path = pending_path(variant_root)
	if not path.exists():
		return None
	body = state_document.read_document(path, PENDING_FORMAT, "pending")
	if body is None or not isinstance(body.get("groups"), list):
		return set(index["groups"]) if index else set()
	return set(body["groups"])


# ================
# variant_of
#
# The variant root an index path belongs to.
# ================
def variant_of(path: Path) -> Path:
	return Path(path).parent.parent.parent


# ================
# load_ledger
#
# {relative path: [size, mtime_ns, sha256]} for the whole tree; a missing,
# unreadable, foreign or torn ledger is empty, so the worst case is one
# full hash. A v1 ledger (one document in the state) is read once, so the
# first v2 settle trusts what it recorded.
# ================
def load_ledger(path: Path) -> dict[str, list]:
	variant_root = variant_of(path)
	index = load_index(variant_root)
	if index is None:
		legacy = tree_state_root(variant_root) / LEGACY_LEDGER
		return state_document.read_document(legacy, LEDGER_FORMAT, "entries", LEGACY_LEDGER_VERSION) or {}
	shards = [load_shard(variant_root, group, index) for group in index["groups"]]
	if any(shard is None for shard in shards):
		return {}
	entries: dict[str, list] = {}
	for shard in shards:
		entries.update(shard)
	return entries


# ================
# write_ledger
#
# Every folder's shard and the index for these entries: a full record.
# ================
def write_ledger(path: Path, entries: dict[str, list]) -> None:
	variant_root = variant_of(path)
	commit(variant_root, None, grouped_entries(entries), None, directory_stats(variant_root))


# ================
# grouped_entries
# ================
def grouped_entries(entries: dict[str, list]) -> dict[str, dict]:
	grouped: dict[str, dict] = {}
	for relative, entry in entries.items():
		grouped.setdefault(group_of(relative), {})[relative] = entry
	return grouped


# ================
# commit
#
# Writes the shards of the folders in `affected` (removing those now
# empty), then the index, which carries every other folder's record over
# from `previous`. affected None is a full record: every folder of
# `grouped`, and shards of folders that are gone (and a v1 ledger) leave.
# The index goes last: a settle that dies before it leaves the old index,
# whose shard digests no longer match the shards it rewrote, so the next
# load reads those folders as unknown and hashes them again.
# ================
def commit(variant_root: Path, previous: dict | None, grouped: dict[str, dict], affected: set[str] | None,
		directories: tuple[dict, list]) -> dict:
	folder = ledger_path(variant_root).parent
	folder.mkdir(parents=True, exist_ok=True)
	full = affected is None
	redone = list(grouped if full else affected)
	# The marker first: a commit that dies from here on is found and redone.
	interrupted = pending_groups(variant_root, previous) or set()
	writing = sorted(set(redone) | interrupted)
	state_document.write_document(pending_path(variant_root), PENDING_FORMAT, "pending", {"groups": writing})
	groups = {} if full or previous is None else dict(previous["groups"])
	recorded_groups = previous["groups"] if previous else {}
	written = {
		group: write_shard(folder, group, grouped.get(group) or {}, recorded_groups.get(group)) for group in redone
	}
	groups.update({group: record for group, record in written.items() if record is not None})
	for group in [group for group, record in written.items() if record is None]:
		groups.pop(group, None)
	stats, top = directories
	index = {
		"groups": groups,
		"root": root_digest(groups),
		"directories": stats,
		"top": top,
		"excluded": sorted(ASSET_BUILD_FOLDERS),
	}
	state_document.write_document(ledger_path(variant_root), INDEX_FORMAT, "index", index, LEDGER_VERSION)
	pending_path(variant_root).unlink(missing_ok=True)
	if full:
		drop_unnamed_shards(variant_root, groups)
	return index


# ================
# write_shard
#
# One folder's shard, written unless the recorded one already holds these
# bytes. Returns the folder's index record, or None for a folder now
# empty, whose shard leaves.
# ================
def write_shard(folder: Path, group: str, entries: dict, recorded: list | None) -> list | None:
	path = folder / shard_name(group)
	if not entries:
		path.unlink(missing_ok=True)
		return None
	data = json.dumps({"entries": entries, "format": LEDGER_FORMAT, "group": group, "version": LEDGER_VERSION},
		separators=(",", ":"), sort_keys=True).encode("utf-8")
	sha = hashlib.sha256(data).hexdigest()
	if recorded is None or recorded[GROUP_SHARD] != sha or not path.is_file():
		state_document.write_atomically(path, data)
	return [len(entries), group_digest(entries), sha]


# ================
# drop_unnamed_shards
#
# After a full record: the shards of folders that are gone, and the v1
# ledger.
# ================
def drop_unnamed_shards(variant_root: Path, groups: dict) -> None:
	folder = ledger_path(variant_root).parent
	names = {shard_name(group) for group in groups} | {INDEX_NAME, PENDING_NAME}
	for stale in [path for path in folder.iterdir() if path.name not in names and path.suffix == SHARD_SUFFIX]:
		stale.unlink(missing_ok=True)
	(tree_state_root(variant_root) / LEGACY_LEDGER).unlink(missing_ok=True)


# ================
# directory_stats
#
# ({tree-relative directory: mtime_ns as text}, sorted top-level names) for the
# content tree, below `under` (a tree-relative folder) or all of it. The
# content root itself is named by its top-level names instead of its
# time: the asset build adds ASSET_BUILD_FOLDERS there after the settle.
# ================
def directory_stats(variant_root: Path, under: str = "") -> tuple[dict, list]:
	content = Path(variant_root) / CONTENT_ROOT
	stats: dict[str, int] = {}
	start = content / under if under else content
	pending = [(str(start), under + "/" if under else "")]
	while pending:
		directory, prefix = pending.pop()
		children = child_directories(directory, prefix)
		stats.update({relative: mtime_text(path) for relative, path in children})
		pending.extend((path, relative + "/") for relative, path in children)
	return stats, top_names(variant_root)


# ================
# child_directories
#
# (tree-relative path, absolute path) of each directory in one: no link,
# and at the content root none of the asset build's folders. A directory
# that is gone holds none.
# ================
def child_directories(directory: str, prefix: str) -> list[tuple[str, str]]:
	try:
		listing = os.scandir(directory)
	except (FileNotFoundError, NotADirectoryError):
		return []
	with listing:
		folders = [entry for entry in listing if entry.is_dir() and not entry.is_symlink()]
	return [(prefix + entry.name, entry.path) for entry in folders if prefix or entry.name not in ASSET_BUILD_FOLDERS]


# ================
# mtime_text
#
# A directory's mtime in nanoseconds as decimal text: the index is read by
# JavaScript too, whose JSON numbers round anything past 2**53.
# ================
def mtime_text(path) -> str:
	return str(os.stat(path).st_mtime_ns)


# ================
# directory_moved
# ================
def directory_moved(content: Path, relative: str, mtime: str) -> str:
	"""What a recorded directory did: "" when it keeps its time, else DIRECTORY_CHANGED or DIRECTORY_GONE."""
	try:
		return "" if mtime_text(content / relative) == mtime else DIRECTORY_CHANGED
	except OSError:
		return DIRECTORY_GONE


# ================
# top_names
# ================
def top_names(variant_root: Path) -> list[str]:
	try:
		return sorted(name for name in os.listdir(Path(variant_root) / CONTENT_ROOT) if name not in ASSET_BUILD_FOLDERS)
	except FileNotFoundError:
		return []


# ================
# trusted_digest
#
# The SHA-256 the ledger holds for a file whose size and mtime still
# match its entry, or None when the file must be read. One rule for
# every reader of the ledger: settle, and the step journal's tree
# checks and effects (variant_steps.py), which would otherwise hash
# every file a step lays, link or not (the base step: 70,000 files,
# about 15 minutes, r205).
# ================
def trusted_digest(ledger: dict[str, list], relative: str, size: int, mtime_ns: int) -> str | None:
	known = ledger.get(relative)
	if known and known[ENTRY_SIZE] == size and known[ENTRY_MTIME] == mtime_ns:
		return known[ENTRY_SHA]
	return None


# ================
# content_files
#
# (relative posix path, absolute path, stat) for every file under the
# content root, sorted by path, relative to the variant root. The stat
# comes with the directory listing (tree_scan.py).
# ================
def content_files(variant_root: Path) -> list[tuple[str, Path, os.stat_result]]:
	content = Path(variant_root) / CONTENT_ROOT
	return [
		(f"{CONTENT_ROOT}/{relative}", absolute, stat)
		for relative, absolute, stat in tree_scan.scan_files(content, ASSET_BUILD_FOLDERS)
	]


# ================
# group_files
#
# content_files for one folder (or a file standing at the folder depth).
# ================
def group_files(variant_root: Path, group: str) -> list[tuple[str, Path, os.stat_result]]:
	absolute = Path(variant_root) / CONTENT_ROOT / group
	try:
		stat = os.stat(absolute)
	except OSError:
		return []
	if not os.path.isdir(absolute):
		return [(f"{CONTENT_ROOT}/{group}", absolute, stat)]
	return [(f"{CONTENT_ROOT}/{group}/{relative}", path, stat) for relative, path, stat in tree_scan.scan_files(absolute)]


# ================
# quick_difference
#
# None when every recorded directory keeps its time and the content root
# its top-level names: no file was added, removed or renamed since the
# last settle. Otherwise what moved. Reads the index and stats each
# directory (2,717 on the variant tree), never a file.
# ================
def quick_difference(variant_root: Path) -> str | None:
	index = load_index(variant_root)
	if index is None:
		return "no content ledger index"
	if pending_path(variant_root).exists():
		return "the content ledger's last commit did not finish"
	if top_names(variant_root) != index.get("top"):
		return "the content root's folders changed"
	content = Path(variant_root) / CONTENT_ROOT
	moves = ((relative, directory_moved(content, relative, mtime)) for relative, mtime in index["directories"].items())
	return next((f"{CONTENT_ROOT}/{relative} {moved}" for relative, moved in moves if moved), None)


# ================
# ledger_difference
#
# The full verification: every file in the tree against the ledger by
# its SHA-256, read and hashed (VERIFY_THREADS at once), not by size and
# time. A file the ledger lacks, one it names that is gone, one whose
# bytes differ is named; None when all match.
# ================
def ledger_difference(variant_root: Path) -> str | None:
	ledger = load_ledger(ledger_path(variant_root))
	if not ledger:
		return "no content ledger"
	files = content_files(variant_root)
	listed = listing_difference(files, ledger)
	if listed:
		return listed
	wanted = [(relative, absolute, ledger[relative][ENTRY_SHA]) for relative, absolute, _ in files]
	with ThreadPoolExecutor(max_workers=VERIFY_THREADS) as pool:
		digests = pool.map(lambda item: file_digest(item[1]), wanted)
		differing = next((relative for (relative, _, sha), actual in zip(wanted, digests) if actual != sha), None)
	return f"{differing} changed" if differing else None


# ================
# listing_difference
#
# What the listing shows without reading a file: the first file the
# ledger lacks or holds at another size, else the first file it names
# that is gone. None when the names and sizes agree.
# ================
def listing_difference(files: list, ledger: dict[str, list]) -> str | None:
	findings = (entry_difference(relative, stat, ledger.get(relative)) for relative, _, stat in files)
	found = next((finding for finding in findings if finding), None)
	if found:
		return found
	seen = {relative for relative, _, _ in files}
	gone = next((relative for relative in ledger if relative not in seen), None)
	return f"{gone} is gone" if gone else None


# ================
# entry_difference
# ================
def entry_difference(relative: str, stat: os.stat_result, known: list | None) -> str | None:
	if not known:
		return f"{relative} is new"
	return f"{relative} changed" if known[ENTRY_SIZE] != stat.st_size else None


# ================
# tree_difference
#
# What the variant stamp asks: the quick check; when it found something,
# the full verification of a moved tree (moved_difference), which names
# the file or finds the tree whole; and the full verification whenever
# it is asked for (VERIFY_ENV).
# ================
def tree_difference(variant_root: Path, environ=None) -> str | None:
	environ = os.environ if environ is None else environ
	quick = quick_difference(variant_root)
	if quick is not None:
		return moved_difference(variant_root, quick)
	return ledger_difference(variant_root) if environ.get(VERIFY_ENV) == VERIFY_ON else None


# ================
# moved_difference
#
# The check for a tree whose directory times moved though nothing in it
# may have: a staging copied or restored to another folder has new
# folders around the same files. Size and time are not what a file
# holds, so nothing is taken on them here: with the recorded folders and
# names in place, every file is read and its SHA-256 held against the
# ledger its producer committed (ledger_difference). A tree that passes
# is the one the build left, byte for byte, and its folders' new times
# are recorded so the next check is the quick one again. `quick` is what
# quick_difference found, returned when the tree cannot be vouched for.
#
# A tree settled before the sharded ledger has no index at all, only the
# one-document ledger (load_ledger reads it). It is verified the same
# way and recorded in the form this code keeps.
#
# Before, the same verification ran and its answer was thrown away: a
# tree that read back whole still answered with the quick check's
# finding, and the moved r-3e603747c staging was rebuilt with every byte
# in place (#4337).
# ================
def moved_difference(variant_root: Path, quick: str) -> str | None:
	index = load_index(variant_root)
	stats, top = directory_stats(variant_root)
	if index is not None and layout_moved(variant_root, index, stats, top):
		return quick
	difference = ledger_difference(variant_root)
	if difference:
		return difference
	if index is None:
		write_ledger(ledger_path(variant_root), load_ledger(ledger_path(variant_root)))
	else:
		state_document.write_document(ledger_path(variant_root), INDEX_FORMAT, "index", {**index, "directories": stats}, LEDGER_VERSION)
	return None


# ================
# layout_moved
# ================
def layout_moved(variant_root: Path, index: dict, stats: dict, top: list) -> bool:
	"""Whether the tree's folders are no longer the recorded ones, or a commit never finished."""
	if pending_path(variant_root).exists():
		return True
	return top != index.get("top") or set(stats) != set(index["directories"])


# ================
# settle_files
#
# The settle rule over some files against the recorded entries: a file
# whose size and mtime match is trusted unread; any other is hashed, and
# one whose bytes equal the record gets its old time back. Returns the
# entries and adds to counts.
# ================
def settle_files(files, recorded: dict, jobs: int, counts: dict) -> dict[str, list]:
	entries: dict[str, list] = {
		relative: recorded[relative] for relative, _, stat in files
		if trusted_digest(recorded, relative, stat.st_size, stat.st_mtime_ns)
	}
	pending = [item for item in files if item[0] not in entries]
	counts["files"] += len(files)
	counts["unread"] += len(files) - len(pending)
	counts["hashed"] += len(pending)
	if not pending:
		return entries
	with ThreadPoolExecutor(max_workers=max(1, jobs)) as pool:
		digests = list(pool.map(lambda item: file_digest(item[1]), pending))
	settled = [settle_file(item, sha, recorded.get(item[0])) for item, sha in zip(pending, digests)]
	restored = sum(1 for _, was_restored in settled if was_restored)
	counts["restored"] += restored
	counts["changed"] += len(settled) - restored
	entries.update({item[0]: entry for item, (entry, _) in zip(pending, settled)})
	return entries


# ================
# settle_file
#
# One hashed file's entry, and whether its time was restored: a file the
# variant alone names, with the bytes the last build left, gets its old
# time back, so (size, mtime) caches downstream still hit.
# ================
def settle_file(item: tuple, sha: str, known: list | None) -> tuple[list, bool]:
	_, absolute, stat = item
	unchanged = known and known[ENTRY_SIZE] == stat.st_size and known[ENTRY_SHA] == sha
	if not unchanged or stat.st_nlink != SINGLE_LINK:
		return [stat.st_size, stat.st_mtime_ns, sha], False
	os.utime(absolute, ns=(stat.st_atime_ns, known[ENTRY_MTIME]))
	return known, True


# ================
# settle
#
# Restores the recorded mtime of every file whose bytes the last build
# left unchanged, and records the tree as it now stands. changed names
# the paths (relative to the variant root) the build wrote or removed:
# with a valid index only their folders, and any folder a recorded
# directory's time points at, are scanned and recommitted. Without it
# (or without an index) the whole tree is. Returns the counts: files in
# the tree (files seen, for a full settle), trusted unread, hashed,
# restored and changed, and the folders settled.
# ================
def settle(variant_root: Path, jobs: int = DEFAULT_JOBS, changed=None) -> dict[str, int]:
	counts = {"files": 0, "unread": 0, "hashed": 0, "restored": 0, "changed": 0, "folders": 0}
	index = load_index(variant_root) if changed is not None else None
	if index is None:
		recorded = load_ledger(ledger_path(variant_root))
		grouped = grouped_entries(settle_files(content_files(variant_root), recorded, jobs, counts))
		counts["folders"] = len(grouped)
		commit(variant_root, load_index(variant_root), grouped, None, directory_stats(variant_root))
		return counts
	affected = moved_groups(variant_root, index, changed) | (pending_groups(variant_root, index) or set())
	grouped = {}
	for group in sorted(affected):
		previous = load_shard(variant_root, group, index) or {}
		grouped[group] = settle_files(group_files(variant_root, group), previous, jobs, counts)
	counts["folders"] = len(affected)
	committed = commit(variant_root, index, grouped, affected, refreshed_directories(variant_root, index, affected))
	counts["files"] = sum(record[GROUP_FILES] for record in committed["groups"].values())
	return counts


# ================
# moved_groups
#
# The folders an incremental settle redoes: those holding a changed path,
# every recorded folder below a changed path shallower than the folder
# depth (and every folder now on disk there), and those a moved directory
# or a changed top-level name points at.
# ================
def moved_groups(variant_root: Path, index: dict, changed) -> set[str]:
	content = Path(variant_root) / CONTENT_ROOT
	written = [content_parts(relative) for relative in changed]
	touched = [parts for parts in written if parts and parts[0] not in ASSET_BUILD_FOLDERS]
	touched += [
		relative.split("/") for relative, mtime in index["directories"].items()
		if directory_moved(content, relative, mtime)
	]
	affected = {"/".join(parts[:GROUP_DEPTH]) for parts in touched if len(parts) >= GROUP_DEPTH}
	prefixes = {"/".join(parts) for parts in touched if len(parts) < GROUP_DEPTH}
	prefixes |= set(index.get("top") or ()) ^ set(top_names(variant_root))
	for prefix in prefixes:
		affected |= {group for group in index["groups"] if group == prefix or group.startswith(prefix + "/")}
		affected |= groups_on_disk(content, prefix)
	return affected


# ================
# content_parts
# ================
def content_parts(relative) -> list[str]:
	"""A changed path's segments below the content root; none for a path outside it."""
	relative = str(relative).replace(os.sep, "/")
	if not relative.startswith(CONTENT_ROOT + "/"):
		return []
	return relative[len(CONTENT_ROOT) + 1:].split("/")


# ================
# groups_on_disk
#
# The folders (GROUP_DEPTH deep, or a file above that depth) that exist
# at or below a shallower prefix.
# ================
def groups_on_disk(content: Path, prefix: str) -> set[str]:
	found = {prefix}
	for _ in range(GROUP_DEPTH - len(prefix.split("/"))):
		found = {deeper for folder in found for deeper in one_level_down(content, folder)}
	return {group for group in found if os.path.exists(content / group)}


# ================
# one_level_down
# ================
def one_level_down(content: Path, folder: str) -> list[str]:
	"""A folder's entries by path; a file standing above the folder depth is its own."""
	if not os.path.isdir(content / folder):
		return [folder]
	return [f"{folder}/{name}" for name in os.listdir(content / folder)]


# ================
# refreshed_directories
#
# The index's directory stats with every directory in or above a settled
# folder stat'ed again, and the top-level names read again.
# ================
def refreshed_directories(variant_root: Path, index: dict, affected: set[str]) -> tuple[dict, list]:
	stats = dict(index["directories"])
	for group in affected:
		refresh_group(variant_root, stats, group)
	return stats, top_names(variant_root)


# ================
# refresh_group
#
# One settled folder in stats: its recorded directories leave, each
# directory above it and the folder itself is stat'ed again (or leaves
# when it is gone), and what the folder now holds is read.
# ================
def refresh_group(variant_root: Path, stats: dict, group: str) -> None:
	content = Path(variant_root) / CONTENT_ROOT
	for relative in [name for name in stats if name == group or name.startswith(group + "/")]:
		del stats[relative]
	parts = group.split("/")
	above = ["/".join(parts[:depth]) for depth in range(1, len(parts) + 1)]
	standing = {folder: mtime_text(content / folder) for folder in above if os.path.isdir(content / folder)}
	for folder in [folder for folder in above if folder not in standing]:
		stats.pop(folder, None)
	stats.update(standing)
	inner, _ = directory_stats(variant_root, group)
	stats.update(inner)
