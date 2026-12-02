"""
===========================================================================

digest_cache.py - a file's SHA-256 taken once, not once a build

The variant build keys its steps by the content of what they read: the
stage 1 import is fingerprinted by content, and a loose file a step opened
outside its roots keys by its bytes. Every build re-read all of it, though
almost none of it had changed: r205's explain spent 5.5 s fingerprinting
source roots before a single step was judged (owner 2026-11-29: a rebuild
costs what changed, not what the game holds).

A DigestCache is one JSON record beside the tree it serves, {absolute
path: [size, mtime_ns, sha256]}. A file whose size and mtime still match
its entry takes the recorded digest unread, the same trust the settle
ledger gives the variant's own files (variant_settle.trusted_digest);
any other file is hashed and recorded. save() writes it back only when
something new was hashed. The digests are exactly the ones a fresh hash
gives, so a key built from them is the key a cold build computes.

===========================================================================
"""
from __future__ import annotations

import os
from pathlib import Path

from core import state_document
from core.prepare_client_resources import file_digest

CACHE_FORMAT = "sro-digest-cache"
CACHE_VERSION = 1


class DigestCache:
	def __init__(self, path: Path | None):
		self.path = None if path is None else Path(path)
		loaded = None if self.path is None else state_document.read_document(
			self.path, CACHE_FORMAT, "entries", CACHE_VERSION
		)
		self.entries: dict[str, list] = loaded or {}
		self.hashed = 0
		self.trusted = 0

	# ================
	# digest
	#
	# The file's SHA-256: the recorded one when its size and mtime still
	# match, else a fresh hash, recorded.
	# ================
	def digest(self, path: Path, stat: os.stat_result | None = None) -> str:
		stat = os.stat(path) if stat is None else stat
		key = os.path.normcase(os.path.abspath(path))
		known = self.entries.get(key)
		if known and known[0] == stat.st_size and known[1] == stat.st_mtime_ns:
			self.trusted += 1
			return known[2]
		sha = file_digest(path)
		self.entries[key] = [stat.st_size, stat.st_mtime_ns, sha]
		self.hashed += 1
		return sha

	# ================
	# save
	#
	# Writes the record back when anything was hashed; a cache without a
	# path (a caller that keeps none) never writes.
	# ================
	def save(self) -> None:
		if self.path is None or not self.hashed:
			return
		self.path.parent.mkdir(parents=True, exist_ok=True)
		state_document.write_document(self.path, CACHE_FORMAT, "entries", self.entries, CACHE_VERSION)
		self.hashed = 0
