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

===========================================================================
"""
from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import state_document
import tree_scan
from import_vsro_optional_teleport import OUTPUT_FOLDER as OPTIONAL_TELEPORT_FOLDER
from prepare_client_resources import file_digest
from sro_paths import tree_state_root

LEDGER_FORMAT = "sro-variant-content"
LEDGER_VERSION = 1
# The trees settle walks: the game data the build reads. The build state,
# the generated tree and loose root files are not variant content.
CONTENT_ROOT = "extracted"
# Folders under the content root that the asset build writes, not the
# variant build: laterClientImports.mjs runs their importers after the
# variant is settled, and the server game data reads them from there.
ASSET_BUILD_FOLDERS = frozenset((OPTIONAL_TELEPORT_FOLDER,))


# ================
# ledger_path
# ================
def ledger_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / "variant-content.json"


# ================
# load_ledger
#
# {relative path: [size, mtime_ns, sha256]}; a missing, unreadable or
# foreign ledger is empty, so the worst case is one full hash.
# ================
def load_ledger(path: Path) -> dict[str, list]:
	return state_document.read_document(path, LEDGER_FORMAT, "entries", LEDGER_VERSION) or {}


# ================
# write_ledger
# ================
def write_ledger(path: Path, entries: dict[str, list]) -> None:
	state_document.write_document(path, LEDGER_FORMAT, "entries", entries, LEDGER_VERSION)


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
	if known and known[0] == size and known[1] == mtime_ns:
		return known[2]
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
# ledger_difference
#
# None when the tree is exactly what the last settle recorded: the same
# files, each with its recorded size and mtime. Otherwise the first file
# that differs and how, so a rebuild says why. variant_stamp.py asks this
# before it lets an unchanged build skip; nothing is read but the directory.
# ================
def ledger_difference(variant_root: Path) -> str | None:
	ledger = load_ledger(ledger_path(variant_root))
	if not ledger:
		return "no content ledger"
	seen = set()
	for relative, _, stat in content_files(variant_root):
		seen.add(relative)
		known = ledger.get(relative)
		if not known:
			return f"{relative} is new"
		if known[0] != stat.st_size or known[1] != stat.st_mtime_ns:
			return f"{relative} changed"
	for relative in ledger:
		if relative not in seen:
			return f"{relative} is gone"
	return None


# ================
# settle
#
# Restores the recorded mtime of every file whose bytes the last build
# left unchanged, and records the tree as it now stands. Returns the
# counts: files seen, trusted unread, hashed, restored and changed.
# ================
def settle(variant_root: Path, jobs: int = 8) -> dict[str, int]:
	path = ledger_path(variant_root)
	ledger = load_ledger(path)
	files = content_files(variant_root)
	entries: dict[str, list] = {}
	pending = []
	for relative, absolute, stat in files:
		if trusted_digest(ledger, relative, stat.st_size, stat.st_mtime_ns):
			entries[relative] = ledger[relative]
		else:
			pending.append((relative, absolute, stat))
	counts = {"files": len(files), "unread": len(files) - len(pending), "hashed": len(pending), "restored": 0, "changed": 0}
	with ThreadPoolExecutor(max_workers=max(1, jobs)) as pool:
		digests = pool.map(lambda item: file_digest(item[1]), pending)
		for (relative, absolute, stat), sha in zip(pending, digests):
			known = ledger.get(relative)
			if known and known[0] == stat.st_size and known[2] == sha and stat.st_nlink == 1:
				# Same bytes as the last build left: give the file back its
				# old time, so (size, mtime) caches downstream still hit.
				os.utime(absolute, ns=(stat.st_atime_ns, known[1]))
				entries[relative] = known
				counts["restored"] += 1
			else:
				entries[relative] = [stat.st_size, stat.st_mtime_ns, sha]
				counts["changed"] += 1
	write_ledger(path, entries)
	return counts
