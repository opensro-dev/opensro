"""
===========================================================================

field_sectors_import.py - the ground the cap-110 field population stands in

Port-only, later-native (v1.696). The cap-110 field nests
(cap110/cap110_monsters.py) are the admitted MOB_SD_ species' outdoor
placements of the VSRO client's npcpos.txt, world 1. The v1.150 client
has no ground under the sectors the later client added to that world
(0x72c0 and its neighbours: the Pharaoh's Tomb fields, regioncode
RN_SD_EGYPT03), so the server projection refused the bundle: the
movement authority had no such region and every nest on it would retry
its spawn forever (#3683's guard, "cap110-monsters.txt names 13 region(s)
the movement authority does not cover").

This layer stages those sectors from the pinned v1.696 client through the
later-world engine's map-only path (later_world_import.add_map_world), as
the Colosseum does: terrain, placements, the tile and object catalogues
they merge into, the ground textures, the region navmesh, the mapinfo
availability bit, the effect programs, the minimap tiles and the region
code and zone rows.

The sector set is read from the variant's staged population file, never a
fixed list: the ground follows the nests (field_regions). The layer rides
the population's own switch (SRO_CAP110_MONSTERS): off, no population is
staged, the sector set is empty and the off path reaps what the marker
recorded without reading an archive.

===========================================================================
"""
import json

from cap110 import cap110_monsters
from content import later_sectors
from content import later_world_import
from content import variant_tables
from core import build_env
from core.sro_paths import V1696_ARCHIVE_PINS
from vsro import import_vsro_alexandria as tables

FLAG = cap110_monsters.FLAG
MARKER = ".opensro-field-sectors.json"
# The engine's reap removes these by name; this layer stages no kinds of
# its own, so the names only keep its shard bands clear of every other
# later world's (the pet import's inferred source holds 340000;
# 410000 is free).
CHARACTER_SHARD = "characterdata_410000.txt"
SKILL_SHARD = "skilldata_410000.txt"
PIN_FILE = V1696_ARCHIVE_PINS


SPEC = later_world_import.WorldImport(
	label="field-sectors",
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=PIN_FILE,
	pin_sentence="The cap-110 field sectors are staged from one pinned v1.696 client; its archives are never committed.",
	region_label="cap-110 field",
	population_files=(),
)


# ================
# field_regions
#
# The regions the staged cap-110 field population names and the variant's
# availability bitmap does not enable: the sectors the nests stand in and
# no ground exists for yet. No population file (the switch off, or a
# build before the monster stage) has no sectors to lay.
# ================
def field_regions(variant):
	path = variant_tables.text_path(cap110_monsters.POPULATION_FILE)
	if variant.laid_file(path) is None:
		return []
	population = json.loads(variant.read(path))
	regions = {int(row["RegionID"]) for row in population.get("Rows", [])}
	enabled = {tables.region_id(x, y) for x, y in tables.mfo_regions(variant.read(later_sectors.MAPINFO))}
	return sorted(regions - enabled)


# ================
# add_field_sectors
#
# The layer entry point. Off, and with no sector to lay, exactly what the
# marker recorded is reaped and no archive is read.
# ================
def add_field_sectors(native, out, v1696_root=None):
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		enabled = later_world_import.map_world_enabled(SPEC)
		regions = field_regions(variant) if enabled else []
		if not regions:
			later_world_import.reap_world(SPEC, variant)
			return {"enabled": enabled, "regions": 0}
		return later_world_import.add_map_world(SPEC, variant, v1696_root, lambda rows_of: regions)
