"""
===========================================================================

variant_tables.py - the edits every importer makes to a variant's tables

An importer reads and writes the variant through its game tree
(core/game_tree.VariantTree): a table the variant never changed is the
native archive's, one a step before changed is the variant's own file.
The same few edits recur in every importer: list a shard in a table's
index or take it out, take an import's text rows back out of a text
table, and remove the later files a marker recorded. They live here once,
on the tree, so no importer joins a folder path of its own.

A table the variant has no file for is the native archive's, which holds
no import's rows: the take-out edits leave it alone.

===========================================================================
"""
import functools

from content import alexandria_npcs as characters
from content import later_tables
from core import game_tree
from core import sro_pk2
from vsro import import_vsro_alexandria as tables

TEXT_FOLDER = game_tree.TEXTDATA_FOLDER
# The UTF-16 little-endian mark every client text table opens with.
UTF16_MARK = b"\xff\xfe"
# The same mark once a table is decoded.
BYTE_ORDER_MARK = "\ufeff"
# The column a text table keys its rows by (the symbol).
TEXT_KEY = 1
CELL = "\t"


# ================
# read_native_table
#
# One native textdata table's bytes through the variant's native tree,
# recording its digest in native_hashes.
# ================
def read_native_table(variant, native_hashes, name):
	raw = variant.native.read(text_path(name))
	native_hashes[name] = sro_pk2.digest(raw)
	return raw


# ================
# native_tables
#
# The native client's textdata as later_tables reads it, and its reader,
# which records in native_hashes the digest of each table it read: an
# import's marker names the native bytes it merged into.
# ================
def native_tables(variant, native_hashes):
	read_native = functools.partial(read_native_table, variant, native_hashes)
	return later_tables.Archive(read_native, lambda name: variant.native.exists(text_path(name)), TEXT_FOLDER), read_native


# ================
# encode_rows
#
# A client table's bytes: the mark, then the rows as tab-separated lines.
# ================
def encode_rows(rows):
	return UTF16_MARK + characters.table_text(rows).encode("utf-16-le")


# ================
# text_path
#
# The game path of a textdata table.
# ================
def text_path(name):
	return f"{TEXT_FOLDER}/{name}"


# ================
# index_names
#
# The file names an index table lists, in order.
# ================
def index_names(variant, index_name):
	return [row[0] for row in tables.table_rows(variant.read(text_path(index_name))) if row]


# ================
# list_shard
#
# Lists shard in the variant's index (characterdata.txt, skilldata.txt)
# when the index does not yet name it. Every reader of a built tree
# follows the index (later_tables.Archive, #4770), so a shard an import
# writes but leaves unlisted is invisible to every later layer: the
# hunting2 merge then restaged 37 kinds an earlier layer already held and
# its identities collided (#4843). A listed shard keeps its place, so a
# rerun writes the same bytes as the first build. A tree without the
# index stops the build: a new one-line index would hide every native
# shard, and leaving the shard unlisted hides it from every later layer.
# ================
def list_shard(variant, index_name, shard):
	if not variant.exists(text_path(index_name)):
		raise SystemExit(f"{text_path(index_name)} is missing: {shard} cannot be listed, so no later layer would read it")
	rows = tables.table_rows(variant.read(text_path(index_name)))
	# Index lines name files, and the tree's file names are case-folded.
	if not any(row and row[0].lower() == shard.lower() for row in rows):
		variant.write(text_path(index_name), encode_rows(rows + [[shard]]))


# ================
# list_shard_last
#
# Lists shard as the index's last file, moving it there when the index
# already names it: the item importers' order, where the last import
# listed reads last.
# ================
def list_shard_last(variant, index_name, shard):
	names = [name for name in index_names(variant, index_name) if sro_pk2.fold_ascii(name) != shard]
	variant.write(text_path(index_name), encode_rows([[name] for name in names + [shard]]))


# ================
# unlist_shard
#
# The switch-off half of list_shard: the line goes with the shard file,
# since a listed but missing shard stops every read of the tree.
# ================
def unlist_shard(variant, index_name, shard):
	if variant.laid_file(text_path(index_name)) is None:
		return
	rows = tables.table_rows(variant.read(text_path(index_name)))
	kept = [row for row in rows if not row or row[0].lower() != shard.lower()]
	if kept != rows:
		variant.write(text_path(index_name), encode_rows(kept))


# ================
# remove_shard
#
# An import's off path for one shard: the file and its index line.
# ================
def remove_shard(variant, index_name, shard):
	if variant.laid_file(text_path(shard)) is not None:
		variant.remove(text_path(shard))
	unlist_shard(variant, index_name, shard)


# ================
# strip_texts
#
# Takes the rows keyed by keys (column TEXT_KEY) out of a text table, one
# line per row: an import's name texts, removed before a rebuild merges
# them again and on its off path. Every other line keeps its own ending:
# the shipped table mixes CRLF and LF rows, and the off build must give
# back the table's exact bytes.
# ================
def strip_texts(variant, table, keys):
	if not keys or variant.laid_file(text_path(table)) is None:
		return
	lines = tables.decode_table(variant.read(text_path(table))).lstrip(BYTE_ORDER_MARK).splitlines(keepends=True)
	kept = [line for line in lines if not (len(line.split(CELL)) > TEXT_KEY and line.split(CELL)[TEXT_KEY] in keys)]
	if len(kept) != len(lines):
		variant.write(text_path(table), UTF16_MARK + "".join(kept).encode("utf-16-le"))


# ================
# remove_file
#
# The variant's own copy of a textdata file goes; the native one, if
# any, stands again.
# ================
def remove_file(variant, name):
	if variant.laid_file(text_path(name)) is not None:
		variant.remove(text_path(name))


# ================
# refuse_changed_shard
#
# An import's shard belongs to the marker that recorded its digest: an
# unmarked shard, or one changed since, is refused rather than replaced.
# ================
def refuse_changed_shard(variant, shard, marker, recorded):
	if variant.laid_file(text_path(shard)) is None:
		return
	if not marker.exists():
		raise ValueError(f"output already owns an unmarked {shard}")
	if sro_pk2.digest(variant.read(text_path(shard))) != recorded:
		raise ValueError(f"refusing to replace a locally changed {shard}")


# ================
# strip_records
#
# Takes the records keyed by keys out of a text table and keeps every
# other byte (alexandria_npcs.without_rows): an import's interface texts
# (textuisystem.txt). A line split rejoined with CRLF cut the table's
# multi-line messages into stale rows on every rerun that had labels to
# drop (#4362).
# ================
def strip_records(variant, table, keys):
	if not keys or variant.laid_file(text_path(table)) is None:
		return
	raw = variant.read(text_path(table))
	kept = characters.without_rows(raw, set(keys))
	if kept != raw:
		variant.write(text_path(table), kept)


# ================
# remove_later_assets
#
# The later files a marker records (archive, path, source): a
# native-sourced record is the archive's own file and stays; a later one
# goes from the variant.
# ================
def remove_later_assets(variant, records):
	for record in records:
		game_path = f"{record['archive']}/{record['path']}"
		if record.get("source") == "later" and variant.laid_file(game_path) is not None:
			variant.remove(game_path)


# ================
# remove_dropped_assets
#
# The later files a previous build recorded (prior) that this build's
# records no longer name: a switch turned off since leaves none behind.
# ================
def remove_dropped_assets(variant, prior, records):
	kept = {(record["archive"], record["path"]) for record in records}
	remove_later_assets(variant, [record for record in prior if (record["archive"], record["path"]) not in kept])
