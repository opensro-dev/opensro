"""
===========================================================================

battle_arena_import.py - optional Battle Arena maps (port-only).

Port-only, not native. Off unless SRO_BATTLE_ARENA is "1", "on" or "true".

The v1.150 client has no Battle Arena: no arena text, no arena regions.
The v1.188 server runs one (CBattleArenaMgr: random, party, guild and
job matching onto Score, Flag and Occupy worlds, 8/16/32 per side), and
the v1.696 client authors its ground. This is #3910's first slice: the
maps alone. It merges the arena regions' terrain, navmesh, region codes
and Data files into the variant through the later-world engine
(later_world_import.merge_world), exactly as the Styria Clash arena and
the Colosseum do.

The regions are the v1.696 regioncode rows under three codes:

  - RN_ARENA_SCORE  - the Score maps (worlds 48-50, INS_ARENA_SCORE_*);
  - RN_ARENA_FLAG   - the Capture the Flag maps (worlds 45-47);
  - RN_ARENA_OCCUPY - the Occupy maps (worlds 42-44).

The Occupy ground is imported with the others because the worlds and
gates name it, but its rule is not ported: in the original it never
runs (v1.188 server CBattleArenaInfoOccupy never sets its zone name,
663180 only counts, its winner 9A7320 is always a draw; the VSRO client's
rule window 584C60 offers only Score and Flag). The GNGWC hall
(RN_ARENA_GNGWC) is not imported: the v1.696 Map.pk2 carries none of its
terrain. The job war (RN_ARENA_JOB_WAR) is the Styria Clash layer's.

The arena carries no monster population here: the Score monsters are
the match engine's (the v1.188 server's world NPC rows). The monster
pass stages the arena's NPC kinds (NPC_KINDS: the manager, the
exchanger, the flag poles and the dropped flag) as character rows, so
the client can draw what the server stands (later_npc_kinds); the
server places them. It also stages the Flag rule's carrier buff
(FLAG_SKILLS), which no kind casts, so the server's take finds its row
and the client can draw it.

A switch off removes exactly what the marker records, and reads no
archive.

===========================================================================
"""

from content import later_npc_kinds
from content import later_world_import
from core import build_env
from core.sro_paths import V1696_ARCHIVE_PINS

FLAG = "SRO_BATTLE_ARENA"
MARKER = ".opensro-battle-arena.json"
# The layer's own NPC kinds stage into these shards (later_npc_kinds);
# the engine's reap removes them by name. The 360000 band, after the
# pet import's 340000 and the tomb boxes' 350000: one importer owns one
# shard file (test_later_shard_bands.py).
CHARACTER_SHARD = "characterdata_360000.txt"
SKILL_SHARD = "skilldata_360000.txt"
PIN_FILE = V1696_ARCHIVE_PINS

# The arena region codes and the regions the pinned client authors under
# each; a client that names more or fewer is not the pinned one and
# refuses.
ARENA_REGIONS = {
	"RN_ARENA_SCORE": (29396, 29397, 29398, 29399, 29652, 29653, 29654, 29655, 29910),
	"RN_ARENA_FLAG": (31188, 31189, 31191, 31192, 31194, 31195, 31444, 31445, 31447, 31448, 31450),
	"RN_ARENA_OCCUPY": (32211, 32467, 32471, 32475, 32476),
}

# The NPC kinds the arena stands, by the v1.696 client's codenames
# (characterdata 26783-26791): the manager and the exchanger in town, the
# Flag worlds' poles and the dropped flag. The client draws an object only
# from a characterdata row it holds, so each is staged as a row; a
# codename the tree already holds (the VSRO import's manager) keeps its
# row, and the server resolves every one by codename.
NPC_KINDS = (
	"NPC_BATTLE_ARENA_MANAGER",
	"NPC_BATTLE_ARENA_EXCHANGER",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_BLUE",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_BLUE",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_RED",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_RED",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAGPOLE_WHITE",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAP_FLAGPOLE_WHITE",
	"NPC_BATTLE_ARENA_FLAGWAR_FLAG",
)

# The skills the arena's rules cast that no kind's skill columns name,
# staged by codename from the v1.696 client's skilldata (later_npc_kinds):
# the Flag rule's carrier buff. The v1.188 server resolves it by this
# codename when the Flag rule is set up and engages it on every take
# (battlearena_flagbuff.go); without the row every take runs without a
# buff. Its row is v1.696 skill 31201 (group 921, basic code
# SKILL_BATTLE_ARENA_FLAG_GET, a bbuf with dura 60000); its name
# SN_SKILL_EVENT_FLAG_BUFF, its icon skill\etc\flagwar_buff.ddj and its
# effect's getflag.bsr are the v1.150 client's own (the event's
# SKILL_EVENT_FLAG_GET_01 uses them).
FLAG_SKILLS = ("SKILL_BATTLE_ARENA_FLAG_GET_01",)

# A region id with this bit is a dungeon region: it has no sector terrain.
DUNGEON_REGION_BIT = 0x8000


# ================
# arena_regions
#
# The arenas' region ids: the regioncode rows carrying each arena code.
# Every one is an outdoor sector region, and each code's set must be the
# one the pinned client authors.
# ================
def arena_regions(rows):
	found = {code: set() for code in ARENA_REGIONS}
	for row in rows:
		if len(row) >= 3 and row[2].strip() in found:
			found[row[2].strip()].add(int(row[1]))
	ids = []
	for code, expected in ARENA_REGIONS.items():
		authored = sorted(found[code])
		for region_id in authored:
			if region_id & DUNGEON_REGION_BIT:
				raise ValueError(f"Battle Arena region {region_id} ({code}) is a dungeon region")
		if tuple(authored) != expected:
			raise ValueError(f"the v1.696 client's {code} regions are {authored}, not {list(expected)}")
		ids.extend(authored)
	return sorted(ids)


SPEC = later_world_import.WorldImport(
	label="battle-arena",
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=PIN_FILE,
	pin_sentence="The Battle Arena maps are built from one pinned v1.696 client; its archives are never committed.",
	region_label="Battle Arena",
	population_files=(),
)


# ================
# add_battle_arena
# ================
def add_battle_arena(native, out, v1696_root=None):
	"""
	Merge the Battle Arena maps from the pinned v1.696 client into the
	variant: the Score, Flag and Occupy regions' terrain remapped onto
	the merged tile catalog, their navmesh and availability bits, every
	Data file the native tree lacks, and the regions' minimap tiles and
	region codes, and the arena's NPC kinds (NPC_KINDS) as character
	rows in the layer's shard, and the Flag rule's carrier buff
	(FLAG_SKILLS) as a row in the layer's skill shard, with its effect
	rows.
	Port-only, not native; off, exactly what the marker records is
	reaped and no archive is read.
	"""
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return later_world_import.add_map_world(SPEC, variant, v1696_root,
			lambda rows_of: arena_regions(rows_of("regioncode.txt")),
			build_kinds=lambda prior, root: later_npc_kinds.stage_npc_kinds(SPEC, variant, root, NPC_KINDS, prior,
				extra_skills=FLAG_SKILLS))
