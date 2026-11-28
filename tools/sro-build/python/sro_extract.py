"""
===========================================================================

sro_extract.py - extract one pinned archive's files under a prefix, once

	python sro_extract.py <archive> <sha256> <prefix> <folder> <output>

sro-build extracts an archive once per content version: output is
<cache>/<sha256>/<folder>, written to a staging folder beside it and
renamed into place only after every file is out and the archive hashed to
the pinned sha256, so a half extraction never looks complete. An
extracted tree is immutable afterwards; the engine never extracts the
same sha256 again.

===========================================================================
"""
import hashlib
import mmap
import os
import shutil
import sys

import sro_pk2

HASH_CHUNK = 8 << 20


# ================
# main
# ================
def main(archive, sha256, prefix, folder, output):
	if os.path.isdir(output):
		return 0
	staging = output + ".partial"
	shutil.rmtree(staging, ignore_errors=True)
	folded = sro_pk2.fold_ascii(prefix.replace("\\", "/"))
	with open(archive, "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
		hasher = hashlib.sha256()
		for start in range(0, len(data), HASH_CHUNK):
			hasher.update(data[start:start + HASH_CHUNK])
		if hasher.hexdigest() != sha256:
			print(f"{archive}: sha256 {hasher.hexdigest()}, pinned {sha256}", file=sys.stderr)
			return 2
		count = 0
		for entry in sro_pk2.read_directory(data):
			path = entry.path.replace("\\", "/")
			if not sro_pk2.fold_ascii(path).startswith(folded):
				continue
			target = os.path.join(staging, folder, *path.split("/"))
			os.makedirs(os.path.dirname(target), exist_ok=True)
			with open(target, "wb") as out:
				out.write(sro_pk2.payload(data, entry))
			count += 1
	os.makedirs(os.path.dirname(output), exist_ok=True)
	os.replace(staging, output)
	print(f"extracted {count} files under {prefix}")
	return 0


if __name__ == "__main__":
	raise SystemExit(main(*sys.argv[1:6]))
