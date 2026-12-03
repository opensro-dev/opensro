"""
===========================================================================

variant_files.py - the variant tree's file and catalog helpers

PORT-ONLY, NOT NATIVE. The writes every variant step shares: a file
replaced without writing through a hard link, a VSRO archive file read,
the files the native tree lacks added, the native folders linked in, the
map catalogs merged, and the on/off build switch.

A leaf: it imports the stage 1 table readers and nothing that builds a
step. Split out of build_alexandria_variant.py (#4251), whose sixteen
importers pulled the orchestrator, and through its imports nearly the
whole build, into every step's code key.

===========================================================================
"""
import collections
import contextlib
import itertools
import os
import re
import shutil
import struct
from pathlib import Path

from vsro import import_vsro_alexandria as stage1
from core import sro_pk2
from variant import variant_reuse
from core.prepare_client_resources import log
from core.atomic_write import write_atomically
from core import game_tree

TEXTDATA = stage1.TEXTDATA
# The availability file's layout is stage 1's to name.
MFO_SIGNATURE = stage1.MFO_SIGNATURE
MFO_HEADER_BYTES = stage1.MFO_HEADER_BYTES
# A region's bit in the availability file: bit (id & 7) from the high end
# of byte (id >> 3).
MFO_BYTE_SHIFT = 3
MFO_BIT_MASK = 7
MFO_HIGH_BIT = 0x80

# tile2d.ifo holds ten bits of tile id: a remapped tile needs a free one.
TILE_ID_LIMIT = 0x0400
# The bits of a terrain vertex's texture word that are not the tile id.
MAPM_TEXTURE_SCALE_MASK = 0xFC00
# The texture word of a terrain vertex, little-endian.
MAPM_TEXTURE_WORD = "<H"

# A catalog (tile2d.ifo, object.ifo): a signature line, a count line, then
# one row an id, CRLF-terminated, in the client's code page.
CATALOG_ROW = re.compile(r"^(\d+)(\s.*)$")
CATALOG_HEADER_LINES = 2
CATALOG_NEWLINE = "\r\n"
CATALOG_ENCODING = "cp949"
# Tile ids are five digits in tile2d.ifo.
TILE_ID_FORMAT = "{:05d}"

# What lay_file did with one file of a linked tree.
PRESENT = "present"
REUSED = "reused"
LINKED = "linked"
COPIED = "copied"


#============================================================================
# Catalogs
#============================================================================


# ================
# catalog_lines
# ================
def catalog_lines(raw):
	"""(header lines, {id: row line}) of a tile2d.ifo or object.ifo."""
	lines = stage1.decode_table(raw).splitlines()
	matches = [CATALOG_ROW.match(line.strip()) for line in lines[CATALOG_HEADER_LINES:]]
	rows = {int(match.group(1)): match.group(0) for match in matches if match}
	return lines[:CATALOG_HEADER_LINES], rows


# ================
# format_catalog
# ================
def format_catalog(signature, rows):
	"""A catalog file's text: signature, count, then rows in id order."""
	ordered = [rows[key] for key in sorted(rows)]
	return CATALOG_NEWLINE.join([signature, str(len(ordered)), *ordered]) + CATALOG_NEWLINE


# ================
# with_id
# ================
def with_id(row, tile_id):
	"""A catalog row renumbered."""
	return TILE_ID_FORMAT.format(tile_id) + CATALOG_ROW.match(row).group(2)


# ================
# merge_tile_catalog
# ================
def merge_tile_catalog(native_raw, vsro_raw, used_ids):
	"""
	The merged tile2d.ifo and the remap of the used ids it could not keep.
	A VSRO row fills an id the native catalog lacks. A used id the native
	catalog also defines, as a placeholder or as a different texture, moves to
	a new id past every existing one; unused ones stay native.
	"""
	native_head, native_rows = catalog_lines(native_raw)
	_, vsro_rows = catalog_lines(vsro_raw)
	native_tiles = stage1.tile_catalog(native_raw)
	vsro_tiles = stage1.tile_catalog(vsro_raw)
	# Only ids the native catalog lacks are filled in place. A native
	# placeholder is not: native regions may paint it, and giving it a real
	# name would ask the build for a texture they never had.
	merged = {**vsro_rows, **native_rows}
	moved = [key for key in sorted(used_ids) if key in native_rows and native_tiles[key] != vsro_tiles[key]]
	first_free = max(max(native_rows), max(vsro_rows)) + 1
	if moved and first_free + len(moved) > TILE_ID_LIMIT:
		raise SystemExit("tile2d.ifo has no free tile id left for the remap")
	remap = {key: first_free + offset for offset, key in enumerate(moved)}
	merged.update({new: with_id(vsro_rows[key], new) for key, new in remap.items()})
	return format_catalog(native_head[0], merged).encode(CATALOG_ENCODING), remap


# ================
# merge_object_catalog
# ================
def merge_object_catalog(native_raw, vsro_raw):
	"""The merged object.ifo: native rows win, VSRO fills the rest."""
	native_head, native_rows = catalog_lines(native_raw)
	_, vsro_rows = catalog_lines(vsro_raw)
	native_objects = stage1.object_catalog(native_raw)
	merged = dict(native_rows)
	merged.update({
		key: row for key, row in vsro_rows.items()
		if key not in native_rows or stage1.object_placeholder(native_objects[key])
	})
	return format_catalog(native_head[0], merged).encode(CATALOG_ENCODING)


# ================
# terrain_texture_offsets
#
# The byte offset of every vertex's texture word in a .m terrain file.
# ================
def terrain_texture_offsets():
	for block, vertex in itertools.product(range(stage1.MAP_BLOCKS), range(stage1.MAPM_VERTICES)):
		first = stage1.MAPM_SIGNATURE_BYTES + block * stage1.MAPM_BLOCK_BYTES + stage1.MAPM_BLOCK_HEAD_BYTES
		yield first + vertex * stage1.MAPM_VERTEX_BYTES + stage1.MAPM_VERTEX_TEXTURE_OFFSET


# ================
# remap_texture_word
#
# One vertex's texture word with its tile id remapped, its scale bits kept.
# ================
def remap_texture_word(data, at, remap):
	value = struct.unpack_from(MAPM_TEXTURE_WORD, data, at)[0]
	tile = value & stage1.MAPM_TEXTURE_ID_MASK
	if tile in remap:
		struct.pack_into(MAPM_TEXTURE_WORD, data, at, (value & MAPM_TEXTURE_SCALE_MASK) | remap[tile])


# ================
# remap_terrain
# ================
def remap_terrain(terrain, remap):
	"""A .m terrain file with its ground tile ids remapped; scale bits kept."""
	stage1.terrain_tile_ids(terrain)
	if not remap:
		return terrain
	data = bytearray(terrain)
	for at in terrain_texture_offsets():
		remap_texture_word(data, at, remap)
	return bytes(data)


# ================
# enable_regions
# ================
def enable_regions(mapinfo, regions):
	"""mapinfo.mfo with the (sectorX, sectorY) regions' availability bits set."""
	if mapinfo[:len(MFO_SIGNATURE)] != MFO_SIGNATURE:
		raise ValueError("not a JMXVMFO availability file")
	data = bytearray(mapinfo)
	for sector_x, sector_y in regions:
		region = stage1.region_id(sector_x, sector_y)
		data[MFO_HEADER_BYTES + (region >> MFO_BYTE_SHIFT)] |= MFO_HIGH_BIT >> (region & MFO_BIT_MASK)
	return bytes(data)


#============================================================================
# Files
#============================================================================


# ================
# link_tree
# ================
def link_tree(source, target, reuse=None):
	"""
	Hard-link every file of source under target (copy if links are refused);
	returns how many were laid down. A tree on another volume than its
	source cannot link at all: the r204 staging on D: copied all of the
	native H: tree's ~48k files (2.6 GB), every fresh build (#4251), so the
	copies are reported rather than taken silently. reuse is the folder
	that holds the copies the last build laid here (variant_reuse.py): a
	file whose source is unchanged since is renamed back, not copied
	again (#4337).
	"""
	folders, files = tree_layout(source)
	for relative in folders:
		(target / relative).mkdir(parents=True, exist_ok=True)
	outcomes = collections.Counter()
	for relative in files:
		kept = None if reuse is None else reuse / relative
		outcomes[lay_file(source / relative, target / relative, kept)] += 1
	count = outcomes[REUSED] + outcomes[LINKED] + outcomes[COPIED]
	if outcomes[REUSED]:
		log(f"{target.name}: {outcomes[REUSED]} of {count} files kept from the last build (source unchanged)")
	if outcomes[COPIED]:
		log(f"{target.name}: {outcomes[COPIED]} of {count} files copied, not linked (links refused, as across volumes)")
	return count


# ================
# tree_layout
#
# A tree's folders and its files, each relative to its root, in walk
# order: every folder is made before any file is laid into it, an empty
# one included.
# ================
def tree_layout(root):
	walked = [(Path(folder).relative_to(root), names) for folder, _, names in os.walk(root)]
	folders = [relative for relative, _ in walked]
	files = [relative / name for relative, names in walked for name in names]
	return folders, files


# ================
# lay_file
#
# One file of a linked tree laid at link: left alone when it is there,
# renamed back from the reuse folder when the copy kept there is still
# the source's (variant_reuse.take), else linked, else copied. Returns
# which.
# ================
def lay_file(origin, link, kept):
	if link.exists():
		return PRESENT
	if kept is not None and variant_reuse.take(kept, origin.stat(), link):
		return REUSED
	return LINKED if link_file(origin, link) else COPIED


# ================
# link_file
# ================
def link_file(source, link):
	"""Hard-link one file (copy if links are refused); whether it linked."""
	try:
		os.link(source, link)
		return True
	except OSError:
		shutil.copy2(source, link)
		return False


# ================
# lower_paths
# ================
def lower_paths(root):
	"""Lower-case relative paths of every file under root."""
	return {
		(Path(folder) / name).relative_to(root).as_posix().lower()
		for folder, _, names in os.walk(root)
		for name in names
	}


# ================
# replace_file
# ================
def replace_file(target, content):
	"""
	Write content to target without writing through a hard link: the new
	bytes arrive by rename (write_atomically), which replaces the name and
	never the bytes another name shares. A target that already holds
	exactly these bytes is left as it is, link, time and all: unlinking it
	first, as this did, rewrote every unchanged file of every step that
	ran again, and each rewrite was then read back, copied into the store
	and re-timed (#5087).
	"""
	write_atomically(target, content)


# ================
# vsro_archive
#
# One VSRO archive open for reading, as (its path, its mapped bytes), and
# closed when the caller is done with it.
# ================
@contextlib.contextmanager
def vsro_archive(vsro_root, archive):
	path, handle, data = stage1.open_archive(vsro_root, archive)
	try:
		yield path, data
	finally:
		data.close()
		handle.close()


# ================
# read_vsro_file
# ================
def read_vsro_file(vsro_root, archive, name):
	with vsro_archive(vsro_root, archive) as (path, data):
		entry = stage1.archive_index(data).get(name.lower())
		payload = None if entry is None else sro_pk2.payload(data, entry)
	if payload is None:
		raise SystemExit(f"{path} has no {name}")
	return payload


# ================
# lay_missing_files
# ================
def lay_missing_files(variant, source_root, archive, skip_prefix=(), native_only=False):
	"""
	The source client's archive files the variant tree lacks (an earlier
	layer's or the native archive's file stands), laid; their game paths.
	With native_only, every file the native archive lacks is laid, over
	whatever a reused variant root still holds (the base step's rule). An
	entry under one of skip_prefix (folded) is someone else's to lay.
	"""
	held = variant.native if native_only else variant
	with vsro_archive(source_root, archive) as (_, data):
		laid = lay_missing((variant, held), data, archive, skip_prefix)
	log(f"{archive}: {len(laid)} source files added")
	return laid


# ================
# lay_missing
# ================
def lay_missing(trees, data, archive, skip_prefix):
	variant, held = trees
	laid = []
	for entry in sro_pk2.read_directory(data):
		inner = entry.path.replace("\\", "/")
		game_path = f"{archive}/{inner}"
		if sro_pk2.fold_ascii(inner).startswith(skip_prefix) or held.exists(game_path):
			continue
		variant.write(game_path, sro_pk2.payload(data, entry))
		laid.append(game_path)
	return laid


# ================
# lay_vsro_file
#
# One VSRO archive file laid over the variant's at its game path: the
# environment step (environment.ifo is a superset of the native one,
# ENVIRONMENT_NOTE).
# ================
def lay_vsro_file(vsro_root, archive, name, native, out):
	with game_tree.variant_tree(native, out) as variant:
		variant.write(f"{archive}/{name}", read_vsro_file(vsro_root, archive, name))
	return {"file": name}


# ================
# log_omitted_links
#
# One line per keyed link variant_gates.merge_gate_tables left out: the gate it would
# have joined stays shut rather than open without its key.
# ================
def log_omitted_links(label, summary):
	for omitted in summary.get("omittedLinks", []):
		log(f"{label}: link {omitted['from']} -> {omitted['to']} left out; the variant carries no item "
			f"{', '.join(omitted['items'])} its condition names")
