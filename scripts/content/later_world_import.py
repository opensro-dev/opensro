"""
===========================================================================

later_world_import.py - the shared engine of the later-world imports.

jupiter_import and god_import are two skins of one import: admit a
pinned population export, convert the later kinds its nests name into
a character shard of their own, merge their skills, names and effects,
and merge their regions' terrain, navmesh, names and Data files into
the variant on the Alexandria catalog machinery. What differs is the
worlds' shape - admission windows, population files, the summary each
build reports - and that lives in each module's WorldImport spec and
its small shape functions. Everything mechanical lives here, once;
the population export's read, projection and stage selection live in
later_world_population, the one owner of that file's shape.

A switch off must leave the native tree behind. The variant root is
NOT re-extracted between builds: build_variant links the native tree
into the same extracted root and only fills gaps, so what a build
writes stays until another build rewrites it. The marker each import
writes is therefore the reap's enrolment: the monster pass's owned
rows and files, and the region merge's (files written, availability
sectors, region ids, zone-name prefixes; the particle files the
merged models name are enrolled with the Data files). The tile and object
catalogs need no enrolment: the Alexandria stage rebuilds both from
the native bytes on every build before any later-world merge runs,
so a build with a switch off leaves native catalogs behind on its
own. Both imports are port-only, not native.

Four worlds ride this engine (#3326). jupiter and god are driven by
their population exports end to end (add_world). muhan (waves name
kinds by level, not by nest) and hunting2 (the client's own npcpos
placements; it postdates the shard backup) drive their own monster
passes and take the shared region merge and reap through
merge_world, reap_monsters and reap_world, so the off path above is
decided once for all four. skytemple_import and arabia_import are
the other family: they merge catalogues over the variant's current
ones inside build_alexandria_variant and share their machinery
through skytemple_import; they take no WorldImport spec.

===========================================================================
"""
from core import build_progress
import contextlib
import json
import mmap
from dataclasses import dataclass
from pathlib import Path
from typing import Callable


from content import later_sectors
from content import alexandria_npcs as characters
from content.alexandria_map_tables import (
	append_rows, later_text_row, later_zone_rows, native_text_row, table_text,
)
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from content import later_world_population
# The monster staging half of the engine lives in later_world_staging;
# the names stay reachable here, where every importer looks for them.
from content.later_world_staging import allocation_codes, fill_layer_english, later_object_text, stage_kinds
from core import sro_pk2
from content import later_tables
from core import pin_file
from content import skytemple_import as sky
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import trees_overlap
from variant import variant_files
from core import build_env

# The English cell of a staged textdataname row, in the v1.150 layout
# (alexandria_map_tables.native_text_row).

# The v1.696 archives a region merge reads. Particles carries the effect
# programs the merged models name (particle_closure); every caller pins
# this set before merge_world reads it.
MERGE_ARCHIVES = ("Map", "Media", "Data", "Particles")
# The merged Data files that seed the particle closure: the models and
# compound objects, the files whose particle sets name effect programs.
PARTICLE_SEED_EXTENSIONS = (".bsr", ".cpd")
# The archives a merge lays files in.
DATA = "Data"
MEDIA = "Media"
# The Data archive's folded game-path prefix: a region record's Data
# entries start with it.
DATA_PREFIX = "data/"
# A region id with this bit set is a dungeon region (a named interior):
# no sector terrain, its own authored nav data.
DUNGEON_REGION = 0x8000
# The Data archive's navmesh folder (laid per sector, never by the Data
# pass's every-missing-file copy) and an interior's nav data in it.
NAVMESH_PREFIX = "navmesh/"
LOCAL_NAVMESH = "navmesh/ainavdata_{region}.dat"
# A sector's minimap tile in the Media archive.
MINIMAP_TILE = "minimap/{x}x{y}.ddj"
# The Map archive's catalogues and ground-texture folder, as its index
# names them.
TILE_CATALOG_ENTRY = "tile2d.ifo"
OBJECT_CATALOG_ENTRY = "object.ifo"
TILE_ENTRY_FOLDER = "tile2d/"
# The region code and zone name tables a merge joins rows to.
REGION_TABLES = ("regioncode.txt", "textzonename.txt")
CHAT_TABLE = "npcchat.txt"
# Where the population exports come from, for the refusal below.
EXPORT_ORIGIN = ("the maintainers' extraction from an ISRO-R shard backup "
	"(research/investigations/later-sources-3247); it is not in the repository "
	"or a public clone")


# ================
# missing_export
#
# The one refusal for a later-world import switched on without its
# population export. The exports are operator data, never committed and
# never defaulted, so a contributor's build stops here, before any
# archive is read, with the variable to set and the switch that builds
# without it - not deep in the import on a path that does not exist.
# ================
def missing_export(flag, env, what):
	return SystemExit(
		f"{flag} is on, but {env} is not set. {flag} needs {what}, {EXPORT_ORIGIN}. "
		f"Set {env} to it, or turn {flag} off in apps/server/config/shard-settings.json "
		f"to build the variant without it.")


# ================
# WorldImport
#
# One later world's import spec: the names it reads and writes, the
# export worlds it requires, and the shape functions that are truly
# its own (which groups its nests claim, what admits a kind, which
# population files it writes, what its summary reports, which regions
# it covers). Frozen: a spec is a fact about the world, not state.
#
# A world whose population the nest export drives fills every field
# (jupiter, god). A world whose kinds no nest export names drives
# its own monster pass on the same merge and reap (muhan's waves,
# hunting2's client placements): its export-driving fields stay
# empty, and add_monsters / add_world refuse such a spec by name -
# merge_world, reap_monsters and reap_world are its entry points.
# ================
@dataclass(frozen=True)
class WorldImport:
	label: str
	flag: str
	root_env: str
	character_shard: str
	skill_shard: str
	marker: str
	pin_file: Path
	pin_sentence: str
	region_label: str
	population_files: tuple
	requires: str | None = None
	source_env: str = ""
	population_name: str = ""
	source_sha256: str = ""
	worlds_required: tuple = ()
	info_prefixes: tuple = ()
	claim_groups: Callable = None
	admit: Callable = None
	build_populations: Callable = None
	summarize_populations: Callable = None
	regions_of: Callable = None
	# A claimed kind another layer may already have staged is placed on
	# its standing row, never staged twice (one codename, one row).
	# Off, stage_kinds refuses such a kind by name.
	place_standing: bool = False


#============================================================================
# Flags and pins
#============================================================================


# ================
# client_root
#
# The v1.696 client folder an import reads: the caller's, else the root
# environment variable's. An empty or unset value refuses. Not
# Path("") tested by str(): that is ".", the working directory, which
# then fails the pin check with a misleading archive message.
# ================
def client_root(given, root_env, env=None):
	named = str(given or "").strip() or build_env.setting(root_env, env)
	if not named:
		raise SystemExit(f"Pass the v1.696 client folder or set {root_env}.")
	return Path(named)


# ================
# require_pin
#
# The v1.696 archives against their pins, before any of them is read:
# a missing or changed archive fails the build. A process verifies
# each archive once. The pins are spec.pin_file's (pin_file.archive_pins,
# where a test stands its own in).
# ================
def require_pin(spec, root, names):
	client = pin_file.PinnedClient(spec.pin_file, "--v1696-root must be the pinned v1.696 client folder", spec.pin_sentence)
	pin_file.require_pinned_archives(client, root, names)


# ================
# require_pairing
#
# A world whose kinds join another import's template refuses its own
# switch without that import's, before anything is read - the same
# refusal the server makes at load.
# ================
def require_pairing(spec, env=None):
	if spec.requires and not build_env.switch(spec.requires, env):
		raise ValueError(f"{spec.flag} requires {spec.requires} (its population and drops)")



#============================================================================
# The monster import
#============================================================================


# npcchat.txt: service, codename, base speech, quest speech.
CHAT_COLUMNS = 4


# ================
# merge_layer_chat
#
# The npcchat rows the later client authors for a layer's staged kinds,
# added where the tree has none; returns the codes this build owns. A
# code the tree already talks for keeps its row and stays unowned, so
# the off reap never strips a native or earlier-layer row. read is the
# later client's later_tables.Archive.
# ================
def merge_layer_chat(read, variant, codes, prior_codes):
	game_path = variant_tables.text_path(CHAT_TABLE)
	owned_before = set(prior_codes)
	kept = [row for row in tables.table_rows(variant.read(game_path)) if not (len(row) > 1 and row[1] in owned_before)]
	current = {row[1] for row in kept if len(row) > 1}
	later = [row[:CHAT_COLUMNS] for row in read.rows(CHAT_TABLE)
		if len(row) >= CHAT_COLUMNS and row[0] == "1" and row[1] in codes]
	added = [row for row in later if row[1] not in current]
	variant.write(game_path, cap110.encode_rows(kept + added))
	return sorted(row[1] for row in added)


# ================
# reap_layer_chat
#
# The off half of merge_layer_chat: the chat rows a previous build
# owned leave the table. No archive is read.
# ================
def reap_layer_chat(variant, prior_codes):
	owned = set(prior_codes)
	if owned:
		sky.keep_rows(variant, CHAT_TABLE, lambda row: not (len(row) > 1 and row[1] in owned))


# ================
# reap_monsters
#
# The monster half of a switch off: the previous build's enrolled
# rows leave the shared tables, and every file the import owns is
# removed. The marker goes last - it is the enrolment both reaps
# read.
# ================
def reap_monsters(spec, variant, prior):
	if prior:
		reap_layer_chat(variant, prior.get("chatCodes", []))
		effects.reap_later_effects(variant, prior)
		sky.strip_symbols(variant, set(prior.get("nameSymbols", [])))
	for _group, filename in spec.population_files:
		variant_tables.remove_file(variant, filename)
	variant_tables.remove_shard(variant, sky.CHARACTER_INDEX, spec.character_shard)
	variant_tables.remove_shard(variant, sky.SKILL_INDEX, spec.skill_shard)
	(variant.root / spec.marker).unlink(missing_ok=True)


# ================
# open_variant
#
# The variant tree a world import works on, refused when the variant's
# folder and the native extraction overlap.
# ================
def open_variant(label, native, out):
	native, out = Path(native).resolve(), Path(out).resolve()
	if trees_overlap(native, out):
		raise ValueError(f"{label} overlay must be separate from native extraction")
	return game_tree.variant_tree(native, out)


# ================
# add_monsters
#
# enabled and sub_enabled are the import module's own flag reads (a
# sub-flag pairing refusal, where the world has one, is the module's
# before it delegates). Off, only the enrolled outputs are reaped and
# no archive is read.
# ================
def add_monsters(spec, v1696_root, variant, source_root, enabled, sub_enabled):
	marker = variant.root / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	if not enabled:
		reap_monsters(spec, variant, prior)
		return {"enabled": False}
	if spec.claim_groups is None:
		raise ValueError(f"{spec.label} import drives its own monster pass; add_monsters does not serve it")
	require_pairing(spec)
	if not v1696_root:
		raise SystemExit(f"Pass the v1.696 client folder or set {spec.root_env}.")
	require_pin(spec, v1696_root, ("Media",))
	source_root = source_root or build_env.path_setting(spec.source_env)
	if not source_root:
		raise missing_export(spec.flag, spec.source_env, "its population export folder")
	source_root = Path(source_root)
	export = later_world_population.read_population(spec, source_root)
	# The export's nests also place the worlds' NPCs (believers, commerce
	# and garrison rows, all level 0): roster content, not monsters.
	# They stay out of every population for the NPC slice to place.
	npc_rows = sum(1 for row in export["rows"] if row["Codename"].startswith("NPC_"))
	rows = [row for row in export["rows"] if not row["Codename"].startswith("NPC_")]
	claimed = spec.claim_groups(rows, sub_enabled)
	with open(Path(v1696_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		read = later_tables.Archive.media(media, tables.archive_index(media))
		refs = claimed_refs(spec, later_tables.characters(read), claimed)
		staged = stage_kinds(spec.label, read, later_world_population.staged_refs(spec, variant, refs), variant, prior,
			spec.character_shard, spec.skill_shard,
			lambda code: code.startswith(spec.info_prefixes))
	populations = spec.build_populations(rows, sub_enabled)
	write_populations(spec, variant, populations)
	summary = {"enabled": True, "npcRows": npc_rows,
		"characters": staged["characters"], "skills": staged["skills"],
		**spec.summarize_populations(populations, rows, claimed, refs, sub_enabled),
		"animationBases": staged["animationBases"], "effectBases": staged["effectBases"], "characterInfo": staged["characterInfo"], "nameSymbols": staged["nameSymbols"],
		"sourcePopulationSha256": spec.source_sha256,
		"populationFileSha256": sro_pk2.digest((source_root / spec.population_name).read_bytes())}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# claimed_refs
#
# The claimed kinds the spec admits, converted to the v1.150 layout. A
# claim the later client has no row for, or a family nest naming a kind
# the spec does not admit, refuses.
# ================
def claimed_refs(spec, later, claimed):
	claims = {}
	for family, codes in claimed.items():
		for code in codes:
			claims.setdefault(code, []).append(family)
	refs = {}
	for code in sorted(claims):
		if code not in later:
			raise ValueError("claimed monster has no v1.696 character row: " + code)
		if spec.admit(code, later[code], claims[code]):
			refs[code] = characters.convert_character(later[code])
	for family, codes in claimed.items():
		missing = sorted(codes - set(refs))
		if missing:
			raise ValueError(f"{spec.label} {family} nests name unadmitted monsters: {missing}")
	return refs


# ================
# write_populations
#
# One population file per group the spec names; a group this build did
# not populate loses its file.
# ================
def write_populations(spec, variant, populations):
	for group, filename in spec.population_files:
		if group not in populations:
			variant_tables.remove_file(variant, filename)
			continue
		variant.write(variant_tables.text_path(filename), (json.dumps(populations[group]) + "\n").encode())


#============================================================================
# Kind staging, shared by every later-world monster pass
#============================================================================


# The variant-side merge (port-only, not native). The tile and object
# catalog machinery it remaps onto lives in build_alexandria_variant
# (the Alexandria merge owns it) and is imported lazily; the name-table
# helpers are alexandria_map_tables'. The population is add_monsters.
#============================================================================


# ================
# merge_region_tables_record
#
# The native regioncode.txt and textzonename.txt with one world's
# regions' rows from the v1.696 tables: a region code replaces the
# native placeholder of its id, and each region's zone names join by
# id and by code prefix, as the Alexandria map merge does. The code
# prefixes ride along for the reap, which must find the zone rows
# again in a tree it did not merge. later is {file name: bytes}, each
# table's shard index with its shards (Archive.snapshot).
# ================
def merge_region_tables_record(native, later, region_ids):
	id_strings = {str(region_id) for region_id in region_ids}
	native_regions = {row[1]: row for row in tables.table_rows(native["regioncode.txt"]) if len(row) >= 4}
	source = later_tables.Archive.of(later)
	code_rows = [
		row for row in source.rows("regioncode.txt")
		if len(row) >= 4 and row[1] in id_strings and row[2] != "xxx"
		and native_regions.get(row[1], [0, 0, "xxx"])[2] == "xxx"
	]
	replaced = {row[1] for row in code_rows}
	kept = [
		row for row in tables.table_rows(native["regioncode.txt"]) if len(row) < 2 or row[1] not in replaced
	]
	regioncode = (
		append_rows(b"\xff\xfe" + table_text(kept).encode("utf-16-le"), code_rows)
		if replaced else append_rows(native["regioncode.txt"], code_rows)
	)
	prefixes = tuple(sorted({row[2] + "_" for row in code_rows}))
	native_zone_keys = {row[1] for row in tables.table_rows(native["textzonename.txt"]) if len(row) > 1}
	zone_rows = [
		native_text_row(row) for row in later_zone_rows(source)
		if len(row) >= 10 and (row[1] in id_strings or row[1].startswith(prefixes))
		and row[1] not in native_zone_keys
	]
	return {
		"regioncode.txt": regioncode,
		"textzonename.txt": append_rows(native["textzonename.txt"], zone_rows)
	}, {"regionCodes": len(code_rows), "zoneNames": len(zone_rows)}, prefixes


# ================
# merge_region_tables
# ================
def merge_region_tables(native, later, region_ids):
	"""merge_region_tables_record without the reap's prefixes (hunting2's shape)."""
	merged, summary, _prefixes = merge_region_tables_record(native, later, region_ids)
	return merged, summary


# ================
# add_world
#
# An export-driven world's whole import: the pairing and pin checks,
# the pinned population export, the regions it covers, and the merge
# itself (merge_world). A spec with no export-driving shape refuses
# here: that world drives its own monster pass (see WorldImport).
# ================
def add_world(spec, variant, v1696_root, source_root, sub_enabled):
	if spec.regions_of is None:
		raise ValueError(f"{spec.label} import drives its own monster pass; add_world does not serve it")
	require_pairing(spec)
	v1696_root = client_root(v1696_root, spec.root_env)
	source_root = source_root or build_env.setting(spec.source_env)
	if not source_root:
		raise missing_export(spec.flag, spec.source_env, "its population export folder")
	require_pin(spec, v1696_root, MERGE_ARCHIVES)
	export = later_world_population.read_population(spec, source_root)
	regions = spec.regions_of(export, sub_enabled)
	return merge_world(spec, variant, v1696_root, regions,
		lambda: add_monsters(spec, v1696_root, variant, source_root, True, sub_enabled))


# ================
# merge_world
#
# One world's variant-side merge over a resolved region set: the
# regions' terrain remapped onto the merged tile catalog, their
# navmesh and availability bits, every Data file the variant lacks and
# the particle closure of its models, the regions' minimap tiles and
# names, and the monster population (build_monsters, the caller's own
# pass, run last).
#
# The variant root is reused across builds (see the header): the
# merge enrols what it writes in the marker's regionMerge record -
# every file it writes, as a folded game path (unioned with the
# previous build's record, so a file an earlier build wrote and this
# one merely kept is still enrolled), the availability sectors, the
# region ids and the zone prefixes. The two catalogs are not enrolled:
# the Alexandria stage rebuilds tile2d.ifo and object.ifo from the
# native bytes on every build before this merge runs. The availability
# bits and the two name tables are undone from the record itself
# (reap_regions).
# ================
def merge_world(spec, variant, v1696_root, regions, build_monsters):
	v1696_root = Path(v1696_root)
	# Each pass is a named, timed phase: r204l spent minutes here with no
	# line printed (#4337, blind spot B3).
	phases = build_progress.Phases(f"{spec.label} merge")
	# The temple sets' named interiors are dungeon regions: no sector
	# terrain exists for them - their geometry is the DOF tree the Data
	# pass below copies, published into the client's dungeon catalogue by
	# its own slice. Only outdoor regions take sector files; the
	# interiors take their authored nav data.
	local_regions = [region_id for region_id in regions if region_id & DUNGEON_REGION]
	sectors = [tables.region_xy(region_id) for region_id in regions if not region_id & DUNGEON_REGION]
	marker = variant.root / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	prior_record = prior.get("regionMerge") or {}
	written = set(prior_record.get("files", []))

	phases.enter("map")
	# Map: the regions' files, their terrain remapped onto the catalog
	# the Alexandria merge left, and the ground textures they paint.
	map_summary = merge_map(spec, variant, v1696_root, sectors)
	written |= map_summary["written"]

	phases.enter("data")
	# Data: every file the variant lacks (the regions' objects and the
	# monsters' models), the regions' navmesh, their availability.
	data_added = variant_files.lay_missing_files(variant, v1696_root, DATA, (NAVMESH_PREFIX,))
	written |= {fold(game_path) for game_path in data_added}
	navmesh = merge_navmesh(spec, variant, v1696_root, (sectors, local_regions))
	written |= set(navmesh)
	phases.enter("availability")
	variant.write(later_sectors.MAPINFO, variant_files.enable_regions(variant.read(later_sectors.MAPINFO), sectors))

	phases.enter("particles")
	# Particles: the effect programs the merged models name, and what
	# those programs use. The Data pass above copies the models alone.
	particles = particle_closure(variant, v1696_root, written)
	written |= set(particles["added"])

	phases.enter("media")
	# Media: the regions' minimap tiles and their code and zone rows.
	minimaps, later_files = merge_media(variant, v1696_root, sectors)
	written |= set(minimaps)
	current_tables = {name: variant.read(variant_tables.text_path(name)) for name in REGION_TABLES}
	merged_tables, table_summary, prefixes = merge_region_tables_record(current_tables, later_files, regions)
	for name, content in merged_tables.items():
		variant.write(variant_tables.text_path(name), content)

	phases.enter("monsters")
	monsters = build_monsters()
	phases.done()
	record = {
		"files": sorted(written),
		"sectors": sorted({tuple(sector) for sector in prior_record.get("sectors", [])} | set(sectors)),
		"regions": sorted({int(region) for region in prior_record.get("regions", [])} | set(regions)),
		"prefixes": sorted(set(prior_record.get("prefixes", [])) | set(prefixes)),
	}
	enrolled = cap110.read_json(marker)
	enrolled["regionMerge"] = record
	write_atomically(marker, (json.dumps(enrolled, indent=2) + "\n").encode())
	return {
		"enabled": True, "regions": len(regions), "localRegions": len(local_regions),
		"mapFilesAdded": map_summary["files"], "tileTexturesAdded": map_summary["textures"],
		"mapFilesMissing": sorted(map_summary["missing"]),
		"dataFilesAdded": len(data_added), "navmeshAdded": len(navmesh), "minimapTiles": len(minimaps),
		"particleFilesAdded": len(particles["added"]), "particleGaps": particles["gaps"],
		**table_summary, "monsters": monsters
	}


# ================
# fold
#
# A game path as a region record enrols it: folded, so a rebuild that
# meets the same file in another case enrols it once.
# ================
def fold(game_path):
	return sro_pk2.fold_ascii(game_path)


# ================
# merge_map
#
# The Map half of merge_world over the opened v1.696 Map.pk2. Returns
# {"written": folded game paths, "files": map files laid, "textures":
# tile textures laid, "missing": archive paths the archive lacks}.
# ================
def merge_map(spec, variant, v1696_root, sectors):
	_path, handle, map_data = tables.open_archive(v1696_root, later_sectors.MAP_ARCHIVE)
	with handle, map_data:
		return merge_map_archive(spec, variant, (map_data, tables.archive_index(map_data)), sectors)


# ================
# sector_files
#
# The sectors' map files the archive holds ({archive path: bytes}), the
# tile ids their terrain paints, and the archive paths it lacks.
# ================
def sector_files(map_archive, sectors):
	map_data, map_index = map_archive
	terrains, missing = {}, []
	for archive_path in [path for sector_x, sector_y in sectors for path in tables.region_files(sector_x, sector_y)]:
		entry = map_index.get(archive_path)
		if entry is None:
			missing.append(archive_path)
			continue
		terrains[archive_path] = sro_pk2.payload(map_data, entry)
	tile_ids = set()
	for archive_path, stored in terrains.items():
		if archive_path.endswith(later_sectors.TERRAIN_EXTENSION):
			tile_ids |= tables.terrain_tile_ids(stored)
	return terrains, tile_ids, missing


# ================
# merge_map_archive
# ================
def merge_map_archive(spec, variant, map_archive, sectors):
	map_data, map_index = map_archive
	terrains, tile_ids, missing = sector_files(map_archive, sectors)
	missing_terrain = [path for path in missing if path.endswith(later_sectors.TERRAIN_EXTENSION)]
	if missing_terrain:
		raise SystemExit(f"Map.pk2 lacks terrain for {spec.region_label} regions: {missing_terrain}")
	tiles, remap = variant_files.merge_tile_catalog(variant.read(later_sectors.TILE_CATALOG),
		sro_pk2.payload(map_data, map_index[TILE_CATALOG_ENTRY]), tile_ids)
	objects = variant_files.merge_object_catalog(variant.read(later_sectors.OBJECT_CATALOG),
		sro_pk2.payload(map_data, map_index[OBJECT_CATALOG_ENTRY]))
	variant.write(later_sectors.TILE_CATALOG, tiles)
	variant.write(later_sectors.OBJECT_CATALOG, objects)
	written = set()
	for archive_path, stored in sorted(terrains.items()):
		if archive_path.endswith(later_sectors.TERRAIN_EXTENSION):
			stored = variant_files.remap_terrain(stored, remap)
		variant.write(f"{later_sectors.MAP_ARCHIVE}/{archive_path}", stored)
		written.add(fold(f"{later_sectors.MAP_ARCHIVE}/{archive_path}"))
	textures = lay_tile_textures(variant, map_archive, tile_ids, missing)
	written |= {fold(game_path) for game_path in textures}
	return {"written": written, "files": len(terrains), "textures": len(textures), "missing": missing}


# ================
# lay_tile_textures
#
# The ground textures the terrain paints that the variant lacks, laid
# from the archive; a texture the archive lacks joins missing. Returns
# the game paths laid.
# ================
def lay_tile_textures(variant, map_archive, tile_ids, missing):
	map_data, map_index = map_archive
	later_tiles = tables.tile_catalog(sro_pk2.payload(map_data, map_index[TILE_CATALOG_ENTRY]))
	laid = []
	for tile_id in sorted(tile_ids):
		name = later_tiles[tile_id][1].replace("\\", "/")
		entry = map_index.get(TILE_ENTRY_FOLDER + name.lower())
		game_path = f"{later_sectors.TILE_FOLDER}/{name}"
		if entry is None:
			missing.append(TILE_ENTRY_FOLDER + name)
			continue
		if variant.exists(game_path):
			continue
		variant.write(game_path, sro_pk2.payload(map_data, entry))
		laid.append(game_path)
	return laid


# ================
# merge_navmesh
#
# The outdoor sectors' navmesh and the interiors' authored nav data,
# laid from the v1.696 Data.pk2; a file it lacks refuses. Returns the
# folded game paths laid.
# ================
def merge_navmesh(spec, variant, v1696_root, regions):
	sectors, local_regions = regions
	navs = [tables.navmesh_path(sector_x, sector_y) for sector_x, sector_y in sectors]
	navs += [LOCAL_NAVMESH.format(region=region_id) for region_id in local_regions]
	_path, handle, data = tables.open_archive(v1696_root, DATA)
	with handle, data:
		data_index = tables.archive_index(data)
		return [lay_navmesh(spec, variant, (data, data_index), nav) for nav in navs]


# ================
# lay_navmesh
# ================
def lay_navmesh(spec, variant, data_archive, nav):
	data, data_index = data_archive
	entry = data_index.get(nav)
	if entry is None:
		raise SystemExit(f"Data.pk2 has no {nav}; the {spec.region_label} regions are incomplete")
	variant.write(f"{DATA}/{nav}", sro_pk2.payload(data, entry))
	return fold(f"{DATA}/{nav}")


# ================
# merge_media
#
# The Media half of merge_world: the sectors' minimap tiles the native
# client lacks, and the later region and zone tables (v1.696 keeps its
# zone names in shards the index names; they ride along so the merge
# reads the rows, not the index). Returns (folded game paths laid,
# {file name: bytes}).
# ================
def merge_media(variant, v1696_root, sectors):
	_path, handle, media = tables.open_archive(v1696_root, MEDIA)
	with handle, media:
		media_index = tables.archive_index(media)
		laid = [lay_minimap(variant, (media, media_index), sector) for sector in sectors]
		later_files = later_tables.Archive.media(media, media_index).snapshot(REGION_TABLES)
	return [game_path for game_path in laid if game_path], later_files


# ================
# lay_minimap
#
# One sector's minimap tile, where the archive has one and the native
# client does not; the folded game path laid, or None.
# ================
def lay_minimap(variant, media_archive, sector):
	media, media_index = media_archive
	name = MINIMAP_TILE.format(x=sector[0], y=sector[1])
	entry = media_index.get(name)
	game_path = f"{MEDIA}/{name}"
	if entry is None or variant.native.exists(game_path):
		return None
	variant.write(game_path, sro_pk2.payload(media, entry))
	return fold(game_path)


# ================
# particle_closure
#
# The particle half of a region merge. The Data pass copies every model
# the variant lacks, and those models' particle sets name effect
# programs (.efp) the Particles archive holds; the client's effect build
# refuses a model whose program it cannot resolve. So every model and
# compound object the merge has enrolled - this build's and earlier
# builds' alike, since a kept variant may hold models an older build
# merged without their effects - seeds the closure walk the Sky Temple
# and Arabia imports use, over the v1.696 Data and Particles archives.
#
# Later-client content ships with holes, so the walk tolerates them
# (the Arabia posture) and the summary names them; it never invents
# a missing file. Returns the files this build wrote, as folded game
# paths, and the gaps.
# ================
def particle_closure(variant, v1696_root, written, closure=None, archives=None):
	closure = closure or sky.copy_resource_closure
	archives = archives or closure_archives
	seeds = sorted(path[len(DATA_PREFIX):] for path in written
		if path.startswith(DATA_PREFIX) and path.endswith(PARTICLE_SEED_EXTENSIONS))
	if not seeds:
		return {"added": [], "gaps": {}}
	with archives(v1696_root) as opened:
		result = closure(seeds, opened, variant, tolerate_gaps=True)
	added = sorted(fold(game_path) for game_path in result["files"])
	gaps = {key: result[key] for key in ("missingEffects", "missingFiles", "unparsedFiles") if result.get(key)}
	return {"added": added, "gaps": gaps}


# ================
# closure_archives
#
# The v1.696 Data and Particles archives in the closure walk's shape
# ({name: (mmap, index)}), closed when the walk is done.
# ================
@contextlib.contextmanager
def closure_archives(v1696_root):
	opened = {name: tables.open_archive(v1696_root, name) for name in ("Data", "Particles")}
	try:
		yield {name: (data, tables.archive_index(data)) for name, (_, _, data) in opened.items()}
	finally:
		for _, handle, data in opened.values():
			data.close()
			handle.close()


# ================
# availability
#
# An availability file's bytes, checked for its signature; label names
# the file in the refusal.
# ================
def availability(raw, label):
	if raw[:len(variant_files.MFO_SIGNATURE)] != variant_files.MFO_SIGNATURE:
		raise ValueError(f"{label} is not a JMXVMFO availability file")
	return raw


# ================
# clear_availability
#
# The availability bits a merge set for sectors, cleared. A sector the
# native client already enables stays enabled: the merge set it again,
# it did not create it.
# ================
def clear_availability(variant, sectors):
	native_bits = availability(variant.native.read(later_sectors.MAPINFO), later_sectors.MAPINFO) if variant.native.exists(later_sectors.MAPINFO) else b""
	data = bytearray(availability(variant.read(later_sectors.MAPINFO), later_sectors.MAPINFO))
	for sector_x, sector_y in sectors:
		region_id = (sector_y << later_sectors.SECTOR_BITS) | sector_x
		at = variant_files.MFO_HEADER_BYTES + (region_id >> variant_files.MFO_BYTE_SHIFT)
		bit = variant_files.MFO_HIGH_BIT >> (region_id & variant_files.MFO_BIT_MASK)
		if native_bits and at < len(native_bits) and native_bits[at] & bit:
			continue
		data[at] &= ~bit
	variant.write(later_sectors.MAPINFO, bytes(data))


# ================
# reap_regions
#
# The region half of a switch off, from the marker's regionMerge
# record: the enrolled files leave (a path the native client holds
# takes the native bytes back), the availability bits the merge set
# are cleared, and the two name tables are rebuilt without the
# import's rows - the region ids' native placeholder rows restored from
# the native tables, the zone rows found by id and by the recorded code
# prefixes. A table the variant never wrote holds no import's rows.
# ================
def reap_regions(variant, record):
	for game_path in record.get("files", []):
		variant.drop(game_path)
	sectors = [tuple(sector) for sector in record.get("sectors", [])]
	if sectors and variant.laid_file(later_sectors.MAPINFO) is not None:
		clear_availability(variant, sectors)
	ids = {str(region_id) for region_id in record.get("regions", [])}
	if ids:
		restore_region_codes(variant, ids)
	strip_zone_names(variant, ids, tuple(record.get("prefixes", [])))


# ================
# restore_region_codes
#
# The region ids' rows leave regioncode.txt, and the native rows of
# those ids (their placeholders) come back.
# ================
def restore_region_codes(variant, ids):
	game_path = variant_tables.text_path(REGION_TABLES[0])
	if variant.laid_file(game_path) is None:
		return
	kept = [row for row in tables.table_rows(variant.read(game_path)) if len(row) < 2 or row[1] not in ids]
	kept_ids = {row[1] for row in kept if len(row) > 1}
	restored = [row for row in tables.table_rows(variant.native.read(game_path))
		if len(row) > 1 and row[1] in ids and row[1] not in kept_ids]
	variant.write(game_path, variant_tables.UTF16_MARK + table_text(kept + restored).encode("utf-16-le"))


# ================
# strip_zone_names
#
# The zone names the merge added - keyed by a region id or a recorded
# code prefix, and absent from the native table - leave.
# ================
def strip_zone_names(variant, ids, prefixes):
	game_path = variant_tables.text_path(REGION_TABLES[1])
	if variant.laid_file(game_path) is None:
		return
	native_keys = {row[1] for row in tables.table_rows(variant.native.read(game_path)) if len(row) > 1}
	kept = [row for row in tables.table_rows(variant.read(game_path))
		if not (len(row) > 1 and (row[1] in ids or row[1].startswith(prefixes)) and row[1] not in native_keys)]
	variant.write(game_path, variant_tables.UTF16_MARK + table_text(kept).encode("utf-16-le"))


# ================
# reap_world
#
# A switch off for the whole import: the region merge's enrolment is
# undone first (it reads the marker), then the monster pass's, which
# removes the marker itself. No archive is read.
# ================
def reap_world(spec, variant):
	marker = variant.root / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	record = prior.get("regionMerge")
	if record:
		reap_regions(variant, record)
	reap_monsters(spec, variant, prior)


#============================================================================
# Map-only worlds
#============================================================================


# ================
# map_world_enabled
# ================
def map_world_enabled(spec, env=None):
	"""True only when the world's switch names an on value; unset is native."""
	return build_env.switch(spec.flag, env)


# ================
# write_map_marker
#
# A map-only world's monster pass: it enrols the world in its marker,
# keeping the region record merge_world then extends and the off path
# reaps. build_kinds(prior), when the layer names NPC kinds of its own
# (later_npc_kinds), stages them and returns the marker keys the reap
# reads (characters, names, chat codes).
# ================
def write_map_marker(spec, variant, build_kinds=None):
	marker = variant.root / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	record = {key: value for key, value in prior.items() if key == "regionMerge"}
	record["enabled"] = True
	if build_kinds:
		record.update(build_kinds(prior))
	write_atomically(marker, (json.dumps(record, indent=2) + "\n").encode())
	return {"enabled": True, "characters": len(record.get("characters", {}))}


# ================
# add_map_world
#
# A world that is its map alone, with no population of its own (the
# Styria Clash arena, the Survival Arena's Colosseum): the import owns
# only its spec and the rule that finds its regions in the v1.696 Media
# tables (regions_of(rows_of), rows_of(name) the rows of one table).
# Off reaps what the marker enrolled and reads no archive; on pins the
# four archives before any read, then merges the regions.
# build_kinds(prior, v1696_root) stages the layer's own NPC kinds in its
# monster pass (later_npc_kinds.stage_npc_kinds).
# ================
def add_map_world(spec, variant, v1696_root, regions_of, build_kinds=None):
	if not map_world_enabled(spec):
		reap_world(spec, variant)
		return {"enabled": False}
	v1696_root = client_root(v1696_root, spec.root_env)
	require_pin(spec, v1696_root, MERGE_ARCHIVES)
	_, handle, media = tables.open_archive(v1696_root, MEDIA)
	with handle, media:
		regions = regions_of(later_tables.Archive.media(media, tables.archive_index(media)).rows)
	kinds = (lambda prior: build_kinds(prior, v1696_root)) if build_kinds else None
	return merge_world(spec, variant, v1696_root, regions, lambda: write_map_marker(spec, variant, kinds))


# ================
# monster_import_main
#
# The command line of a later world's population import (God, Jupiter,
# Muhan): the client and export folders, else their variables. Off, the
# import only removes its owned outputs and reads no archive.
# ================
def monster_import_main(description, add_monsters, source_env):
	import argparse
	parser = argparse.ArgumentParser(description=description)
	parser.add_argument("--v1696-root", default=build_env.setting(build_env.V1696_ROOT_ENV) or None)
	parser.add_argument("--native-extracted", required=True)
	parser.add_argument("--output", required=True)
	parser.add_argument("--source-root", default=build_env.setting(source_env) or None)
	args = parser.parse_args()
	print(json.dumps(add_monsters(args.v1696_root, args.native_extracted, args.output, args.source_root), indent=2))
