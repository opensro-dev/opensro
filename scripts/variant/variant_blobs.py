"""
===========================================================================

variant_blobs.py - the variant runner's content store: one blob per sha

The bytes every journaled step effect names live here, under the tree's
.state/variant-blobs, each named by its sha256, so a rollback or a replay
lays a file back without its importer. A file only the tree holds is
copied in; a file already sharing its inode (base links the native tree)
is linked, and either is staged under a writer's own name and renamed into
place, so a blob is whole or absent. Each file's sha is remembered by its
identity (volume, file id, size, mtime), so a linked native file is hashed
once for every build on its volume. variant_steps.py owns when blobs are
written and read; this module owns how.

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
SHA_HEX_LENGTH = 64
# A staged name a killed writer left (staging_name) is garbage after a day.
STAGED_IDLE_SECONDS = 24 * 60 * 60


# ================
# blob_path
# ================
def blob_path(variant_root: Path, sha: str) -> Path:
	return tree_state_root(variant_root) / BLOB_ROOT / sha[:2] / sha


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
#
# The blob for a file's bytes: a copy of a file only the tree holds,
# a link to one that already shares its inode (link_blob). Either is
# staged under a name no other writer uses and renamed into place, so
# a blob is whole or absent: effect_between stores from several threads,
# and two files with one sha may race for the same blob.
# ================
def store_blob_file(variant_root: Path, source: Path) -> str:
	stat = source.stat()
	sha = identity_digest(variant_root, source, stat)
	target = blob_path(variant_root, sha)
	if not target.exists():
		target.parent.mkdir(parents=True, exist_ok=True)
		if not (stat.st_nlink > 1 and link_blob(source, target)):
			copy_blob(source, target)
	return sha


def staging_name(target: Path, purpose: str) -> Path:
	return target.with_name(f"{target.name}.{purpose}-{os.getpid()}-{threading.get_ident()}")


def copy_blob(source: Path, target: Path):
	staged = staging_name(target, "copying")
	try:
		shutil.copy2(source, staged)
		place_blob(staged, target)
	finally:
		staged.unlink(missing_ok=True)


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
	except OSError:
		if not target.is_file():
			raise


# ================
# link_blob
#
# A tree file that already shares its inode is a hard link into an
# immutable source tree (base links the native folders, variant_files.
# link_tree): the blob joins the same inode instead of copying it. The
# copy rule above is about a file only the tree holds, which a rewrite
# in place would change under its blob; a native file is never written
# (the importers unlink a linked file before writing, replace_file), so
# linking its blob adds no hazard the linked tree does not already carry.
# r205's base step copied ~70k such files (3.3 GB) into the store: most
# of its 986 s. False when the volume refuses the link (then copied).
# ================
def link_blob(source: Path, target: Path) -> bool:
	staged = staging_name(target, "linking")
	try:
		staged.unlink(missing_ok=True)
		os.link(source, staged)
		place_blob(staged, target)
		return True
	except OSError:
		staged.unlink(missing_ok=True)
		return False


#============================================================================
# The identity digest cache: each file's sha256 by what it is on disk
#============================================================================

DIGEST_CACHE_NAME = "variant-identity-digests.json"
DIGEST_CACHE_FORMAT = "opensro-variant-identity-digests"
_digests: dict = {"root": None, "map": {}, "dirty": False}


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


def digest_cache_path(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / DIGEST_CACHE_NAME


def load_digests(variant_root: Path):
	# Keyed by the root as given: resolve() costs a few ms a call on
	# Windows, and this runs once per file the effects touch.
	root = os.fspath(variant_root)
	if _digests["root"] == root:
		return
	body = state_document.read_document(digest_cache_path(variant_root), DIGEST_CACHE_FORMAT, "digests")
	_digests.update({"root": root, "map": body if isinstance(body, dict) else {}, "dirty": False})


def save_digests(variant_root: Path):
	if _digests["root"] == os.fspath(variant_root) and _digests["dirty"]:
		state_document.write_document(digest_cache_path(variant_root), DIGEST_CACHE_FORMAT, "digests", _digests["map"])
		_digests["dirty"] = False


# ================
# lay_blob
#
# Put a blob's bytes at target, as a copy (never a link, for the same
# reason store_blob_file copies). A target that already holds exactly
# these bytes is left alone.
# ================
def lay_blob(variant_root: Path, sha: str, target: Path) -> None:
	if target.is_file() and identity_digest(variant_root, target) == sha:
		return
	target.parent.mkdir(parents=True, exist_ok=True)
	if target.exists():
		target.unlink()
	blob = blob_path(variant_root, sha)
	# A linked blob is a native file (link_blob): laid as a link again.
	if not (blob.stat().st_nlink > 1 and link_blob(blob, target)):
		shutil.copy2(blob, target)


# ================
# named_blobs
#
# Every blob a journal document names: each step effect's [path, sha]
# (sha None for a deletion) and each {"@bytes": sha} a result holds
# (variant_codec.py).
# ================
def named_blobs(document) -> set[str]:
	named: set[str] = set()
	pending = [document]
	while pending:
		value = pending.pop()
		if isinstance(value, dict):
			sha = value.get("@bytes")
			if isinstance(sha, str) and len(value) == 1:
				named.add(sha)
				continue
			effect = value.get("effect")
			if isinstance(effect, (list, tuple)):
				named.update(pair[1] for pair in effect if isinstance(pair, (list, tuple)) and len(pair) == 2 and isinstance(pair[1], str))
			pending.extend(value.values())
		elif isinstance(value, (list, tuple)):
			pending.extend(value)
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
	removed = freed = 0
	for fan in root.iterdir() if root.is_dir() else ():
		if not fan.is_dir():
			continue
		for blob in fan.iterdir():
			name = blob.name
			if name in named:
				continue
			try:
				stat = blob.stat()
			except OSError:
				continue
			is_blob = len(name) == SHA_HEX_LENGTH and "." not in name
			if not is_blob and now - stat.st_mtime < STAGED_IDLE_SECONDS:
				continue
			blob.unlink(missing_ok=True)
			removed += 1
			freed += stat.st_size if stat.st_nlink == 1 else 0
	return removed, freed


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
		actual = file_digest(blob) if stat.st_nlink > 1 else identity_digest(variant_root, blob, stat)
		if actual == sha:
			return True
	except OSError:
		return False
	print(f"variant: blob {sha[:12]} does not hold its bytes; removed", flush=True)
	blob.unlink(missing_ok=True)
	return False
