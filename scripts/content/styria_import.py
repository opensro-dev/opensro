"""
===========================================================================

styria_import.py - optional Styria Clash arena map (port-only).

Port-only, not native. Off unless SRO_STYRIA_CLASH is "1", "on" or "true".

The Styria Clash is the later client's job arena: Hunters and Thieves
fight for treasure in world 107 (INS_ARENA_JOB_WAR, GROUP_ARENA_JOB_WAR).
Its ground is four outdoor regions the v1.696 client authors under the
region code RN_ARENA_JOB_WAR (31985, 31986, 32241, 32242: sectors x
241-242, y 124-125), with their terrain, navmesh and loading screens.

This is #3272's first slice: the map alone. It merges the four regions'
terrain, navmesh, region codes and Data files into the variant through the
later-world engine (later_world_import.merge_world), exactly as the
second hunting grounds do. The arena carries no monster population of
its own: the client's npcpos places nothing there and its two event
kinds (MOB_EV_ARENA_JOB_THIEF / _HUNTER) belong to the match rules. The
monster pass stages only the Clash's NPC kinds (NPC_KINDS: the arena
manager and the treasure box) as character rows, so the client can draw
what the server stands (later_npc_kinds). The rules - registration, the
match instance, treasure, scoring and rewards - are the Battle Arena
engine (#3648), built on the v1.188 server's rules behind the same
switch.

A switch off removes exactly what the marker records, and reads no
archive.

===========================================================================
"""

from content import later_npc_kinds
from content import later_world_import
from core import build_env
from core.sro_paths import V1696_ARCHIVE_PINS

FLAG = "SRO_STYRIA_CLASH"
MARKER = ".opensro-styria.json"
# The layer's own NPC kinds stage into these shards (later_npc_kinds);
# the engine's reap removes them by name.
CHARACTER_SHARD = "characterdata_230000.txt"
SKILL_SHARD = "skilldata_230000.txt"
REGION_CODE = "RN_ARENA_JOB_WAR"
PIN_FILE = V1696_ARCHIVE_PINS
# The NPC kinds the Clash stands, by the v1.696 client's codenames: the
# arena manager in town (26790; the VSRO import's row serves where the
# tree already holds the codename) and the treasure box in world 107
# (40460). The client draws an object only from a characterdata row it
# holds, so each is staged as a row; the server resolves them by codename.
NPC_KINDS = ("NPC_BATTLE_ARENA_MANAGER", "NPC_BATTLE_ARENA_BOX")
# The four arena regions the pinned client authors; a client that names
# more or fewer under the code is not the pinned one and refuses.
ARENA_REGIONS = (31985, 31986, 32241, 32242)


# ================
# arena_regions
#
# The arena's region ids: the regioncode rows carrying its code. Every
# one is an outdoor sector region (a dungeon-bit row has no sector
# terrain), and the set must be the four the pinned client authors.
# ================
def arena_regions(rows):
	ids = sorted({int(row[1]) for row in rows if len(row) >= 3 and row[2].strip() == REGION_CODE})
	for region_id in ids:
		if region_id & 0x8000:
			raise ValueError(f"Styria Clash region {region_id} is a dungeon region")
	if tuple(ids) != ARENA_REGIONS:
		raise ValueError(f"the v1.696 client's {REGION_CODE} regions are {ids}, not {list(ARENA_REGIONS)}")
	return ids


SPEC = later_world_import.WorldImport(
	label="styria",
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=PIN_FILE,
	pin_sentence="The Styria Clash arena is built from one pinned v1.696 client; its archives are never committed.",
	region_label="Styria Clash",
	population_files=(),
)


# ================
# add_styria
# ================
def add_styria(native, out, v1696_root=None):
	"""
	Merge the Styria Clash arena from the pinned v1.696 client into the
	variant: the four regions' terrain remapped onto the merged tile
	catalog, their navmesh and availability bits, every Data file the
	native tree lacks, and the regions' minimap tiles and region codes
	(the client authors no zone name for them).
	Port-only, not native; off, exactly what the marker records is
	reaped and no archive is read.
	"""
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return later_world_import.add_map_world(SPEC, variant, v1696_root,
			lambda rows_of: arena_regions(rows_of("regioncode.txt")),
			build_kinds=lambda prior, root: later_npc_kinds.stage_npc_kinds(SPEC, variant, root, NPC_KINDS, prior))
