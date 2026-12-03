"""
===========================================================================

atomic_write.py - the one writer of a file in a game or built tree

Every importer, variant step and build tool lays a file through
write_atomically. It replaces by rename, never writing into an existing
file, so a file that shares its bytes with a store or another tree by
hard link stays whole; it leaves a target that already holds the bytes
alone, time and all; and it names the bytes it wrote (WROTE_EVENT), so
the variant runner records the file without reading it back (#5087).
safe_target refuses an archive path that would leave its root, and
file_digest names a file's bytes.

These lived in prepare_client_resources.py, the extraction tool, which
every importer imported for the writer alone; the extraction is being
retired (#5204), and the writer is not part of it.

check:variant-writes holds the importers to this writer.

===========================================================================
"""
import hashlib
import os
import secrets
import sys

# Characters Windows refuses in a file name; ":" would open an alternate stream.
INVALID_NAME_CHARACTERS = set('<>:"|?*') | {chr(n) for n in range(32)}
HASH_CHUNK = 1 << 20
# Random bytes in a partial file's name, beside the writer's pid.
PARTIAL_TOKEN_BYTES = 6


# ================
# file_digest
# ================
def file_digest(path):
	hasher = hashlib.sha256()
	with open(path, "rb") as source:
		for chunk in iter(lambda: source.read(HASH_CHUNK), b""):
			hasher.update(chunk)
	return hasher.hexdigest()


# ================
# safe_target
# ================
def safe_target(root, archive_path):
	"""The output path of one archive entry, refused if it could leave root."""
	parts = archive_path.split("/")
	for part in parts:
		if part in ("", ".", "..") or any(c in INVALID_NAME_CHARACTERS for c in part):
			raise ValueError(f"Archive path is not a safe file name: {archive_path!r}")
	target = root.joinpath(*parts)
	if root.resolve() not in target.resolve().parents:
		raise ValueError(f"Archive path escapes the output folder: {archive_path!r}")
	return target


# The audit event write_atomically raises once a file is in place, with
# the file's path, the bytes it now holds and their sha256 when a content
# store already took it (use_content_store), else None.
WROTE_EVENT = "opensro.content-written"

# The content store write_atomically asks before it writes (use_content_store).
_content_store = {"lay": None}

# ================
# write_atomically
#
# Writes data to target through a rename, and keeps a target that already
# holds exactly these bytes, mtime and all. Build caches key the extracted
# tree by size and mtime (resourceBuildFingerprint.mjs dataRootsHash):
# the asset build's own optional-teleport import rewrote one unchanged
# file under extracted/ on every run, so every next run saw "data
# extracted changed" and reran all three lanes (~450 s, r204l, #4337).
# ================
def write_atomically(target, data):
	try:
		if target.stat().st_size == len(data) and target.read_bytes() == data:
			return
	except OSError:
		pass
	target.parent.mkdir(parents=True, exist_ok=True)
	laid, sha = stored_bytes(target, data)
	if not laid:
		write_new(target, data)
	# The writer holds the bytes, so it is the one that can name them for
	# free. A listener (the variant runner's write log) takes the word and
	# never reads the file back; with none, the event costs nothing.
	sys.audit(WROTE_EVENT, os.fspath(target), data, sha)


# ================
# write_new
# ================
def write_new(target, data):
	"""
	The bytes written under a temporary name of this writer's own and
	renamed into place. The name is created exclusively: two writers of one
	target never share a partial file.
	"""
	partial = target.with_name(f"{target.name}.{os.getpid()}.{secrets.token_hex(PARTIAL_TOKEN_BYTES)}.partial")
	try:
		with open(partial, "xb") as out:
			out.write(data)
		os.replace(partial, target)
	finally:
		partial.unlink(missing_ok=True)


# ================
# use_content_store
#
# Names the store write_atomically asks before it writes, or with None
# takes it away; returns the one it replaced, for the caller to put back.
# lay(target, data) answers (whether it laid target from bytes it already
# holds, their sha256 or None when it did not take the file). The variant
# runner offers its blob store while a step runs: a step that writes
# again bytes an earlier build left links to them and writes nothing.
# ================
def use_content_store(lay):
	previous = _content_store["lay"]
	_content_store["lay"] = lay
	return previous


# ================
# stored_bytes
# ================
def stored_bytes(target, data) -> tuple[bool, str | None]:
	"""Whether the content store laid target from bytes it holds, and the sha it gave them."""
	lay = _content_store["lay"]
	return (False, None) if lay is None else lay(target, data)
