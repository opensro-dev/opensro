"""
===========================================================================

sro_pk2.py - read a v1.150 Joymax PK2 archive

The PK2 directory is a chain of 2560-byte blocks of twenty 128-byte entries,
Blowfish-encrypted (ECB, with each 32-bit word byte-swapped around the
cipher). File payloads are stored plainly. This module walks the complete
directory with range, cycle and duplicate guards and reads payloads; it never
writes into an archive.

Names are CP949 bytes. Only ASCII letters are case-folded, the convention of
every JMX reader here: Python's str.lower() on the raw bytes would also fold
0xC0-0xDE lead bytes and corrupt Korean names.

Each walk is kept by content identity (kept_walk), in this process and,
for a large directory, in the shared content cache: the v1.696 Data.pk2
takes 2.95 s to decrypt and walk, and the later-content importers walked
the same four archives again in every step and build (#4337).

Requires pycryptodome (scripts/config/requirements.txt).

===========================================================================
"""
import hashlib
import json
import mmap
import os
import struct
from pathlib import Path

from Crypto.Cipher import Blowfish

SIGNATURE = b"JoyMax File Manager!\n"
# The directory key as the v1.150 client derives it.
DIRECTORY_KEY = bytes.fromhex("32cedd7cbca8")
ROOT_BLOCK = 256
BLOCK_BYTES = 2560
ENTRY_BYTES = 128
ENTRIES_PER_BLOCK = 20
NAME_BYTES = 81
# Entry fields after the name: <QIQ start, size, next-block chain. Only the
# last entry's chain links the folder's next directory block.
ENTRY_EXTENT_OFFSET = 106
ENTRY_CHAIN_OFFSET = ENTRY_EXTENT_OFFSET + 8 + 4
ENTRY_EMPTY, ENTRY_FOLDER, ENTRY_FILE = 0, 1, 2
# The directory cache: its shared-cache folder, and the smallest directory
# worth keeping (a few hundred entries walk faster than the cache loads; a
# test's archive is never kept).
DIRECTORY_CACHE = "pk2-directories"
DIRECTORY_CACHE_MIN_ENTRIES = 1024


def fold_ascii(name):
	"""Lowercase ASCII letters only, leaving every other character."""
	return "".join(chr(ord(c) + 32) if "A" <= c <= "Z" else c for c in name)


def directory_cipher():
	"""
	The PK2 directory-block cipher. This is the retail archive format, not a
	security choice: the v1.150 client obfuscates directory blocks with
	Blowfish in ECB mode under a key every client carries, and reading (or,
	in tests, writing) the user's own archive must match it byte for byte.
	"""
	return Blowfish.new(DIRECTORY_KEY, Blowfish.MODE_ECB)


def _swap_words(value):
	return b"".join(value[i:i + 4][::-1] for i in range(0, len(value), 4))


class Entry:
	"""One file: its archive path (CP949-decoded, original case) and extent."""

	__slots__ = ("path", "offset", "size")

	def __init__(self, path, offset, size):
		self.path = path
		self.offset = offset
		self.size = size


def read_directory(data, blocks=None):
	"""
	Every file entry of an archive, in directory order. data is bytes or an
	mmap of the archive. When blocks is a list, each directory block read is
	appended to it as {"offset", "sha256"} of its stored (encrypted) bytes,
	the archive evidence scripts/analysis/verify_particle_archive.py records.
	Raises ValueError on a malformed, cyclic or out-of-range directory, or
	when two entries fold to the same path.
	"""
	if blocks is not None:
		return walk_directory(data, blocks)
	if data[:len(SIGNATURE)] != SIGNATURE:
		raise ValueError("Invalid PK2 signature")
	key = directory_key(data)
	kept = kept_walk(data, key)
	if kept is not None:
		return kept
	walked = []
	files = walk_directory(data, walked)
	keep_walk(key, walked, files)
	return files


def walk_directory(data, blocks):
	"""read_directory's decrypting walk; blocks as read_directory's."""
	if data[:len(SIGNATURE)] != SIGNATURE:
		raise ValueError("Invalid PK2 signature")
	cipher = directory_cipher()
	seen, folded, files = set(), set(), []

	def walk(offset, prefix):
		while offset:
			if offset in seen or not ROOT_BLOCK <= offset <= len(data) - BLOCK_BYTES:
				raise ValueError(f"Invalid or cyclic directory block {offset}")
			seen.add(offset)
			raw = data[offset:offset + BLOCK_BYTES]
			if blocks is not None:
				blocks.append({"offset": offset, "sha256": digest(raw)})
			# ECB is the retail PK2 directory format itself; see
			# directory_cipher above.
			# codeql[py/weak-cryptographic-algorithm]
			block = _swap_words(cipher.decrypt(_swap_words(raw)))
			following = 0
			for index in range(ENTRIES_PER_BLOCK):
				row = block[index * ENTRY_BYTES:(index + 1) * ENTRY_BYTES]
				kind = row[0]
				raw_name = row[1:1 + NAME_BYTES].split(b"\0")[0]
				start, size, chain = struct.unpack_from("<QIQ", row, ENTRY_EXTENT_OFFSET)
				if kind not in (ENTRY_EMPTY, ENTRY_FOLDER, ENTRY_FILE):
					raise ValueError(f"Invalid entry type {kind}")
				if index == ENTRIES_PER_BLOCK - 1:
					following = chain
				if kind == ENTRY_EMPTY or raw_name in (b".", b".."):
					continue
				name = raw_name.decode("cp949")
				if not name or "/" in name or "\\" in name or name in (".", ".."):
					raise ValueError(f"Invalid archive filename {raw_name!r}")
				path = prefix + name
				if kind == ENTRY_FOLDER:
					walk(start, path + "/")
					continue
				key = fold_ascii(path)
				if start + size > len(data) or key in folded:
					raise ValueError(f"Invalid or duplicate archive file {path}")
				folded.add(key)
				files.append(Entry(path, start, size))
			offset = following

	walk(ROOT_BLOCK, "")
	return files


_code_identity = None
# This process's walks: {directory_key: (blocks, files)}. The importers of
# one build open the same later archives step after step.
_walks = {}


def code_identity():
	"""The sha256 of this reader's own source: a kept walk is this code's."""
	global _code_identity
	if _code_identity is None:
		_code_identity = digest(Path(__file__).read_bytes())
	return _code_identity


def directory_key(data):
	"""
	Where a walk is kept: the reader's code, the archive's length
	(read_directory's range guards depend on it) and its stored root block.
	The key only finds a walk; kept_walk proves it.
	"""
	root = bytes(data[ROOT_BLOCK:ROOT_BLOCK + BLOCK_BYTES])
	return digest(f"{code_identity()}|{len(data)}|".encode("ascii") + root)


def directory_cache_path(key):
	# Imported here: sro_paths resolves the generated root, which a caller
	# that never reaches the cache (verify_particle_archive's blocks walk)
	# does not need.
	from core import sro_paths
	return sro_paths.shared_cache_path(DIRECTORY_CACHE) / key[:2] / f"{key}.json"


def kept_walk(data, key):
	"""
	A kept walk of data's directory (this process's, else the shared
	cache's) as a new list, or None. A walk is a function of the directory
	blocks it read (their stored bytes) and the archive's length, so a kept
	one holds only while every block it names still hashes to its recorded
	digest: content identity, checked without decrypting. A missing,
	unreadable or mismatched record is a miss, never an error.
	"""
	walk = _walks.get(key)
	if walk is None:
		try:
			record = json.loads(directory_cache_path(key).read_bytes())
			walk = ([tuple(block) for block in record["blocks"]],
				[Entry(path, start, size) for path, start, size in record["files"]])
		except (OSError, ValueError, KeyError, TypeError):
			return None
	blocks, files = walk
	for offset, sha in blocks:
		if not ROOT_BLOCK <= offset <= len(data) - BLOCK_BYTES or digest(data[offset:offset + BLOCK_BYTES]) != sha:
			return None
	_walks[key] = walk
	# Callers may change their entries; the kept ones stay as walked.
	return [Entry(entry.path, entry.offset, entry.size) for entry in files]


def keep_walk(key, blocks, files):
	"""Keeps one walk in this process and, when large, in the shared cache."""
	walk = ([(block["offset"], block["sha256"]) for block in blocks],
		[Entry(entry.path, entry.offset, entry.size) for entry in files])
	_walks[key] = walk
	if len(files) < DIRECTORY_CACHE_MIN_ENTRIES:
		return
	from core.prepare_client_resources import write_atomically
	record = {"blocks": [list(block) for block in walk[0]],
		"files": [[entry.path, entry.offset, entry.size] for entry in files]}
	try:
		write_atomically(directory_cache_path(key),
			json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
	except OSError:
		# A cache that cannot be written costs the next build a walk, no more.
		pass


def map_archive(path):
	"""
	A read-only memory map of the archive at path, for read_directory and
	payload. The later client's Media.pk2 is 698 MB; read_bytes() held all of
	it in the importer's private memory (725 MB peak measured; the importers
	run one at a time in the build's tail, after the lanes). A map pages in
	only the directory blocks and payloads actually read, and the OS can
	drop those pages again under pressure. The file handle closes at once:
	the map keeps its own reference to the file and lives until it is
	garbage collected or the process exits.
	"""
	with open(path, "rb") as handle:
		return mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)


def payload(data, entry):
	"""The stored bytes of one file entry."""
	return data[entry.offset:entry.offset + entry.size]


def digest(value):
	return hashlib.sha256(value).hexdigest()
