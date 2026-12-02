"""
===========================================================================

extraction_lock.py - a producer of an extracted tree excludes its readers

The outdoor world builder (outdoorRegionLedger.mjs withOutdoorPublicationLock)
binds every prepared input identity to the extracted tree as it stood when
the action began, and holds that tree for the action's whole length. A
producer that rewrites the tree meanwhile (the client extraction, the
Alexandria variant build and the importers it runs) would hand the builder
bytes from two generations under one identity. So every producer takes the
same lock for the tree it writes, for as long as it writes.

The lock is the one the builder takes, not a second protocol: a small SQLite
database beside the tree, named from the tree's canonical path, held by a
BEGIN IMMEDIATE transaction. The operating system releases it when the
holder dies, so there is no stale record to break. A second writer fails at
once instead of queueing behind a build that may run for minutes.

lock_path must name exactly the file outdoorRootLockPath names for the same
tree; test_extraction_lock.py checks both languages against each other.

===========================================================================
"""
from __future__ import annotations

import hashlib
import os
import sqlite3
import sys
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

LOCK_PREFIX = ".outdoor-lock-"
LOCK_DIGEST_CHARS = 24


class ExtractionBusy(RuntimeError):
	pass


# ================
# lock_path
#
# The canonical path is folded to lower case on Windows, where two spellings
# of one folder are the same folder, as the builder folds it.
# ================
def lock_path(root: Path) -> Path:
	root = Path(root)
	root.mkdir(parents=True, exist_ok=True)
	canonical = os.path.realpath(root)
	named = canonical.lower() if sys.platform == "win32" else canonical
	digest = hashlib.sha256(named.encode("utf-8")).hexdigest()[:LOCK_DIGEST_CHARS]
	return Path(os.path.dirname(canonical)) / f"{LOCK_PREFIX}{digest}.sqlite"


# ================
# hold_extraction
#
# Holds the tree against the outdoor builder and every other producer for
# the body's length. Raises ExtractionBusy when another holder has it.
# ================
@contextmanager
def hold_extraction(root: Path, label: str) -> Iterator[Path]:
	path = lock_path(root)
	db = sqlite3.connect(path, isolation_level=None, timeout=0)
	try:
		try:
			db.execute("BEGIN IMMEDIATE")
		except sqlite3.OperationalError as error:
			raise ExtractionBusy(
				f"{label}: {root} is being written or read by another build (lock {path.name}); "
				"wait for it to finish, one build owns an extracted tree at a time"
			) from error
		yield path
	finally:
		db.close()
