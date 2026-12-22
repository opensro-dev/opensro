"""
===========================================================================
cap110_monsters.py - optional, database-authored Alexandria field population.

Port-only, not native. The supplied exports are data, never executable input.
Main-world ordinary SD monsters and Apis join this overlay. Numeric references
are resolved by codename; player skill identities and native records win.

SRO_PHARAOH_TOMB (needs SRO_CAP110_MONSTERS) additionally admits the Pharaoh
Tomb 1-3 monsters, database worlds 57-59, including their elite (grade 6) and
unique (grade 8) members. They share the field overlay's character and skill
shards and its marker, so one allocator keeps every identity stable; only the
nests go to a file of their own (cap110-tomb.txt), which the server reads
behind its own flag.

The admitted content is one declarative family table (FAMILIES below), one
row per family: the Alexandria field, the Pharaoh tombs and the Qin-Shi tomb
upper floors (SRO_CAP110_QINSHI, 91-99 content). Every family shares the one
character/skill shard pair and the one marker allocator, and writes one nest
file of its own in the Version-2 envelope; a family's switch off removes its
nest file and its exclusively-owned rows. Qinshi needs SRO_CAP110_MONSTERS:
its drop rules ride the shared cap-110 loot catalogue it builds
(cap110_rewards), so the build refuses it without it, as the Pharaoh
precedent does.

The temple bands (worlds 63-84, SRO_CAP110_TEMPLE) are not a family here:
god_import.py builds their kinds, nests and regions from the pinned ISRO-R
population export and the v1.696 client, and writes the same
cap110-temple.txt behind the same switch, in its own shard and marker.

The database export is optional (#3246). Named (SRO_CAP110_MONSTER_DATABASE
or --source-root), it is pinned and adds the other families' worlds and
enriches the field's matching species with its authored skills and drop
assignments. The field itself is the client's placements either way, with
the synthesized ordinary nest posture at client_field_population: naming
the export never rebuilds the field the extra-nest tuning anchors on
(#5845). Unnamed, the field family alone builds from the later client
itself: the characterdata rows and the npcpos placements, both already in
the pinned Media archive. The other families' worlds are the export's
alone and refuse without it. Drops and AI then follow the server's rules
for any nest, as they do for the native population.
===========================================================================
"""
import argparse
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_skill_database as skill_database
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from core import published_ids
from core import shard_switch
from core import skilldata_enc as skill_tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from content.variant_tables import encode_rows
from core import game_tree
from cap110.cap110_monster_loot import EQUIPMENT_FILE
from core.atomic_write import write_atomically
from core.sro_paths import trees_overlap
from core import build_env

FLAG = "SRO_CAP110_MONSTERS"
SOURCE_ENV = "SRO_CAP110_MONSTER_DATABASE"
MARKER = ".opensro-cap110-monsters.json"
CHARACTER_SHARD = "characterdata_120000.txt"
SKILL_SHARD = "skilldata_120000.txt"
# A full v1.150 skilldata row; a narrower row is not a skill.
SKILL_COLUMNS = 118
POPULATION_FILE = "cap110-monsters.txt"
MAX_LEVEL = 110
APIS_CODENAME = "MOB_SD_APIS"
APIS_SOURCE_GRADE = 8
# The VSRO test-shard backup every imported nest, tactic, monster skill and
# drop row comes from: the Eternity Databases v5.0 SRO_VT_SHARD.bak, the
# copy the population evidence, tactics and Roc nests already pin. The
# original author's backup (b4d85a04...) is held nowhere; of the two local
# copies the owner chose this one on 2026-11-23 (#4135), because the other
# is flattened to five or fewer per nest (docs/features/CAP110.md,
# Building). The export records this hash in summary.json.
SOURCE_BACKUP_NAME = "SRO_VT_SHARD.bak"
SOURCE_BACKUP_SHA256 = "9b9179e598f303f3293df1771ed7a9339a5e9c9de0dd2401884db2817d5dd9a4"
TOMB_FLAG = "SRO_PHARAOH_TOMB"
TOMB_FILE = "cap110-tomb.txt"
FIELD_WORLD = 1
# A region id with this bit set is a dungeon's (the tombs, the temple's
# sanctums); the field families stand outdoors.
DUNGEON_REGION_BIT = 0x8000
# A source hive that caps its members' total or keeps a count per player
# projects onto one server hive key (NestRow.HiveKey) per hive id.
HIVE_KEY_PREFIX = "cap110-hive:"
# btKeepMonsterCountType 1: the native density policy (HiveDensityPolicy
# Kind 1, hive_density.go), the only keep kind the server samples.
HIVE_DENSITY_KIND = 1
# The three Pharaoh Tombs are database worlds of their own, but ordinary
# outdoor regions: the port runs each as a persistent shared area.
TOMB_WORLDS = (57, 58, 59)
TOMB_EXTRA_GRADES = (6, 8)
# Not SRO_QINSHI_TOMB: that switch already gates the shipped tomb content
# and defaults on in the shard settings registry, so this family must not
# ride it - the default build would refuse itself, and flipping the cap-110
# field on would change live content as a side effect.
QINSHI_FLAG = "SRO_CAP110_QINSHI"
QINSHI_FILE = "cap110-qinshi.txt"
# The temple bands (the database's 22 instanced worlds, 63-84) are built by
# god_import.py, not by a family here; see the header.

# One row per content family. Admission is a codename prefix set, the source
# worlds whose in-service nests claim species for the family, a level window
# (a sanity bound measured from the client table, not a spawn filter) and a
# grade set; NamedGrades carries one named exception (the field's Apis).
# CarrySpawnType: a family whose nests use the database's second spawn kind
# carries it on the row instead of refusing it; the families here are all
# kind 0 and keep refusing any other.
# The Roc mountain's quest kinds share the Qin-Shi prefix (MOB_QT_RM_*), but
# roc_import stages them with the arena's (SRO_ROC); claiming them here staged
# them first and the Roc import refused them as already standing (#5829).
ROC_QUEST_PREFIXES = ("MOB_QT_RM_",)
FIELD_FAMILY = {"Name": "field", "Flag": FLAG, "File": POPULATION_FILE, "Prefixes": ("MOB_SD_",),
	"Worlds": (FIELD_WORLD,), "MinLevel": 100, "MaxLevel": MAX_LEVEL, "Grades": (0,),
	"NamedGrades": {APIS_CODENAME: APIS_SOURCE_GRADE}, "CarrySpawnType": False}
TOMB_FAMILY = {"Name": "pharaoh", "Flag": TOMB_FLAG, "File": TOMB_FILE, "Prefixes": ("MOB_SD_",),
	"Worlds": TOMB_WORLDS, "MinLevel": 100, "MaxLevel": MAX_LEVEL, "Grades": (0,) + TOMB_EXTRA_GRADES,
	"NamedGrades": {}, "CarrySpawnType": False}
QINSHI_FAMILY = {"Name": "qinshi", "Flag": QINSHI_FLAG, "File": QINSHI_FILE, "Prefixes": ("MOB_TQ_", "MOB_QT_"),
	"Excludes": ROC_QUEST_PREFIXES,
	"Worlds": (FIELD_WORLD,), "MinLevel": 81, "MaxLevel": MAX_LEVEL, "Grades": (0, 3, 6, 8),
	"NamedGrades": {}, "CarrySpawnType": False}
FAMILIES = (FIELD_FAMILY, TOMB_FAMILY, QINSHI_FAMILY)

# The ordinary posture a client-only nest synthesizes (#3246), because the
# client tables carry placements but no tactics. The values are the
# ordinary authored ones of the population evidence the native server
# ships (apps/server/internal/game/world/monster/data/
# v1188_population_evidence.tsv): its commonest respawn window for an
# ordinary respawning nest is 1-3 seconds. The shared fallback sight is
# 100. Alexandria replaces the fallback tactics below, with or without
# the optional export (#5845).
CLIENT_NEST_RESPAWN_MIN_SEC = 1
CLIENT_NEST_RESPAWN_MAX_SEC = 3
CLIENT_NEST_SIGHT_RANGE = 100
# The nest's home radius and spawn spread, the same evidence's commonest
# values for a respawning nest (700 and 600). The server gives a nest with
# controls its home test (monster/pursuit_controls.go InsideHome: distance
# < radius), so radius 0 left every client-only monster outside its home
# forever: homing, never wandering or pursuing (Alexandria's field stood
# still and never fought back).
CLIENT_NEST_RADIUS = 700
CLIENT_NEST_GENERATE_RADIUS = 600
# ISRO-R Tab_RefNest and Tab_RefTactics, cross-checked by position
# against the pinned client's placements. Promotion uses rand() % 101.
FIELD_PROMOTION_THRESHOLD = 10
# Every matched row has this same posture, even at a changed species.
# Keep the overlay's population tuning separate from combat tactics.
FIELD_TACTICS = {
	"MaxStamina": 150, "StaminaVariance": 50, "SightRange": 130,
	"ChangeTarget": 2, "HelpRequest": 2, "HelpResponse": 2,
	"DiversionBasis": 5, "DiversionKeepBasis": 4,
	"TraceBoundary": 1, "TraceData": 500, "AggressOnHoming": 1,
}
FIELD_DIVERSION = (0, 0, 0, 0, 0, 30, 0, 0)
# Inline tactics have no database identity. Reserve the unsigned sentinel
# for their link, never borrow a live tactics ID and its skill bindings.
FIELD_INLINE_CHAMPION = 0xFFFFFFFF
# These world-57 sectors have no dungeon bit in npcpos. The overlay also
# uses them as extra-nest anchors. Only one of four Heron nests rolls.
TOMB_ANCHOR_REGIONS = frozenset({
	29376, 29377, 29380, 29631, 29632, 29633, 29634, 29887, 29888, 29889, 29891, 30144, 30145,
})
TOMB_PROMOTING_NEST = ("MOB_SD_HERON", 29633, 937.57, 819.5, 1768.78)
NEST_KEY_PRECISION = 2


# ================
# family_enabled
# ================
def family_enabled(family):
	return build_env.switch(family["Flag"])


# ================
# tomb_enabled
# ================
def tomb_enabled():
	return family_enabled(TOMB_FAMILY)


# ================
# family_admits
#
# One character row against one family's admission window: its level (row
# 57) inside the window and its grade (row 15) in the set, or the family's
# named exception. Port-only, not native: the field's named exception is
# Apis's source grade, admitted without enabling other later uniques,
# dungeon populations or event variants.
# ================
def family_admits(family, code, row):
	if not family["MinLevel"] <= int(row[57]) <= family["MaxLevel"]:
		return False
	grade = int(row[15])
	return grade in family["Grades"] or family["NamedGrades"].get(code) == grade


# ================
# select_references
#
# Convert the later rows claimed by at least one family that admits them.
# claims maps codename -> the families claiming it (from the spawn rows,
# family_codes). A species two families claim keeps one row and one
# identity: the one allocator below sees the union. A claimed species with
# no later character row at all is a data-contract break, refused by name
# (it could never be converted).
# ================
def select_references(later, claims):
	refs = {}
	for code, claiming in claims.items():
		if code not in later:
			raise ValueError("claimed monster has no later character row: " + code)
		if any(family_admits(family, code, later[code]) for family in claiming):
			refs[code] = characters.convert_character(later[code])
	return refs


# ================
# staged_references
#
# The claimed rows this shard stages: refs less every codename the tree
# already holds outside it. Such a species (the v1.150 client's own Qin-Shi
# tomb rows, characterdata_10000) keeps its native row and id, as the header
# promises native records win; its nests still name it by codename. Staging
# it again put its own pinned id in occupied and the allocator refused the
# build ("published identities collide"). The server's own Qin-Shi tomb
# overlay (shard_switch.server_characters, while SRO_QINSHI_TOMB runs) is
# such a holder too: a second row of one of its kinds stopped the server's
# tomb loader ("qinshi tomb monster ID ... collides", #5831).
# ================
def staged_references(tree, refs):
	native = published_ids.object_codes(tree, (CHARACTER_SHARD,))
	native |= {row[published_ids.CODE_COLUMN] for row in shard_switch.server_characters() if len(row) > published_ids.CODE_COLUMN}
	return {code: row for code, row in refs.items() if code not in native}


# ================
# family_strict_codes
#
# The claimed species a family's strict projection answers for: those
# whose later row sits inside the family's level window. Species outside
# the window are excluded by design (the Qin-Shi tomb's trap mechanisms
# share its prefixes and world), so their nests are skipped, never a
# silent shrink of the family's own content; inside the window, admission
# is all-or-nothing.
# ================
def family_strict_codes(family, codes, later):
	return {code for code in codes if code in later
		and family["MinLevel"] <= int(later[code][57]) <= family["MaxLevel"]}


# ================
# select_field_references
#
# The field (+ optional tomb) admission, the surface from before the
# family table; the tests pin it.
# ================
def select_field_references(later, codes, tomb_codes=frozenset()):
	claims = {code: [FIELD_FAMILY] + ([TOMB_FAMILY] if code in tomb_codes else []) for code in codes}
	return select_references(later, claims)


# ================
# monster_codes
#
# The codenames of the given prefixes the in-service spawn rows of the
# given worlds name.
# ================
def monster_codes(spawns, worlds, prefixes=("MOB_SD_",)):
	return {r["codename"] for r in spawns
		if r["game_world_id"] in worlds and r["service"] == 1 and r["codename"].startswith(prefixes)}


# ================
# family_codes
# ================
def family_codes(spawns, family):
	codes = monster_codes(spawns, family["Worlds"], family["Prefixes"])
	return {code for code in codes if not code.startswith(family.get("Excludes", ()))}


# ================
# spawn_regions
#
# The sectors the export's in-service MOB_SD_ nests of the given worlds
# stand in. Stage 1 asks for the tomb worlds alone: the field's sectors
# come from the client's placements (client_outdoor_regions), never from
# the export, so naming it cannot move the field's ground (#5845).
# ================
def spawn_regions(source_root, worlds):
	spawns = read_json(Path(source_root) / "all-spawns.json")
	return {(r["region_id_unsigned"] & 255, r["region_id_unsigned"] >> 8) for r in spawns
		if r["game_world_id"] in worlds and r["service"] == 1 and r["codename"].startswith("MOB_SD_")}


# ================
# require_pinned_export
#
# The export must record the pinned backup's hash; one made from another
# database is refused before anything is staged.
# ================
def require_pinned_export(source_root):
	recorded = str(read_json(Path(source_root) / "summary.json").get("backup_sha256", "")).lower()
	if recorded != SOURCE_BACKUP_SHA256:
		raise ValueError(
			f"database export {source_root} records backup {recorded or 'none'}, "
			f"not the pinned {SOURCE_BACKUP_NAME} ({SOURCE_BACKUP_SHA256})"
		)


# ================
# read_json
# ================
def read_json(path):
	return json.loads(path.read_text(encoding="utf-8"))


# ================
# tactics_controls
#
# Preserve the complete existing TacticsControls contract, including authored
# zeroes. Source identities are evidence only, not runtime object references.
# ================
def tactics_controls(row):
	fields = {
		"ID": "dwTacticsID", "ObjectID": "dwObjID", "AIQoS": "btAIQoS",
		"MaxStamina": "nMaxStamina", "StaminaVariance": "btMaxStaminaVariance",
		"SightRange": "nSightRange", "AggressType": "btAggressType", "AggressData": "AggressData",
		"ChangeTarget": "btChangeTarget", "HelpRequest": "btHelpRequestTo", "HelpResponse": "btHelpResponseTo",
		"BattleStyle": "btBattleStyle", "BattleStyleData": "BattleStyleData", "DiversionBasis": "btDiversionBasis",
		"DiversionKeepBasis": "btDiversionKeepBasis", "KeepDistance": "btKeepDistance",
		"KeepDistanceData": "KeepDistanceData", "TraceType": "btTraceType", "TraceBoundary": "btTraceBoundary",
		"TraceData": "TraceData", "HomingType": "btHomingType", "HomingData": "HomingData",
		"AggressOnHoming": "btAggressTypeOnHoming", "FleeType": "btFleeType",
		"ChampionID": "dwChampionTacticsID", "Flags": "AdditionOptionFlag",
	}
	result = {key: row[source] for key, source in fields.items()}
	for name in ("DiversionBasisData", "DiversionKeepBasisData"):
		result[name] = [row[name + str(index)] for index in range(1, 9)]
	return result


# ================
# project_population
#
# The nest rows of the given database worlds. A family that must be complete
# (strict, the tomb rule) refuses a claimed nest whose monster was not
# admitted instead of silently shrinking the population; unclaimed nests
# (another family's species sharing the world) are skipped, and the field
# has always skipped. codes=None claims every in-world nest (the historical
# tomb behaviour). A family that carries the spawn kind keeps it on the
# row as SpawnType; the outdoor kinds refuse it. A nest of a capped or
# keep-count hive carries the hive's columns (hive_fields).
# ================
def project_population(spawns, refs, tactics, hives, worlds=(FIELD_WORLD,), strict=False, codes=None,
	carry_spawn_type=False):
	rows = []
	for spawn in sorted(spawns, key=lambda row: row["nest_id"]):
		code = spawn["codename"]
		if spawn["game_world_id"] not in worlds or spawn["service"] != 1:
			continue
		if codes is not None and code not in codes:
			continue
		if code not in refs:
			if strict:
				raise ValueError("population monster was not admitted: " + code)
			continue
		if spawn["nest_flag"] or spawn["hive_flag"] or (spawn["spawn_type"] and not carry_spawn_type):
			raise ValueError("unsupported field spawn flags: " + code)
		policy = tactics[spawn["tactics_id"]]
		hive_columns = hive_fields(spawn["hive_id"], hives[spawn["hive_id"]], code)
		champion_id = policy["dwChampionTacticsID"]
		champion = tactics_controls(tactics[champion_id]) if champion_id else None
		row = {
			"Codename": code, "NestID": spawn["nest_id"], "WorldID": spawn["game_world_id"], "RegionID": spawn["region_id_unsigned"],
			"X": spawn["x"], "Y": spawn["y"], "Z": spawn["z"], "Radius": spawn["radius"],
			"GenerateRadius": spawn["generate_radius"], "MaxCount": spawn["max_total_count"],
			"RespawnDelayMinSec": spawn["delay_min"], "RespawnDelayMaxSec": spawn["delay_max"],
			"Respawn": bool(spawn["respawn"]), "InitialDir": spawn["direction_unsigned"],
			"ChampionGenPercentage": spawn["champion_percent"], "Controls": tactics_controls(policy),
			"Champion": champion,
		}
		if carry_spawn_type and spawn["spawn_type"]:
			row["SpawnType"] = spawn["spawn_type"]
		row.update(hive_columns)
		rows.append(row)
	# Format 2: every row carries its source world, so the server's tomb
	# population joins its own per-tomb world instead of the default one.
	return {"Version": 2, "Rows": rows}


# ================
# hive_fields
#
# The hive columns of one projected nest. A hive that caps its members'
# total (dwOverwriteMaxTotalCount) or keeps a count per player
# (btKeepMonsterCountType) names one key for every member, its cap (0
# for a density-only hive) and its density policy, the fields the
# native hive evidence carries (project_hive_caps.py). The server groups
# a key's nests in row order, which is nest-id order here and the native
# hive order (GameServer 55E7C0), and caps or samples them as one. Any
# other hive leaves the nest alone. A keep kind the server has no policy
# for refuses the nest by name instead of spawning it uncapped.
# ================
def hive_fields(hive_id, hive, code):
	cap = hive["dwOverwriteMaxTotalCount"]
	keep = hive["btKeepMonsterCountType"]
	if keep not in (0, HIVE_DENSITY_KIND):
		raise ValueError(f"hive {hive_id} keeps count kind {keep}, which the server has no policy for: {code}")
	if not cap and not keep:
		return {}
	fields = {"HiveKey": HIVE_KEY_PREFIX + str(hive_id), "HiveMaxCount": cap}
	if keep:
		fields["HiveDensity"] = {"Kind": keep, "MonstersPerPC": hive["fMonsterCountPerPC"],
			"Step": hive["dwSpawnSpeedIncreaseRate"], "Maximum": hive["dwMaxIncreaseRate"]}
	return fields


# ================
# client_controls
#
# The tactics_controls key set at the client-only posture: an ordinary
# aggressive field monster (AggressType 0, as the server reads it) with
# the synthesized sight range and no champion. Every other field is 0,
# the value the native template itself keeps for an anchor whose
# database tactics row it does not hold.
# ================
def client_controls():
	return {
		"ID": 0, "ObjectID": 0, "AIQoS": 0, "MaxStamina": 0, "StaminaVariance": 0,
		"SightRange": CLIENT_NEST_SIGHT_RANGE, "AggressType": 0, "AggressData": 0,
		"ChangeTarget": 0, "HelpRequest": 0, "HelpResponse": 0, "BattleStyle": 0,
		"BattleStyleData": 0, "DiversionBasis": 0, "DiversionKeepBasis": 0,
		"KeepDistance": 0, "KeepDistanceData": 0, "TraceType": 0, "TraceBoundary": 0,
		"TraceData": 0, "HomingType": 0, "HomingData": 0, "AggressOnHoming": 0,
		"FleeType": 0, "ChampionID": 0, "Flags": 0,
		"DiversionBasisData": [0] * 8, "DiversionKeepBasisData": [0] * 8,
	}


# ================
# npcpos_placements
#
# The monster placements of the later client's npcpos.txt: (codename,
# region, x, y, z) for every row whose character is a MOB_SD_ row.
# npcpos names characters by their later identity (the join
# alexandria_npcs makes for the city's NPCs); the region column is the
# signed u16 the server's own parser normalizes (monster/npcpos.go), so
# dungeon regions arrive negative and mask back to their 0x8000 form.
# A duplicate row stands once.
# ================
def npcpos_placements(npcpos_raw, later):
	by_id = {row[1]: row[2] for row in later.values() if len(row) > 2}
	placements, seen = [], set()
	for row in tables.table_rows(npcpos_raw):
		if len(row) < 5 or row[0] not in by_id:
			continue
		code = by_id[row[0]]
		if not code.startswith(FIELD_FAMILY["Prefixes"]):
			continue
		try:
			region, x, y, z = int(row[1]) & 0xFFFF, float(row[2]), float(row[3]), float(row[4])
		except ValueError:
			continue
		key = (code, region, row[2], row[3], row[4])
		if key in seen:
			continue
		seen.add(key)
		placements.append((code, region, x, y, z))
	return placements


# ================
# client_claimed_codes
#
# The field species the client tables claim: the MOB_SD_ rows npcpos
# places in an outdoor region. The 0x8000 dungeon bit marks the tomb
# species' floors, whose worlds are the database export's alone.
# ================
def client_claimed_codes(placements):
	return {code for code, region, x, y, z in placements if not region & DUNGEON_REGION_BIT}


# ================
# field_promotion_threshold
#
# All ordinary world-1 placements agree, including the 278 positions
# where ISRO-R changed the species. Infer the same rule for the client's
# species there. Keep each tomb anchor's own rate and never promote Apis.
# ================
def field_promotion_threshold(code, region, x, y, z):
	if code == APIS_CODENAME:
		return 0
	if region not in TOMB_ANCHOR_REGIONS:
		return FIELD_PROMOTION_THRESHOLD
	key = (code, region, *(round(value, NEST_KEY_PRECISION) for value in (x, y, z)))
	return FIELD_PROMOTION_THRESHOLD if key == TOMB_PROMOTING_NEST else 0


# ================
# client_field_tactics
#
# The linked controls match the ordinary row except for identity and
# the link itself. A linked zero-rate nest still consumes the native
# promotion draw. Only Apis has no link. Other overlays keep their defaults.
# ================
def client_field_tactics(code, region, x, y, z):
	threshold = field_promotion_threshold(code, region, x, y, z)
	normal = client_controls()
	normal.update(FIELD_TACTICS, DiversionBasisData=list(FIELD_DIVERSION))
	champion = None
	if code != APIS_CODENAME:
		normal["ChampionID"] = FIELD_INLINE_CHAMPION
		champion = dict(normal, ID=FIELD_INLINE_CHAMPION, ChampionID=0)
	return {"ChampionGenPercentage": threshold, "Controls": normal, "Champion": champion}


# ================
# client_field_population
#
# The field nests from the client's placements alone, in the same
# Version-2 envelope project_population writes. One outdoor placement
# of an admitted species is one nest standing on its point, with the
# evidence's commonest home radius and spawn spread, holding one monster,
# with the synthesized ordinary controls. Nest identities are sequential over the sorted placements,
# so a rebuild of the pinned client writes the same file. This is the
# field whether or not the database export is named (#5845): the export
# enriches the matching species' skills and drops, never the nests.
# Its dungeon placements stay out, so a dungeon's own import keeps
# placing its hives (the database's MOB_SD_OSIRIS_3 lesson, #5839),
# and only MOB_SD_ placements reach here, so the Qin-Shi family's
# field-world species never join this file (#5841).
# ================
def client_field_population(placements, refs):
	ordered = sorted((p for p in placements if p[0] in refs and not p[1] & DUNGEON_REGION_BIT),
		key=lambda p: (p[1], p[0], p[2], p[3], p[4]))
	rows = []
	for nest_id, (code, region, x, y, z) in enumerate(ordered, 1):
		rows.append({
			"Codename": code, "NestID": nest_id, "WorldID": FIELD_WORLD, "RegionID": region,
			"X": x, "Y": y, "Z": z, "Radius": CLIENT_NEST_RADIUS,
			"GenerateRadius": CLIENT_NEST_GENERATE_RADIUS, "MaxCount": 1,
			"RespawnDelayMinSec": CLIENT_NEST_RESPAWN_MIN_SEC,
			"RespawnDelayMaxSec": CLIENT_NEST_RESPAWN_MAX_SEC,
			"Respawn": True, "InitialDir": 0,
			**client_field_tactics(code, region, x, y, z),
		})
	return {"Version": 2, "Rows": rows}


# ================
# client_outdoor_regions
#
# The field seed sectors from the client alone: the field half of
# stage 1's seeds (import_vsro_alexandria), the sectors the admitted
# species' outdoor placements stand in. The export's tomb sectors
# join through spawn_regions, never instead of these (#5845).
# ================
def client_outdoor_regions(vsro_root):
	with open(Path(vsro_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		source = later_tables.Archive.media(media, tables.archive_index(media))
		later = later_tables.characters(source)
		placements = npcpos_placements(source.file("npcpos.txt"), later)
	admitted = select_references(later, {code: [FIELD_FAMILY] for code in client_claimed_codes(placements)})
	return {(region & 255, region >> 8) for code, region, x, y, z in placements
		if code in admitted and not region & DUNGEON_REGION_BIT}


# ================
# allocate_identities
#
# The generic allocator, owned by published_ids; kept under this name for
# the importers and tests that call it here.
# ================
allocate_identities = published_ids.allocate_identities


# ================
# tree_characters
#
# Every character row the tree's characterdata shards hold but own's:
# native rows and every earlier layer's. own is the import's own shard,
# which its rebuild rewrites. An import allocates above these rows and
# never stages one of their codenames again (one codename, one row).
# own None leaves no shard out (an import with no shard of its own).
# ================
def tree_characters(tree, own):
	return later_tables.Archive.game(tree).rows("characterdata.txt", excluding=own_shards(own))


# ================
# tree_skills
#
# Every full-width skill row the tree's skilldata index lists but own's,
# the same rule for skills: the rows an import's skill merge numbers
# above and never restages. own None leaves no shard out: the fortress
# import (#5435) reads every skill row to map names onto native ids.
# ================
def tree_skills(tree, own):
	rows = later_tables.Archive.game(tree).rows("skilldata.txt", excluding=own_shards(own), width=SKILL_COLUMNS)
	return [row for row in rows if len(row) == SKILL_COLUMNS]


# ================
# own_shards
#
# The shards a tree read leaves out: an import's own, or none. A None own
# reached later_tables.files as a shard name and failed the 747f0f596
# release's variant build (fold_ascii(None)).
# ================
def own_shards(own):
	return () if own is None else (own,)


# ================
# allocate_characters
#
# allocate_identities for character rows under the published pin of the
# object space (published_ids.overlay): characters and items share it, so a
# monster never takes an id a released item holds. A staging remembers
# only its own last build; when live was built in another staging, a code
# added since (the v1.696 pets of #3572, sorting before MOB_SD_*) took
# published ids and moved 39 Arabia monsters up by 18, which the host's
# catalogue gate refused (r201). So a remembered id a row in the tree now
# holds is given up here rather than refused, unlike published_ids.allocate.
# ================
def allocate_characters(occupied, codes, previous, pinned=None):
	return published_ids.allocate_unheld(published_ids.OBJECTS, occupied, codes, previous, pinned)


# ================
# add_native_client_skills
#
# A monster may use a basic skill (SKILL_PUNCH_01) the database projection
# does not list because it is not monster-specific. When the later client's own
# row for that ID names a native skill, it joins by codename and the native
# record wins. Anything else stays missing, and merge_skills refuses it.
# load_client reads the later client's skill rows by ID, and only when needed.
# ================
def add_native_client_skills(source, needed, native, load_client):
	missing = sorted(set(needed) - {int(row[1]) for row in source})
	if not missing:
		return source
	native_codes = {row[3] for row in native if row[0] == "1"}
	client = load_client()
	return source + [client[identity] for identity in missing if identity in client and client[identity][3] in native_codes]


# ================
# skill_closure
#
# id -> row of the needed skills and every skill they reach through their
# MSKILL original and chain link (columns 6 and 9), from source rows. A
# skill whose codename is in native_codes is the native one and its links
# are not followed. A link no source row holds refuses: the importer
# (merge_skills) and the avatar packer (pack_avatars.pack_pets) walk the
# same closure, so what the packer ships is what the importer needs.
# ================
def skill_closure(source, needed, native_codes=()):
	by_id = {int(row[1]): row for row in source}
	selected, pending = {}, list(needed)
	while pending:
		identity = int(pending.pop())
		if not identity or identity in selected:
			continue
		if identity not in by_id:
			raise ValueError(f"missing monster skill dependency {identity}")
		row = by_id[identity]
		selected[identity] = row
		if row[3] not in native_codes:
			pending.extend(int(row[column]) for column in SKILL_LINK_COLUMNS if int(row[column]))
	return selected


# The MSKILL original and chain link columns of a skilldata row.
SKILL_LINK_COLUMNS = (6, 9)


# ================
# skill_summon_ref_cells
#
# The cells of a skill row that hold summon references: the ssou
# parameter's nine four-word records (reference, grade, minimum,
# maximum), the first word of each. The server reads the same records
# (encodedUniqueSummon); until an import renumbers them, a reference
# names a character in the later client's identity space, never the
# tree's. A row whose tail holds no ssou tag has no summon, and a
# truncated record refuses rather than reading past the row.
# ================
def skill_summon_ref_cells(row):
	for at in range(SKILL_ENCODED_TAIL, len(row)):
		if row[at] != str(SUMMON_TAG):
			continue
		if len(row) < at + 1 + SUMMON_RECORDS * 4:
			raise ValueError("truncated summon parameter")
		return [at + 1 + slot * 4 for slot in range(SUMMON_RECORDS)]
	return []


# The encoded parameter tail of a skilldata row starts at this cell;
# the ssou tag and the number of summon records it carries.
SKILL_ENCODED_TAIL = 69
SUMMON_TAG = 0x73736F75
SUMMON_RECORDS = 9


# ================
# merge_skills
#
# MSKILL originals and chain links are real skill IDs. Resolve the closure
# before allocating anything; never assume two versions share an identity.
# ================
def merge_skills(native, source, needed, previous):
	by_code = {row[3]: row for row in native if row[0] == "1"}
	selected = skill_closure(source, needed, by_code)
	occupied = {int(row[1]) for row in native}
	identity_map, added = {}, []
	new_codes = [row[3] for _, row in sorted(selected.items()) if row[3] not in by_code]
	# Skills a character learns are held by id: the skill pin keeps them.
	# A remembered id another shard now holds moves (allocate_unheld).
	allocated = published_ids.allocate_unheld(published_ids.SKILLS, occupied, new_codes, previous)
	for source_id, row in sorted(selected.items()):
		code = row[3]
		if code in by_code:
			identity_map[source_id] = int(by_code[code][1])
			continue
		identity_map[source_id] = allocated[code]
	for source_id, row in sorted(selected.items()):
		if row[3] in by_code:
			continue
		converted = list(row)
		converted[1] = str(identity_map[source_id])
		for column in (6, 9):
			if int(row[column]):
				converted[column] = str(identity_map[int(row[column])])
		if any(int(row[column]) for column in (40, 41, 42)):
			raise ValueError("monster skill unexpectedly has player prerequisites")
		added.append(converted)
	return added, identity_map


# ================
# drop_symboled_rows
#
# Table rows minus the ones whose second field names a dropped symbol.
# Both off-paths remove owned name rows this way: the full-off path with
# the marker's whole list, a family-off rebuild with only the stale part.
# ================
def drop_symboled_rows(rows, symbols):
	return [r for r in rows if len(r) < 2 or r[1] not in symbols]


# ================
# add_monsters
# ================
def add_monsters(vsro_root, native, output, source_root=None):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("monster overlay must be separate from native extraction")
	marker = output / MARKER
	prior = read_json(marker) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		return stage_monsters(variant, vsro_root, source_root, marker, prior)


# ================
# remove_monsters
#
# The off path: the presentation rows and name texts the marker records,
# the shards and their index lines, the populations and the loot file.
# ================
def remove_monsters(variant, prior, marker):
	if prior:
		effects.reap_later_effects(variant, prior)
		names = variant_tables.text_path("textdataname.txt")
		variant.write(names, encode_rows(drop_symboled_rows(characters.translation_rows(variant.read(names)),
			set(prior.get("nameSymbols", [])))))
	for name in (CHARACTER_SHARD, SKILL_SHARD, *(family["File"] for family in FAMILIES), EQUIPMENT_FILE):
		if variant.laid_file(variant_tables.text_path(name)) is not None:
			variant.remove(variant_tables.text_path(name))
	variant_tables.unlist_shard(variant, "characterdata.txt", CHARACTER_SHARD)
	variant_tables.unlist_shard(variant, "skilldata.txt", SKILL_SHARD)
	marker.unlink(missing_ok=True)


# ================
# write_populations
#
# Each family's population file: written when the family built one this
# run, else removed.
# ================
def write_populations(variant, populations):
	for family in FAMILIES:
		game_path = variant_tables.text_path(family["File"])
		if family["Name"] in populations:
			variant.write(game_path, (json.dumps(populations[family["Name"]]) + "\n").encode())
		elif variant.laid_file(game_path) is not None:
			variant.remove(game_path)


# ================
# stage_monsters
#
# The pass add_monsters runs over the variant: the field population (and
# the export's families) staged, or (field off) a previous build reaped.
# ================
def stage_monsters(variant, vsro_root, source_root, marker, prior):
	enabled = [family for family in FAMILIES if family_enabled(family)]
	field = FIELD_FAMILY in enabled
	for family in enabled:
		if family is not FIELD_FAMILY and not field:
			# The family's drop rules ride the cap-110 loot catalogue the
			# field flag builds (cap110_rewards), so the build refuses it
			# without the field, as the server does for the Pharaoh tombs.
			raise ValueError(f"{family['Flag']} requires {FLAG}")
	if not field:
		remove_monsters(variant, prior, marker)
		return {"enabled": False}
	# The database export is optional (#3246): named, it is pinned and
	# enriches; unnamed, the field family builds from the client alone
	# and the other families - whose worlds are the export's - refuse.
	named = source_root or build_env.setting(SOURCE_ENV)
	if named:
		source_root = Path(named)
		require_pinned_export(source_root)
		spawns = read_json(source_root / "all-spawns.json")
		nests = {r["dwNestID"]: r for r in read_json(source_root / "Tab_RefNest.json")}
		for row in spawns:
			row["champion_percent"] = nests[row["nest_id"]]["nChampionGenPercentage"]
		tactics = {r["dwTacticsID"]: r for r in read_json(source_root / "Tab_RefTactics.json")}
		hives = {r["dwHiveID"]: r for r in read_json(source_root / "Tab_RefHive.json")}
		source_skills = skill_database.project_database_rows(read_json(source_root / "vsro-outdoor-monster-skills.json"))
	else:
		source_root = None
		for family in enabled:
			if family is not FIELD_FAMILY:
				raise ValueError(f"{family['Flag']} requires the monster database export ({SOURCE_ENV}); "
					"the client tables carry the field alone")
	with open(Path(vsro_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		index = tables.archive_index(media)
		# ================
		# read
		# ================
		read = later_tables.Archive.media(media, index)
		later = later_tables.characters(read)
		claims = {}
		claimed = {}
		placements = npcpos_placements(read("npcpos.txt"), later)
		client_codes = client_claimed_codes(placements)
		if source_root is not None:
			for family in enabled:
				claimed[family["Name"]] = family_codes(spawns, family)
				for code in claimed[family["Name"]]:
					claims.setdefault(code, []).append(family)
			# The client's placed species keep their field claim beside
			# the export's: naming the export must not unstage a species
			# the field stands on (#5845).
			claimed[FIELD_FAMILY["Name"]] |= client_codes
			for code in client_codes:
				if FIELD_FAMILY not in claims.setdefault(code, []):
					claims[code].append(FIELD_FAMILY)
		else:
			for code in client_codes:
				claims[code] = [FIELD_FAMILY]
		refs = select_references(later, claims)
		if not refs:
			raise ValueError("no ordinary level 100-110 Alexandria field monsters")
		# refs stays whole for the population (nests name codenames);
		# staged is what this shard writes and numbers.
		staged = staged_references(variant, refs)
		occupied = published_ids.occupied_objects(variant, (CHARACTER_SHARD,))
		allocated = allocate_characters(occupied, sorted(staged), prior.get("characters", {}))
		for code, row in sorted(staged.items()):
			row[1] = str(allocated[code])
		native_skills = tree_skills(variant, SKILL_SHARD)
		needed = {int(s) for r in staged.values() for s in r[89:99] if int(s)}
		# ================
		# load_client_skills
		#
		# The client's skills as the client reads them: its encrypted
		# skilldataenc set (skilldata_enc.py), whose plain twin is an older
		# copy that lacks the Egypt field monsters' own skills.
		# ================
		def load_client_skills():
			rows = skill_tables.client_skill_rows(read)
			return {int(r[1]): r for r in rows if len(r) > 3 and r[1].isdigit()}
		if source_root is None:
			# The client is its own skill source: its monsters name its
			# own skill rows, joined by codename exactly as the export's
			# projection is.
			source_skills = list(load_client_skills().values())
		else:
			source_skills = add_native_client_skills(source_skills, needed, native_skills, load_client_skills)
		added, skill_map = merge_skills(native_skills, source_skills, needed, prior.get("skills", {}))
		for row in staged.values():
			row[89:99] = [str(skill_map[int(s)]) if int(s) else "0" for s in row[89:99]]
		populations = {}
		# The field is the client's placements whether or not the export
		# is named (#5845): only the field family's own admission decides
		# which placed species stand, so the file is byte-identical in
		# both builds and the extra-nest anchors generated against it
		# keep their source nests. The export's families project below.
		field_refs = {code: refs[code] for code in client_codes
			if code in refs and family_admits(FIELD_FAMILY, code, later[code])}
		populations["field"] = client_field_population(placements, field_refs)
		if source_root is not None:
			for family in enabled:
				if family is FIELD_FAMILY:
					continue
				elif family is TOMB_FAMILY:
					populations[family["Name"]] = project_population(spawns, refs, tactics, hives, family["Worlds"],
						strict=True)
				else:
					# The newer families share their worlds and prefixes with
					# mechanism species outside their windows, so their
					# strictness answers for the in-window claims only.
					populations[family["Name"]] = project_population(spawns, refs, tactics, hives, family["Worlds"],
						strict=True, codes=family_strict_codes(family, claimed[family["Name"]], later),
						carry_spawn_type=family["CarrySpawnType"])
		population = populations["field"]
		# Sorted by identity: the codename set has no stable order, and a
		# rebuild should write the same bytes.
		variant.write(variant_tables.text_path(CHARACTER_SHARD), encode_rows(sorted(staged.values(), key=lambda row: int(row[1]))))
		variant.write(variant_tables.text_path(SKILL_SHARD), encode_rows(added))
		variant_tables.list_shard(variant, "characterdata.txt", CHARACTER_SHARD)
		variant_tables.list_shard(variant, "skilldata.txt", SKILL_SHARD)
		write_populations(variant, populations)
		base_text = variant.read(variant_tables.text_path("textdataname.txt"))
		known = {r[1] for r in characters.translation_rows(base_text) if len(r) > 1}
		wanted = {r[5] for r in staged.values()} - known
		texts = [[r[0], r[1], r[2], "", "", r[5], r[4], r[7], r[8], r[9], ""] for r in read.rows("textdata_object.txt", characters.translation_rows, width=10) if len(r) >= 10 and r[1] in wanted]
		if wanted - {r[1] for r in texts}:
			raise ValueError("missing field monster names")
		# Name rows a family that is off this build owned leave with it: the
		# marker's list is the previous build's owned set; a symbol stays
		# owned while a current reference still names it.
		stale_names = set(prior.get("nameSymbols", [])) - {r[5] for r in staged.values()}
		if stale_names:
			base_text = encode_rows(drop_symboled_rows(characters.translation_rows(base_text), stale_names))
		variant.write(variant_tables.text_path("textdataname.txt"), characters.append_rows(base_text, texts))
		# Same rule for the characterinfo rows: a species no longer
		# referenced loses its row, one still referenced keeps it.
		effect_prefixes = tuple(prefix for family in enabled for prefix in family["Prefixes"])
		presentation = effects.stage_later_effects(effects.LaterEffects(variant, effects.later_skill_effect_text(read),
			{r[3] for r in added}, lambda code: code.startswith(effect_prefixes), staged, prior))
		from cap110.cap110_monster_loot import stage_field_equipment
		loot_count = stage_field_equipment(variant, source_root)
		summary = {"enabled": True, "characters": {c: int(r[1]) for c, r in staged.items()}, "skills": {r[3]: int(r[1]) for r in added}, "nests": len(population["Rows"]), "regions": sorted({r["RegionID"] for r in population["Rows"]}),
		# The stage pass's own fields, whole (stage_later_effects): its
		# characterInfo is this build's owned set, so a family switched
		# off shrinks it; animationBases and effectBases stay unions, the
		# reap lists only the full-off path (reap_later_effects) removes.
		# Picking fields here by hand once dropped effectBases, and the
		# off path left every inserted stage behind (#4730).
		**presentation,
			# Owned names follow characters.owned_name_symbols
			# (#3767): the old union with the base table claimed rows
			# this build never added, and the off reap drops them.
			"nameSymbols": characters.owned_name_symbols(texts, prior.get("nameSymbols", []),
				{r[5] for r in staged.values()})}
		summary["equipmentLootRows"] = loot_count
		tomb_population = populations.get("pharaoh")
		summary["tombNests"] = len(tomb_population["Rows"]) if tomb_population else 0
		summary["tombRegions"] = sorted({r["RegionID"] for r in tomb_population["Rows"]}) if tomb_population else []
		# Per-family nest and region report: consumers (the tomb floors)
		# read their family's slice from here; the regions follow the
		# projected nests, never a pinned list.
		summary["families"] = {family["Name"]: {
			"nests": len(populations[family["Name"]]["Rows"]),
			"regions": sorted({r["RegionID"] for r in populations[family["Name"]]["Rows"]})}
			for family in enabled}
		# The drop assignments are optional (#1745 D3): an export without
		# them builds the native loot posture, and the marker says which.
		# A client-only build (#3246) is the same posture with no export
		# at all; the marker names the client as its source instead of a
		# backup hash it never read.
		from cap110.cap110_monster_loot import ASSIGNMENTS_NAME, has_assignments
		summary["equipmentLoot"] = "vsro" if has_assignments(source_root) else "native"
		if source_root is None:
			summary["source"] = "client"
		else:
			summary["sourceBackupSha256"] = read_json(source_root / "summary.json")["backup_sha256"]
			snapshot = ["all-spawns.json", "Tab_RefNest.json", "Tab_RefTactics.json", "Tab_RefHive.json",
				"vsro-outdoor-monster-skills.json", "vsro-outdoor-drop-classes.json", "vsro-outdoor-rare-classes.json"]
			if has_assignments(source_root):
				snapshot.append(ASSIGNMENTS_NAME + ".json")
			summary["snapshotHashes"] = {name: sro_pk2.digest((source_root / name).read_bytes()) for name in snapshot}
		# Sorted keys: the claims (and so refs) follow set order, which moves
		# with each process's hash seed, so an unsorted marker changed bytes
		# on every rebuild of an unchanged variant (the identities do not).
		write_atomically(marker, (json.dumps(summary, indent=2, sort_keys=True) + "\n").encode())
		return summary


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", required=True)
	parser.add_argument("--native-root", required=True)
	parser.add_argument("--output", required=True)
	parser.add_argument("--source-root",
		help=f"the monster database export (else {SOURCE_ENV}, else the client alone)")
	args = parser.parse_args()
	# Off, add_monsters only removes its owned outputs and reads no archive.
	if build_env.switch(FLAG):
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	print(json.dumps(add_monsters(args.vsro_root, args.native_root, args.output, args.source_root), indent=2))
