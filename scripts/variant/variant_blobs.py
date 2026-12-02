"""
===========================================================================

variant_blobs.py - the variant runner's content store: one blob per sha

The bytes every journaled step effect names live here, under the tree's
.state/variant-blobs, each named by its sha256, so a rollback or a replay
lays a file back without its importer.

One rule: a byte is on disk once. The store's name for a file's bytes is
a hard link to the file itself, whoever made it (the native tree base
links, an importer's own output), and a file is laid back as a link to
its blob. Nothing is copied unless the volume refuses the link. A step
that writes again the bytes the store already holds gets its file
relinked onto them, so the same bytes are the same file with the same
time, and no cache downstream sees a change (share_stored_bytes).

What keeps a link safe is not a copy but the write log: a write into the
bytes of a content file that shares them is refused before it runs
(variant_snapshot.WriteLog.in_place), and every writer of this tree
replaces a file by rename (prepare_client_resources.write_atomically;
check_variant_writes.mjs holds the importers to it). An outsider who
edits a tree file in place, between builds, edits its blob with it: the
tree check finds the file changed, blob_intact finds the blob no longer
holds its name's bytes, and the step that made the file runs again.

Until 2026-12-02 a file only the tree held was copied in ("blobs are
plain copies, never hard links"), a rule older than that refusal. One
staging held 2.12 GB of second copies in 36,364 blobs, and recording a
step's effect cost about as much as the step (441 s against 494 s over
18 steps, #5087).

Each file's sha is remembered by its identity (volume, file id, size,
mtime), so it is hashed at most once on its volume; a file its writer
named (write_atomically) is never read back at all. variant_steps.py
owns when blobs are written and read; this module owns how.

===========================================================================
"""
from __future__ import annotations

import hashlib
import os
import shutil
import threading
import time
from pathlib import Path

from core import state_document
from core.prepare_client_resources import file_digest, write_atomically
from core.sro_paths import tree_state_root

BLOB_ROOT = "variant-blobs"
# A blob sits under the first characters of its sha, 256 folders in all.
FAN_OUT_CHARS = 2
SHA_HEX_LENGTH = 64
# The single key of the dict a journal holds in place of bytes: their
# blob's sha256 (variant_codec.py writes it, named_blobs reads it back).
BYTES_MARKER = "@bytes"
# A journal entry's effect: its [path, sha] rows.
EFFECT_KEY = "effect"
EFFECT_ROW_LENGTH = 2
# A staged name a killed writer left (staging_name) is garbage after a day.
STAGED_IDLE_SECONDS = 24 * 60 * 60
# What a staged name says its writer was doing.
COPYING = "copying"
RELINKING = "relinking"
LAYING = "laying"
# What joining a file to the store came to (link_blob).
LINKED = "linked"
PRESENT = "present"
REFUSED = "refused"
# A file no other name shares.
SINGLE_LINK = 1

# The identity digest cache: each file's sha256 by what it is on disk.
DIGEST_CACHE_NAME = "variant-identity-digests.json"
DIGEST_CACHE_FORMAT = "opensro-variant-identity-digests"
DIGEST_CACHE_FIELD = "digests"
_digests: dict = {"root": None, "map": {}, "dirty": False}


# ================
# blob_path
# ================
def blob_path(variant_root: Path, sha: str) -> Path:
	return tree_state_root(variant_root) / BLOB_ROOT / sha[:FAN_OUT_CHARS] / sha


# ================
# store_blob_bytes
#
# The blob for these bytes, written if the store lacks it.
# ================
def store_blob_bytes(variant_root: Path, content: bytes) -> str:
	sha = hashlib.sha256(content).hexdigest()
	target = blob_path(variant_root, sha)
	if not target.exists():
		write_atomically(target, content)
	return sha


# ================
# store_blob_file
# ================
def store_blob_file(variant_root: Path, source: Path, sha: str | None = None) -> str:
	"""The sha of a tree file, joined to the store (store_tree_file)."""
	return store_tree_file(variant_root, source, sha)[0]


# ================
# store_tree_file
#
# One tree file joined to the store: its blob is a hard link to the file
# itself. sha is the writer's word on the bytes when it gave one; with it
# the file is not opened at all, without it the file is hashed once for
# its identity (identity_digest). Returns (sha, whether the file was
# relinked onto bytes the store already held): the caller's snapshot of
# a relinked file is stale.
#
# effect_between stores from several threads, and two files with one sha
# may race for the same blob: a link lands or finds the blob there, so
# either way a blob is whole or absent.
# ================
def store_tree_file(variant_root: Path, source: Path, sha: str | None = None) -> tuple[str, bool]:
	stat = source.stat()
	if sha is None:
		sha = identity_digest(variant_root, source, stat)
	else:
		remember_digest(variant_root, stat, sha)
	target = blob_path(variant_root, sha)
	joined = link_blob(source, target)
	if joined == PRESENT:
		return sha, share_stored_bytes(source, stat, target)
	if joined == REFUSED and not target.exists():
		copy_blob(source, target)
	return sha, False


# ================
# share_stored_bytes
#
# A file whose bytes the store already holds under another file id is
# replaced by a link to them, by rename. The step wrote again what an
# earlier build left: with the link the file is that build's file, time
# and all, so every cache keyed on size and time downstream still hits
# (what variant_settle re-timed by reading and hashing), and the bytes
# are on disk once. False when the file is the blob already, or the
# volume gives the blob no further link (NTFS allows 1,023 a file): the
# file then stays a copy.
# ================
def share_stored_bytes(source: Path, stat: os.stat_result, blob: Path) -> bool:
	if is_file(blob, stat):
		return False
	staged = staging_name(source, RELINKING)
	try:
		os.link(blob, staged)
		os.replace(staged, source)
	except OSError:
		staged.unlink(missing_ok=True)
		return False
	return True


# ================
# lay_stored
#
# The writer's question before it writes (prepare_client_resources.
# use_content_store): target laid as a link to the blob of these bytes
# when the store holds them, by rename, so nothing is written. Returns
# (whether it was laid, the bytes' sha256). A step that runs again and
# extracts the files it extracted before pays one link a file, not the
# bytes.
# ================
def lay_stored(variant_root: Path, target: Path, data) -> tuple[bool, str]:
	sha = hashlib.sha256(data).hexdigest()
	staged = staging_name(target, LAYING)
	try:
		os.link(blob_path(variant_root, sha), staged)
	except OSError:
		return False, sha
	try:
		os.replace(staged, target)
	except OSError:
		staged.unlink(missing_ok=True)
		return False, sha
	return True, sha


# ================
# is_file
# ================
def is_file(path: Path, stat: os.stat_result) -> bool:
	"""Whether path names the very file stat describes; False for a path that cannot be read."""
	try:
		held = path.stat()
	except OSError:
		return False
	return (held.st_dev, held.st_ino) == (stat.st_dev, stat.st_ino)


# ================
# staging_name
#
# A name beside target no other writer uses: its purpose, the process
# and the thread.
# ================
def staging_name(target: Path, purpose: str) -> Path:
	return target.with_name(f"{target.name}.{purpose}-{os.getpid()}-{threading.get_ident()}")


# ================
# copy_blob
#
# A file's bytes copied to a staged name and renamed into place.
# ================
def copy_blob(source: Path, target: Path):
	staged = staging_name(target, COPYING)
	try:
		copy_into_folder(source, staged)
		place_blob(staged, target)
	finally:
		staged.unlink(missing_ok=True)


# ================
# copy_into_folder
#
# A copy whose folder is made only when the copy finds it missing: one
# folder in 256 is new, the rest would pay a mkdir to learn it is there.
# ================
def copy_into_folder(source: Path, target: Path):
	try:
		shutil.copy2(source, target)
	except FileNotFoundError:
		target.parent.mkdir(parents=True, exist_ok=True)
		shutil.copy2(source, target)


# ================
# place_blob
#
# Renames a staged blob into place. A blob is named by its sha, so one
# another thread placed first holds the same bytes: Windows refuses the
# second rename ("Access is denied") while the first is still settling,
# which the r205-tree cold run hit in later-mall. Only a refusal with no
# blob in place is an error.
# ================
def place_blob(staged: Path, target: Path):
	try:
		os.replace(staged, target)
	except OSError as refusal:
		raise_unless_placed(target, refusal)


# ================
# raise_unless_placed
# ================
def raise_unless_placed(target: Path, refusal: OSError):
	if not target.is_file():
		raise refusal


# ================
# link_blob
#
# A file joined to the store by one hard link at its blob's own name: a
# link is whole the moment it exists, and a name already there holds the
# same bytes. The folder is made only when the link finds it missing.
# Returns LINKED, PRESENT when the blob was there, or REFUSED when the
# volume gives no link (the caller copies).
# ================
def link_blob(source: Path, target: Path) -> str:
	try:
		return link_or_present(source, target)
	except FileNotFoundError:
		target.parent.mkdir(parents=True, exist_ok=True)
	except OSError:
		return REFUSED
	try:
		return link_or_present(source, target)
	except OSError:
		return REFUSED


# ================
# link_or_present
# ================
def link_or_present(source: Path, target: Path) -> str:
	try:
		os.link(source, target)
	except FileExistsError:
		return PRESENT
	return LINKED


#============================================================================
# The identity digest cache: each file's sha256 by what it is on disk
#============================================================================


# ================
# identity_digest
#
# A file's sha256, remembered by its identity: volume, file id, size and
# modification time. A hard link shares all four with the native file it
# names, so each native file is hashed once for every build and every
# staging on its volume; a file written again gets a new time (and on a
# rename, a new id) and is hashed again. The settle ledger trusts size
# and time the same way (variant_settle.py). The cache lives beside the
# tree and is written with each journal (save_digests).
# ================
def identity_digest(variant_root: Path, path: Path, stat: os.stat_result | None = None) -> str:
	stat = stat or path.stat()
	if not stat.st_ino:
		return file_digest(path)
	load_digests(variant_root)
	key = f"{stat.st_dev}:{stat.st_ino}:{stat.st_size}:{stat.st_mtime_ns}"
	sha = _digests["map"].get(key)
	if sha is None:
		sha = file_digest(path)
		_digests["map"][key] = sha
		_digests["dirty"] = True
	return sha


# ================
# remember_digest
# ================
def remember_digest(variant_root: Path, stat: os.stat_result, sha: str) -> None:
	"""The sha a writer named for the file with this identity, kept as if it had been hashed."""
	if not stat.st_ino:
		return
	load_digests(variant_root)
	key = f"{stat.st_dev}:{stat.st_ino}:{stat.st_size}:{stat.st_mtime_ns}"
	if _digests["map"].get(key) != sha:
		_digests["map"][key] = sha
		_digests["dirty"] = True


# ================
# digest_cache_path
# ================
def digest_cache_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / DIGEST_CACHE_NAME


# ================
# load_digests
# ================
def load_digests(variant_root: Path):
	# Keyed by the root as given: resolve() costs a few ms a call on
	# Windows, and this runs once per file the effects touch.
	root = os.fspath(variant_root)
	if _digests["root"] == root:
		return
	body = state_document.read_document(digest_cache_path(variant_root), DIGEST_CACHE_FORMAT, DIGEST_CACHE_FIELD)
	_digests.update({"root": root, "map": body if isinstance(body, dict) else {}, "dirty": False})


# ================
# save_digests
# ================
def save_digests(variant_root: Path):
	if _digests["root"] != os.fspath(variant_root) or not _digests["dirty"]:
		return
	state_document.write_document(
		digest_cache_path(variant_root), DIGEST_CACHE_FORMAT, DIGEST_CACHE_FIELD, _digests["map"]
	)
	_digests["dirty"] = False


#============================================================================
# Reading the store back
#============================================================================


# ================
# lay_blob
#
# Put a blob's bytes at target, as a link to the blob (a copy only when
# the volume refuses the link). A target that already holds exactly
# these bytes is left alone.
# ================
def lay_blob(variant_root: Path, sha: str, target: Path) -> None:
	if target.is_file() and identity_digest(variant_root, target) == sha:
		return
	target.parent.mkdir(parents=True, exist_ok=True)
	if target.exists():
		target.unlink()
	blob = blob_path(variant_root, sha)
	if not link_tree_file(blob, target):
		shutil.copy2(blob, target)


# ================
# link_tree_file
#
# A blob laid in the tree as a link, at the name lay_blob just cleared.
# A tree file's name says nothing of its bytes, so a name already there
# is no success here, unlike a blob's (link_or_present): False for any
# refusal, and the caller copies over it.
# ================
def link_tree_file(blob: Path, target: Path) -> bool:
	try:
		os.link(blob, target)
	except OSError:
		return False
	return True


# ================
# is_bytes_marker
# ================
def is_bytes_marker(value) -> bool:
	"""Whether a journal value is the dict held in place of bytes."""
	return isinstance(value, dict) and len(value) == 1 and isinstance(value.get(BYTES_MARKER), str)


# ================
# blobs_named_by
#
# The blobs one journal value names itself: the sha a bytes marker holds,
# or the shas of an entry's effect rows (a row's sha is None for a
# deletion).
# ================
def blobs_named_by(value) -> set[str]:
	if is_bytes_marker(value):
		return {value[BYTES_MARKER]}
	effect = value.get(EFFECT_KEY) if isinstance(value, dict) else None
	if not isinstance(effect, (list, tuple)):
		return set()
	rows = [row for row in effect if isinstance(row, (list, tuple)) and len(row) == EFFECT_ROW_LENGTH]
	return {row[1] for row in rows if isinstance(row[1], str)}


# ================
# journal_children
# ================
def journal_children(value) -> list:
	"""The values inside a journal value; a bytes marker holds none."""
	if isinstance(value, dict):
		return [] if is_bytes_marker(value) else list(value.values())
	return list(value) if isinstance(value, (list, tuple)) else []


# ================
# named_blobs
#
# Every blob a journal document names: each step effect's [path, sha]
# (sha None for a deletion) and each {BYTES_MARKER: sha} a result holds
# (variant_codec.py).
# ================
def named_blobs(document) -> set[str]:
	named: set[str] = set()
	pending = [document]
	while pending:
		value = pending.pop()
		named.update(blobs_named_by(value))
		pending.extend(journal_children(value))
	return named


# ================
# prune_unnamed
#
# The store's retention: after a build's journal is written, a blob it does
# not name is unreachable (a replay, a verification and a rollback all lay
# blobs the journal names), so it is removed. Until 2026-12-02 nothing left
# the store: every superseded file of every build stayed, 4.92 GB in one
# release variant (#5087). A blob linked to a tree file frees nothing when
# its store name goes, and costs nothing either. A staged name a killed
# writer left goes once a day old. Returns (removed, bytes).
# ================
def prune_unnamed(variant_root: Path, named: set[str], now: float | None = None) -> tuple[int, int]:
	root = tree_state_root(variant_root) / BLOB_ROOT
	now = time.time() if now is None else now
	fans = [fan for fan in root.iterdir() if fan.is_dir()] if root.is_dir() else []
	unnamed = [blob for fan in fans for blob in fan.iterdir() if blob.name not in named]
	freed = [prune_blob(blob, now) for blob in unnamed]
	removed = [size for size in freed if size is not None]
	return len(removed), sum(removed)


# ================
# prune_blob
#
# One unnamed store file removed, unless it is a staged name still young
# enough to be a writer's. Returns the bytes its removal freed (none for
# a blob a tree file still links), or None when it stays.
# ================
def prune_blob(blob: Path, now: float) -> int | None:
	try:
		stat = blob.stat()
	except OSError:
		return None
	is_blob = len(blob.name) == SHA_HEX_LENGTH and "." not in blob.name
	if not is_blob and now - stat.st_mtime < STAGED_IDLE_SECONDS:
		return None
	blob.unlink(missing_ok=True)
	return stat.st_size if stat.st_nlink == SINGLE_LINK else 0


# ================
# blobs_present
#
# Whether the store holds every blob an effect lays.
# ================
def blobs_present(variant_root: Path, effect: list[list]) -> bool:
	return all(sha is None or blob_intact(variant_root, sha) for _, sha in effect)


# ================
# blob_intact
#
# Whether the store holds the blob for sha with exactly those bytes. A
# blob only the store names is immutable storage: the store writes it
# once, under a staged name, and never opens it for writing, so its digest
# is trusted by file identity (identity_digest). A blob that shares its
# inode with another name (a native file, a variant file) is mutable
# storage, written through that other name for all the store knows: it is
# read and hashed every time, never taken from a cache. A blob whose
# bytes are not its name's is removed (the store's own name only; another
# link to the inode keeps its bytes), so a corrupt blob never lays a
# corrupt file back: the caller runs the step that makes it instead.
# ================
def blob_intact(variant_root: Path, sha: str) -> bool:
	blob = blob_path(variant_root, sha)
	try:
		stat = blob.stat()
		actual = file_digest(blob) if stat.st_nlink > SINGLE_LINK else identity_digest(variant_root, blob, stat)
	except OSError:
		return False
	if actual == sha:
		return True
	print(f"variant: blob {sha[:12]} does not hold its bytes; removed", flush=True)
	blob.unlink(missing_ok=True)
	return False
