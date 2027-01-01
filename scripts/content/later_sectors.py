"""
===========================================================================

later_sectors.py - a later client's map sectors staged into a variant

The one map stage of the later layers (Sky Temple, Arabia, the later
fortresses): each sector's terrain (.m) and placements (.o2) from the
later Map.pk2, the tile and object catalogues merged over the variant's
current ones (a colliding id moves past the end and the copied terrain,
placements and region navmesh are patched to match), the tile textures
the merged catalogue names, and the sectors' mapinfo bits. Every file
goes through the variant (core/game_tree.py), as a game path.

Split out of skytemple_import.py, whose family stages it served.

===========================================================================
"""
from pathlib import PurePosixPath
import struct

from core import sro_pk2
from variant import variant_files
from vsro import import_vsro_alexandria as tables

# A region id is its sector: x in the low byte, y in the next.
SECTOR_BITS = 8
SECTOR_MASK = 0xFF
# The map files the stages write, as game paths.
MAP_ARCHIVE = "Map"
TILE_CATALOG = "Map/tile2d.ifo"
OBJECT_CATALOG = "Map/object.ifo"
TILE_FOLDER = "Map/tile2d"
NAVMESH_FOLDER = "Data/navmesh"
MAPINFO = "Data/navmesh/mapinfo.mfo"
# The terrain file whose tile ids, and the placement file whose object
# ids, a merge remaps.
TERRAIN_EXTENSION = ".m"
PLACEMENT_EXTENSION = ".o2"
# A copied list's entry for a tile texture that already stood.
CLASH = "clash:"

# JMXVMAPO1001 placements, as scripts/build/world/jmx/JMXVMAPO1001.mjs:
# a 12-byte signature, 36 blocks of 4 LOD groups, each a u16 count and
# that many 30-byte records whose first u32 is the object id.
MAPO_SIGNATURE = b"JMXVMAPO1001"
MAPO_SIGNATURE_BYTES = 12
MAPO_BLOCKS = 36
MAPO_LOD_GROUPS = 4
MAPO_RECORD_BYTES = 30
# JMXVNVM 1000 region navmesh, as scripts/build/world/navmesh/parseNavmesh.mjs:
# a 12-byte signature, a u16 object count, then per object 32 bytes whose
# first u32 is the object id and whose last u16 is its link edge count,
# followed by that many 6-byte link edges.
NVM_SIGNATURE = b"JMXVNVM 1000"
NVM_SIGNATURE_BYTES = 12
NVM_OBJECT_BYTES = 32
NVM_LINK_COUNT_OFFSET = 30
NVM_LINK_EDGE_BYTES = 6
# A region navmesh ends with its ground: the heights of its 97 x 97 tile
# corners, twenty units apart, then a surface kind and height per block.
NVM_GROUND_CORNERS = 97
NVM_GROUND_TILE = 20.0
NVM_GROUND = struct.Struct(f"<{NVM_GROUND_CORNERS * NVM_GROUND_CORNERS}f")
NVM_SURFACE_BYTES = 36 + 36 * 4


# ================
# o2_record_offsets
#
# The byte offset of every placement record in a JMXVMAPO1001 file, as
# nvm_object_offsets reads a navmesh's objects. The blocks' LOD groups
# follow one another, so they read as one run of groups. A file whose
# groups do not end at its last byte refuses.
# ================
def o2_record_offsets(data):
	if data[:MAPO_SIGNATURE_BYTES] != MAPO_SIGNATURE:
		raise ValueError("not a JMXVMAPO1001 placement file")
	offsets, at = [], MAPO_SIGNATURE_BYTES
	for _group in range(MAPO_BLOCKS * MAPO_LOD_GROUPS):
		(count,) = struct.unpack_from("<H", data, at)
		at += 2
		offsets += range(at, at + count * MAPO_RECORD_BYTES, MAPO_RECORD_BYTES)
		at += count * MAPO_RECORD_BYTES
	if at != len(data):
		raise ValueError(f"placement file is {len(data)} bytes, parsed {at}")
	return offsets


# ================
# o2_object_ids
# ================
def o2_object_ids(data):
	"""The object ids a JMXVMAPO1001 placement file uses."""
	return {struct.unpack_from("<I", data, at)[0] for at in o2_record_offsets(data)}


# ================
# patch_o2_objects
# ================
def patch_o2_objects(data, remap):
	"""A placement file with its object ids remapped; scale bits kept."""
	offsets = o2_record_offsets(data)
	if not remap:
		return data
	out = bytearray(data)
	for at in offsets:
		(object_id,) = struct.unpack_from("<I", out, at)
		if object_id in remap:
			struct.pack_into("<I", out, at, remap[object_id])
	return bytes(out)


# ================
# nvm_object_offsets
#
# The byte offset of every object record in a region navmesh. The object
# list is the file's first section; the cells and edges after it carry
# object indices, never object ids, so they are left alone.
# ================
def nvm_object_offsets(data):
	if data[:NVM_SIGNATURE_BYTES] != NVM_SIGNATURE:
		raise ValueError("not a JMXVNVM 1000 navmesh")
	(count,) = struct.unpack_from("<H", data, NVM_SIGNATURE_BYTES)
	offsets, at = [], NVM_SIGNATURE_BYTES + 2
	for _object in range(count):
		if at + NVM_OBJECT_BYTES > len(data):
			raise ValueError(f"navmesh object list runs past its {len(data)} bytes")
		offsets.append(at)
		(links,) = struct.unpack_from("<H", data, at + NVM_LINK_COUNT_OFFSET)
		at += NVM_OBJECT_BYTES + links * NVM_LINK_EDGE_BYTES
	return offsets


# ================
# nvm_object_ids
# ================
def nvm_object_ids(data):
	"""The object ids a region navmesh places."""
	return {struct.unpack_from("<I", data, at)[0] for at in nvm_object_offsets(data)}


# ================
# patch_nvm_objects
#
# A region navmesh with its object ids remapped, as patch_o2_objects
# remaps the sector's placements. The client resolves a navmesh object
# through object.ifo by this id (navigation.ts), so a navmesh copied
# unpatched beside a patched .o2 names the later client's id for an
# object the merged catalogue moved: Baghdad's dungeon exits, gates and
# palace failed to load that way ("Missing navigation BSR 2631").
# ================
def patch_nvm_objects(data, remap):
	offsets = nvm_object_offsets(data)
	if not remap:
		return data
	out = bytearray(data)
	for at in offsets:
		(object_id,) = struct.unpack_from("<I", out, at)
		if object_id in remap:
			struct.pack_into("<I", out, at, remap[object_id])
	return bytes(out)


# ================
# nvm_ground_height
#
# The ground's height at a point of a region navmesh, between the four
# corners of its tile.
# ================
def nvm_ground_height(data, x, z):
	if data[:NVM_SIGNATURE_BYTES] != NVM_SIGNATURE:
		raise ValueError("not a JMXVNVM 1000 navmesh")
	corners = NVM_GROUND.unpack_from(data, len(data) - NVM_SURFACE_BYTES - NVM_GROUND.size)
	column, row = int(x // NVM_GROUND_TILE), int(z // NVM_GROUND_TILE)
	right, down = x / NVM_GROUND_TILE - column, z / NVM_GROUND_TILE - row
	near = row * NVM_GROUND_CORNERS + column
	far = near + NVM_GROUND_CORNERS
	return ((corners[near] * (1 - right) + corners[near + 1] * right) * (1 - down)
		+ (corners[far] * (1 - right) + corners[far + 1] * right) * down)


# ================
# copy_sector_navmesh
#
# Each sector's region navmesh from the later Data.pk2 into the variant,
# its object ids remapped with the sector placements' (patch_nvm_objects),
# rewritten only when its bytes change. Returns the variant paths written.
# ================
def copy_sector_navmesh(data_archive, sectors, variant, remap):
	copied = []
	for sector_x, sector_y in sectors:
		nav = tables.navmesh_path(sector_x, sector_y)
		entry = data_archive.index.get(nav)
		if entry is None:
			raise ValueError(f"{data_archive.source} Data.pk2 has no {nav}")
		game_path = f"{NAVMESH_FOLDER}/{PurePosixPath(nav).name}"
		stored = patch_nvm_objects(sro_pk2.payload(data_archive.data, entry), remap)
		if variant.exists(game_path) and variant.read(game_path) == stored:
			continue
		variant.write(game_path, stored)
		copied.append(game_path)
	return copied


# ================
# merge_object_catalog_remap
#
# The current object.ifo with the later rows added, and the remap of
# the used ids it could not keep. A later row fills an id the current
# catalogue lacks or holds as a placeholder. A used id both catalogues
# define differently moves past every existing id, and the caller
# patches the copied placements to match; an unused conflicted id
# keeps the current row, as every catalogue merge keeps the native row.
# ================
def merge_object_catalog_remap(current_raw, later_raw, used_ids):
	current_head, current_rows = variant_files.catalog_lines(current_raw)
	_, later_rows = variant_files.catalog_lines(later_raw)
	current = tables.object_catalog(current_raw)
	later = tables.object_catalog(later_raw)
	merged, remap = dict(current_rows), {}
	for key, row in later_rows.items():
		if key not in current_rows or tables.object_placeholder(current[key]):
			merged[key] = row
	next_id = max(list(current_rows) + list(later_rows) + [0]) + 1
	for key in sorted(used_ids):
		if key in current and key in later and current[key] != later[key] and not tables.object_placeholder(current[key]):
			merged[next_id] = variant_files.with_id(later_rows[key], next_id)
			remap[key] = next_id
			next_id += 1
	return variant_files.format_catalog(current_head[0], merged).encode("cp949"), remap


# ================
# region_sectors
# ================
def region_sectors(region_ids):
	return sorted({(region & SECTOR_MASK, (region >> SECTOR_BITS) & SECTOR_MASK) for region in region_ids})


# ================
# sector_terrain
#
# Each sector's terrain files from the later Map.pk2, and the tile and
# object ids they use. A sector the archive never built refuses, or with
# skip_unbuilt is skipped and logged (never fabricated). Returns (built
# sectors, {archive path: bytes}, tile ids, object ids).
# ================
def sector_terrain(map_archive, sectors, label, skip_unbuilt):
	map_data, map_index = map_archive.data, map_archive.index
	built, terrain, used_tiles, used_objects = [], {}, set(), set()
	for sector_x, sector_y in sectors:
		paths = [f"{sector_y}/{sector_x}{extension}" for extension in tables.MAP_EXTENSIONS]
		absent = [path for path in paths if path not in map_index]
		if absent and not skip_unbuilt:
			raise ValueError(f"{map_archive.source} Map.pk2 has no {absent[0]}")
		if absent:
			tables.log(f"{label} map: sector {sector_x}/{sector_y} has no terrain in the {map_archive.source} Map.pk2 and is skipped")
			continue
		built.append((sector_x, sector_y))
		terrain.update({path: sro_pk2.payload(map_data, map_index[path]) for path in paths})
		used_tiles |= tables.terrain_tile_ids(terrain[f"{sector_y}/{sector_x}.m"])
		used_objects |= o2_object_ids(terrain[f"{sector_y}/{sector_x}.o2"])
	return built, terrain, used_tiles, used_objects


# ================
# copy_tile
#
# One tile texture of the later Map.pk2 into the variant. A texture the
# tree already holds with other bytes (native or an earlier import's)
# stands, as in the Alexandria build, and is reported as a clash.
# Returns the entries for the copied list.
# ================
def copy_tile(variant, map_archive, tile):
	map_data, map_index = map_archive.data, map_archive.index
	name = tile[1].replace("\\", "/")
	entry = map_index.get("tile2d/" + name.lower())
	if entry is None:
		entry = map_index.get("tile2d/" + tile[0].replace("\\", "/").lower() + "/" + name.lower())
	if entry is None:
		raise ValueError(f"{map_archive.source} Map.pk2 has no tile texture {name}")
	game_path = f"{TILE_FOLDER}/{name}"
	stored = sro_pk2.payload(map_data, entry)
	if not variant.exists(game_path):
		variant.write(game_path, stored)
		return [game_path]
	if variant.read(game_path) == stored:
		return []
	return [CLASH + game_path]


# ================
# copy_tiles
#
# The textures of the used tiles whose merged catalogue row is the later
# one; catalog is (later tile catalogue, tile remap).
# ================
def copy_tiles(variant, map_archive, used_tiles, catalog, label):
	later_tiles, tile_remap = catalog
	current_tiles = tables.tile_catalog(variant.read(TILE_CATALOG))
	copied = []
	for tile_id in sorted(used_tiles):
		if tile_id not in later_tiles:
			raise ValueError(f"{label} terrain paints tile id {tile_id} missing from tile2d.ifo")
		if current_tiles.get(tile_remap.get(tile_id, tile_id)) == later_tiles[tile_id]:
			copied += copy_tile(variant, map_archive, later_tiles[tile_id])
	return copied


# ================
# patched_terrain
#
# One terrain file with its tile ids (.m) or object ids (.o2) remapped.
# ================
def patched_terrain(archive_path, stored, tile_remap, object_remap):
	extension = PurePosixPath(archive_path).suffix
	if extension == TERRAIN_EXTENSION:
		return variant_files.remap_terrain(stored, tile_remap)
	if extension == PLACEMENT_EXTENSION:
		return patch_o2_objects(stored, object_remap)
	return stored


# ================
# stage_map
#
# The map over the variant's current catalogues: tile and object
# catalogues merged, terrain with its tile ids remapped, placements with
# their object ids. Returns {"sectors", "tileRemap", "objectRemap",
# "usedObjects", "copied"}.
# ================
def stage_map(variant, map_archive, sectors, label, skip_unbuilt=False):
	map_data, map_index = map_archive.data, map_archive.index
	sectors, terrain, used_tiles, used_objects = sector_terrain(map_archive, sectors, label, skip_unbuilt)
	if "tile2d.ifo" not in map_index or "object.ifo" not in map_index:
		raise ValueError(f"{map_archive.source} Map.pk2 lacks tile2d.ifo or object.ifo")
	later_tile_raw = sro_pk2.payload(map_data, map_index["tile2d.ifo"])
	tiles_merged, tile_remap = variant_files.merge_tile_catalog(variant.read(TILE_CATALOG), later_tile_raw, used_tiles)
	variant.write(TILE_CATALOG, tiles_merged)
	objects_merged, object_remap = merge_object_catalog_remap(
		variant.read(OBJECT_CATALOG), sro_pk2.payload(map_data, map_index["object.ifo"]), used_objects)
	variant.write(OBJECT_CATALOG, objects_merged)
	copied = copy_tiles(variant, map_archive, used_tiles, (tables.tile_catalog(later_tile_raw), tile_remap), label)
	for archive_path, stored in terrain.items():
		variant.write(f"{MAP_ARCHIVE}/{archive_path}", patched_terrain(archive_path, stored, tile_remap, object_remap))
		copied.append(f"{MAP_ARCHIVE}/{archive_path}")
	return {"sectors": sectors, "tileRemap": tile_remap, "objectRemap": object_remap,
		"usedObjects": used_objects, "copied": copied}


# ================
# object_seeds
#
# The models the placements name, through the merged object catalogue:
# closure seeds. A placement id the catalogue lacks refuses.
# ================
def object_seeds(variant, terrain, label):
	merged_objects = tables.object_catalog(variant.read(OBJECT_CATALOG))
	final_ids = {terrain["objectRemap"].get(object_id, object_id) for object_id in terrain["usedObjects"]}
	if not final_ids <= set(merged_objects):
		raise ValueError(f"{label} placements use object ids the merged catalogue lacks")
	return {merged_objects[object_id][1] for object_id in final_ids}


# ================
# enable_mapinfo
# ================
def enable_mapinfo(variant, sectors):
	variant.write(MAPINFO, variant_files.enable_regions(variant.read(MAPINFO), sectors))


# ================
# owned_files
#
# The files the marker owns: the previous build's and this one's, less
# the clashes and the dropped entries.
# ================
def owned_files(prior, copied, dropped=frozenset()):
	return sorted({entry for entry in set(prior.get("files", [])) | set(copied)
		if not entry.startswith(CLASH) and entry not in dropped})


# ================
# clashes
# ================
def clashes(copied):
	return sorted(entry[len(CLASH):] for entry in copied if entry.startswith(CLASH))
