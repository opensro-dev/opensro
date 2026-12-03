"""
===========================================================================

v1696_media.py - the pinned v1.696 Media.pk2, shared by its importers

Every importer that reads the operator's v1.696 client (SRO_V1696_ROOT)
verifies the archive against its pin before reading a byte, opens it
through one lower-case path index, reads its English text tables and
publishes files without rewriting equal bytes. These helpers lived in
import_v1696_worldmap_guide.py, and three importers copied or borrowed
them from there (#5148); one module owns them now, and no importer
imports another importer to reach them.

===========================================================================
"""
import os

from content import later_tables
from core import build_env, sro_pk2
from core.pin_file import require_pinned_archive
from core.sro_paths import V1696_ARCHIVE_PINS
from vsro.import_vsro_alexandria import archive_index

# The pin file's archive name and the refusal an unpinned folder gets.
MEDIA_ARCHIVE = "Media"
PINNED_FOLDER = f"{build_env.V1696_ROOT_ENV} must be the pinned v1.696 client folder"
# A v1.696 text row: service cell "1", a numeric id, the key in column 2
# and English in column 9; "0" marks an absent translation.
TEXT_SERVICE = "1"
TEXT_KEY_COLUMN = 2
TEXT_ENGLISH_COLUMN = 9
TEXT_ABSENT = "0"
# The name a staged write takes beside its target before the rename.
STAGED_INFIX = ".staged"


# ================
# verify_media
#
# The v1.696 Media.pk2 against its pin, before a byte of it is read.
# ================
def verify_media(root):
	return require_pinned_archive(V1696_ARCHIVE_PINS, root, MEDIA_ARCHIVE, PINNED_FOLDER)


# ================
# Archive
#
# One open Media.pk2: its bytes and its lower-case path index.
# ================
class Archive:
	def __init__(self, data):
		self.data = data
		self.index = archive_index(data)
		self.tables = later_tables.Archive.media(data, self.index)

	def has(self, path):
		return path.lower() in self.index

	def read(self, path):
		entry = self.index.get(path.lower())
		if entry is None:
			raise SystemExit(f"Media.pk2 has no {path}")
		return sro_pk2.payload(self.data, entry)

	def table(self, name):
		return self.tables.rows(name)

	def sharded(self, name):
		"""A table that is an index of shards (v1.696 text and character data)."""
		return self.tables.rows(name, indexed_only=True)


# ================
# english_text
#
# key -> English of a v1.696 text table. Its rows carry a numeric id
# after the service cell, the key in column 2 and English in column 9.
# ================
def english_text(rows):
	out = {}
	for row in rows:
		if len(row) <= TEXT_ENGLISH_COLUMN or row[0].strip() != TEXT_SERVICE or not row[1].strip().isdigit():
			continue
		english = row[TEXT_ENGLISH_COLUMN].strip()
		if english and english != TEXT_ABSENT:
			out[row[TEXT_KEY_COLUMN].strip()] = english
	return out


# ================
# publish_if_changed
#
# Writes one public file through write(staged path) and keeps the old file,
# mtime and all, when the bytes are the same. The interface lane publishes
# the native gd_contents_lamp and gd_index_button_open before the guide
# importer replaces them, and its memo replays only while their size and
# mtime hold: a rewrite of the same bytes reran that lane on every other
# build (r204m2, "output .../gd_contents_lamp.png changed"). The rename
# lays the file whole, never through an in-place write.
# ================
def publish_if_changed(target, write):
	target.parent.mkdir(parents=True, exist_ok=True)
	staged = target.with_name(target.stem + STAGED_INFIX + target.suffix)
	write(staged)
	if target.is_file() and target.read_bytes() == staged.read_bytes():
		staged.unlink()
		return False
	os.replace(staged, target)
	return True

