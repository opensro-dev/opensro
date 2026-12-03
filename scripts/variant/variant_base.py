"""
===========================================================================

variant_base.py - the variant's first step: the native tree linked in, the city laid over it

PORT-ONLY, NOT NATIVE. The base step links the native folders into the
variant, merges the map catalogs, lays the stage 1 import's map and data
over them, and adds the VSRO files the native tree lacks. Its summary
carries the counts and the tile remap the variant manifest is written
from. A step module of its own (#4251), so its key is its own code.

===========================================================================
"""
from variant.variant_files import (
	enable_regions, lay_missing_files, link_tree, log, merge_object_catalog, merge_tile_catalog, remap_terrain
)
from core import game_tree
from variant import variant_reuse
from vsro import import_vsro_alexandria as stage1

# The native extraction's folders, by what the step does with each: the
# map and data folders are linked and then laid over, the rest only linked.
MAP_FOLDER = "Map_extracted"
DATA_FOLDER = "Data_extracted"
PARTICLES_FOLDER = "Particles_extracted"
LINKED_FOLDERS = ("Media_extracted", PARTICLES_FOLDER, "Music_mp3")
NATIVE_FOLDERS = LINKED_FOLDERS + (MAP_FOLDER, DATA_FOLDER)
# The two merged catalogs, by the names stage 1 imports them under.
TILE_CATALOG, OBJECT_CATALOG = stage1.CATALOGS
# The stage 1 import's own folders, and the archives the missing files
# come from.
IMPORTED_MAP = "Map"
IMPORTED_DATA = "Data"
VSRO_DATA_ARCHIVE = "Data"
VSRO_PARTICLES_ARCHIVE = "Particles"
# A terrain file carries tile ids, which the merged catalog renumbers.
TERRAIN_SUFFIX = ".m"
# The archives the base step lays into, by game path.
MAP = "Map"
DATA = "Data"
MAPINFO = f"{DATA}/navmesh/mapinfo.mfo"
# Tile textures both clients ship under one name: the native file stays,
# and a different VSRO one is reported, not laid over it.
TILE_TEXTURE_PREFIX = "tile2d/"
# The navmesh comes from the stage 1 import, never from the VSRO archive.
NAVMESH_PREFIX = "navmesh/"
NAVMESH_PATTERN = "*.nvm"
# What lay_map_file did with one imported map file.
LAID = "laid"
CLASHED = "clashed"
SKIPPED = "skipped"


# ================
# build_base
#
# The fold's first step: the native folders linked in, the map catalogs
# merged, the imported map and data laid over them. Its summary carries
# the counts and the tile remap the manifest is written from.
# ================
def build_base(vsro_root, native, imported, out, regions, stage_manifest):
	linked = link_native_folders(native, out)
	with game_tree.variant_tree(native, out) as variant:
		remap, map_added, clashes = lay_map(variant, imported, stage_manifest)
		data_added, particles_added = lay_data(vsro_root, variant, imported, regions)
	return {
		"linked": linked,
		"tileRemap": {str(k): v for k, v in sorted(remap.items())},
		"tileTextureClashes": clashes,
		"mapFilesAdded": map_added,
		"dataFilesAdded": data_added,
		"particleFilesAdded": particles_added,
	}


# ================
# link_native_folders
#
# Every native folder laid into the variant, a file kept from the last
# build taken back where it still matches (variant_reuse.py). Returns
# the files linked, by folder.
# ================
def link_native_folders(native, out):
	missing = [folder for folder in NATIVE_FOLDERS if not (native / folder).is_dir()]
	if missing:
		raise SystemExit(f"{native / missing[0]} is missing; run pnpm assets prepare for the v1.150 client first")
	linked = {}
	for folder in NATIVE_FOLDERS:
		reuse = variant_reuse.reuse_root(out.parent) / out.name / folder
		linked[folder] = link_tree(native / folder, out / folder, reuse)
		log(f"{folder}: {linked[folder]} files linked")
	return linked


# ================
# lay_map
#
# The merged tile and object catalogs, then the imported regions with
# their terrain renumbered to the merged tile ids, and the tile textures
# the native tree lacks. Returns the tile remap, how many map files were
# added, and the tile textures the two clients ship differently.
# ================
def lay_map(variant, imported, stage_manifest):
	imported_map = imported / IMPORTED_MAP
	tiles, remap = merge_tile_catalog(
		variant.native.read(f"{MAP}/{TILE_CATALOG}"),
		(imported_map / TILE_CATALOG).read_bytes(),
		set(stage_manifest["tileIds"])
	)
	objects = merge_object_catalog(
		variant.native.read(f"{MAP}/{OBJECT_CATALOG}"), (imported_map / OBJECT_CATALOG).read_bytes()
	)
	variant.write(f"{MAP}/{TILE_CATALOG}", tiles)
	variant.write(f"{MAP}/{OBJECT_CATALOG}", objects)

	outcomes = [lay_map_file(source, imported_map, variant, remap) for source in sorted(imported_map.rglob("*"))]
	added = sum(1 for outcome, _ in outcomes if outcome == LAID)
	clashes = [relative for outcome, relative in outcomes if outcome == CLASHED]
	return remap, added, clashes


# ================
# lay_map_file
#
# One file of the imported map: laid into the variant (its terrain
# renumbered), or left out because it is a catalog, a folder, or a tile
# texture the native tree already ships. Returns (outcome, relative
# path); a kept tile texture that differs from the VSRO one is CLASHED.
# ================
def lay_map_file(source, imported_map, variant, remap):
	relative = source.relative_to(imported_map).as_posix()
	if not source.is_file() or source.name in stage1.CATALOGS:
		return SKIPPED, relative
	target = f"{MAP}/{relative}"
	stored = source.read_bytes()
	if relative.endswith(TERRAIN_SUFFIX):
		stored = remap_terrain(stored, remap)
	if not (variant.exists(target) and relative.startswith(TILE_TEXTURE_PREFIX)):
		variant.write(target, stored)
		return LAID, relative
	return (CLASHED if variant.read(target) != stored else SKIPPED), relative


# ================
# lay_data
#
# Every VSRO data and particle file the native tree lacks (the city's
# effect programs, alex_*.efp, and what they use), the imported navmesh,
# and the native mapinfo with the city's regions enabled. Returns how
# many data and particle files were added.
# ================
def lay_data(vsro_root, variant, imported, regions):
	data_added = len(lay_missing_files(variant, vsro_root, VSRO_DATA_ARCHIVE, (NAVMESH_PREFIX,), native_only=True))
	particles_added = len(lay_missing_files(variant, vsro_root, VSRO_PARTICLES_ARCHIVE, native_only=True))
	imported_data = imported / IMPORTED_DATA
	for source in sorted(imported_data.rglob(NAVMESH_PATTERN)):
		variant.write(f"{DATA}/{source.relative_to(imported_data).as_posix()}", source.read_bytes())
	variant.write(MAPINFO, enable_regions(variant.native.read(MAPINFO), regions))
	return data_added, particles_added
