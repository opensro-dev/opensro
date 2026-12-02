"""
===========================================================================

variant_reuse.py - files a variant rebuild removes, kept to be laid back

The one owner of the variant's reuse folder (#4337 items 29/31). The base
step lays the native tree (48k files, 2.6 GB) into the variant: hard links
when both are on one volume, copies when they are not. Whenever base reran
(its code changes every few days), rollback first unlinked all 48k files,
then base laid every one of them back, one at a time: 764 s to 2234 s
across volumes, for bytes that had not changed.

Now a file the rebuild removes is moved here instead (a rename on the same
volume: no bytes move), and link_tree renames it back when the source file
still has the size and mtime the copy was taken with (copy2 keeps the
source's mtime; a hard link shares its inode). Anything left here when the
build ends is deleted. The folder is under the variant's .state, outside the
content tree, so no step's effect or settle ledger ever sees it.

===========================================================================
"""

import os
import shutil
from pathlib import Path

from core.sro_paths import tree_state_root

REUSE_FOLDER = "variant-reuse"
# Below this many removed files rollback moves them one by one: walking the
# content tree to find whole folders costs more than their renames.
STASH_FOLDER_MIN_FILES = 1000


# ================
# reuse_root
# ================
def reuse_root(variant_root: Path) -> Path:
	return tree_state_root(variant_root) / REUSE_FOLDER


# ================
# move_aside
#
# One rename of variant_root/relative into the reuse folder, at the same
# relative path. The caller has checked the source is what it means to
# keep; whatever the reuse folder held there before is the caller's too.
# ================
def move_aside(variant_root: Path, relative: str) -> None:
	target = reuse_root(variant_root) / relative
	target.parent.mkdir(parents=True, exist_ok=True)
	os.replace(Path(variant_root) / relative, target)


# ================
# stash
#
# Moves variant_root/relative into the reuse folder instead of deleting it.
# A file that is not there is nothing to keep.
# ================
def stash(variant_root: Path, relative: str) -> None:
	if (Path(variant_root) / relative).is_file():
		move_aside(variant_root, relative)


# ================
# stash_tree
#
# A whole content folder moved aside in one rename (a fresh build's clear).
# A folder kept there by an earlier build gives way: a rename cannot land
# on a folder that holds files.
# ================
def stash_tree(variant_root: Path, relative: str) -> None:
	if not (Path(variant_root) / relative).is_dir():
		return
	kept = reuse_root(variant_root) / relative
	if kept.exists():
		shutil.rmtree(kept)
	move_aside(variant_root, relative)


# ================
# take
#
# Lays the kept copy of a file at link when it was taken from source as
# source is now (same size and mtime); returns whether it did.
# ================
def take(kept: Path, source_stat: os.stat_result, link: Path) -> bool:
	try:
		stat = kept.stat()
	except OSError:
		return False
	if stat.st_size != source_stat.st_size or stat.st_mtime_ns != source_stat.st_mtime_ns:
		return False
	os.replace(kept, link)
	return True


# ================
# clear
#
# Drops whatever the last build kept and did not take back.
# ================
def clear(variant_root: Path) -> None:
	root = reuse_root(variant_root)
	if root.exists():
		shutil.rmtree(root)


# ================
# stash_folders
#
# The content folders rollback can move aside whole: every file under
# one is a file the undone steps added (removed, which loses the paths
# they cover). Rerunning base undoes ~72k files; one rename per folder
# replaces 72k (the r205 rerun spent 41 s stashing file by file). A
# folder that holds anything else - an asset build's output, a file no
# step recorded - is not taken, so its files move one by one as before.
# Small sets (STASH_FOLDER_MIN_FILES) skip the walk.
# ================
def stash_folders(variant_root: Path, removed: set[str], content_root: str) -> list[str]:
	if len(removed) < STASH_FOLDER_MIN_FILES:
		return []
	content = Path(variant_root) / content_root
	if not content.is_dir():
		return []
	covered = covered_folders(variant_root, content, removed)
	root = Path(content_root).as_posix()
	folders = [relative for relative in sorted(covered) if is_outermost_covered(relative, root, covered)]
	prefixes = tuple(f"{folder}/" for folder in folders)
	removed.difference_update([relative for relative in removed if relative.startswith(prefixes)])
	return folders


# ================
# covered_folders
#
# For every folder under content, by its path from the variant root:
# whether rollback removes every file under it. The walk is bottom-up, so
# a folder's subfolders are judged before it is.
# ================
def covered_folders(variant_root: Path, content: Path, removed: set[str]) -> dict[str, bool]:
	covered: dict[str, bool] = {}
	for folder, dirs, names in os.walk(content, topdown=False):
		relative = Path(folder).relative_to(variant_root).as_posix()
		whole = all(covered.get(f"{relative}/{name}", False) for name in dirs)
		covered[relative] = whole and all(f"{relative}/{name}" in removed for name in names)
	return covered


# ================
# is_outermost_covered
#
# Whether a wholly removed folder is the one to rename: not the content
# root itself (it stays), and not inside a wholly removed folder that is
# renamed with it.
# ================
def is_outermost_covered(relative: str, root: str, covered: dict[str, bool]) -> bool:
	if not covered[relative] or relative == root:
		return False
	parent = relative.rsplit("/", 1)[0]
	return parent == root or not covered.get(parent, False)
