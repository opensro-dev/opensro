"""
===========================================================================

arabia_import.py - the Arabia continent from the v1.696 client + ISRO-R

PORT-ONLY, NOT NATIVE. Off unless SRO_ARABIA is "1", "on" or "true".
Called by build_alexandria_variant.py after the Sky Temple fields,
inside the Alexandria variant build; the server reads the population
only while its own SRO_ARABIA is on. Build and server must agree.

The sources are the operator's own, never committed: the v1.696 client
(SRO_V1696_ROOT, default inputs/sro_1696 beside the game root) for the
continent's regions, terrain, models and character rows, and the
ISRO-R nest extraction (SRO_ARABIA_NESTS, arabia-population.json; no
default, as the other later worlds' exports have none) for the
authored nests, tactics and champions. When
scripts/data/v1696_archive_pins.json exists (the mall-avatar import's pin
file, #3250) the client archives are verified against it before
anything reads them; the nest file's sha256 is recorded in the marker
on every run.

What the sources author, and what this import does with them:

	regions   every RN_ARABIA_* region of the client regioncode (264:
	          town, the three fields, Petra, the Baghdad dungeon and
	          the garden), plus the one region its refregion places in
	          Arabia and its regioncode omits - the coast valley below
	          Baghdad's south gate (21851, x91 y85), whose code row is
	          authored from a family neighbour's (265 in all). The
	          ISRO-R backup binds only 173 of them; the reconciliation
	          is explicit - terrain, navmesh, tile and object
	          catalogues merge for every sector the client built (264:
	          the boss lair is a dungeon-bit region with no sector
	          files anywhere; its ground is its DOF template, below),
	          nests land only where the authored population names them.
	monsters  the 51 MOB_AR_*/MOB_ARABIA_* kinds the authored nests
	          place, converted from the client's characterdata at
	          their authored levels 120-130. Kinds the nests never
	          place stay out, as the Sky Temple's unplaced kinds do.
	nests     the extraction's authored rows, projected into the
	          population envelope the cap-110 families use: the town
	          and fields in world 1, the dungeon (spawn kind 1) in
	          world 112, and - while the extraction carries them -
	          the Kalia hideout's nests in world 113, whose ground
	          stages with them (the later client's dungeoninfo row 25:
	          the Bagh_mong DOF template, the region's AINavData and
	          the template's block through the resource closure) and
	          leaves when they do; an extraction without them builds
	          byte-identical to before. The two uniques whose points share an
	          overwrite cap (MOB_ARABIA_KARKADANN, MOB_ARABIA_MUSTAFA)
	          project onto the loader's hive key with the authored
	          cap, the shared-cap projection the extraction asked
	          for. One family's inverted delay pair (7, 1) authors a
	          fixed delay - the native draw widens only upward - and
	          is stored as (min, min), the identical draw.
	npcs      Baghdad's authored NPC rows, plus the NPC placements the
	          client's own npcpos names inside the continent, riding
	          the NPC pass: character rows, npcpos standings, talk
	          rows and name texts; the talk strings join
	          textquest.txt, the table the native client keeps its
	          own SN_NPC_*_BS/_PS rows in. A placement whose kind no text
	          table of either client names is skipped and logged:
	          the later client plants event props (a circus bear)
	          whose name keys exist nowhere. Their shops do not
	          ride: a store sells only when it is a native one (the
	          Alexandria rule), and Baghdad's stores are not.
	gates     the dungeon chain stands as authored (its town portal
	          building, absent from the source, is authored beside
	          its arrival); the shipped world reaches Baghdad on the
	          source's own links, and Jangan is authored beside them,
	          see arabia_gates.py. Worlds 114-115 (Petra, garden)
	          carry no nests in either source and stay unregistered;
	          their regions import with the map. The boss lair (world
	          113, the Kalia hideout) is the nests exception above; its
	          gate rides the gates step, and the server admits the
	          world only under its own SRO_BAGHDAD_DUNGEON switch.

Turning the flag off removes the shards, the population, the NPC
standings and talk rows, the copied files and the owned table rows
(the marker lists them); the gate tables and catalogues need no
reaping because the variant build rewrites them from the native
tables on every run.

===========================================================================
"""
import argparse
import collections
from contextlib import ExitStack
import hashlib
import json
from pathlib import Path

from content import later_sectors
from content import alexandria_npcs as characters
from variant import variant_gates
from cap110 import cap110_monsters as monsters
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from core import sro_pk2
from content.alexandria_map_tables import native_text_row, overview_box
from content.arabia_map_tiles import (
	import_map_labels,
	import_map_tiles,
	map_tile_paths,
	remove_map_labels,
	restore_map_tiles,
)
from content import arabia_quest_items
from content import arabia_quest_tables
from content import later_tables
from content.arabia_gates import building_model_seeds, prepare_gates
from content.arabia_people import later_speech_texts, npc_placements
from core.atomic_write import write_atomically
from content import skytemple_import as sky
from content import variant_tables
from core import game_tree
from build.isror_nest_table import require_native_nest_table
from content.later_world_import import missing_export
from core.sro_paths import trees_overlap
from core import build_env
from content.skytemple_gates import format_coord

FLAG = "SRO_ARABIA"
NESTS_ENV = "SRO_ARABIA_NESTS"
MARKER = ".opensro-arabia.json"
MAPINFO_TABLE = "worldmap_mapinfo.txt"
# The 200000 identity band: 120000 is the cap-110 family's, 130000 the
# pet import's (140000/150000 held for its later sources), 160000 the
# Sky Temple's, 170000 Jupiter's, 180000 the second hunting grounds',
# 190000 the GOD temples'. One importer owns one shard file in a build.
CHARACTER_SHARD = "characterdata_200000.txt"
SKILL_SHARD = "skilldata_200000.txt"
POPULATION_FILE = "arabia-monsters.txt"

REGION_PREFIX = "RN_ARABIA_"
# refregion names the same continents without regioncode's RN_ prefix.
REFREGION_PREFIX = "ARABIA_"
REGION_FAMILIES = ("TOWN", "FIELD_01", "FIELD_02", "FIELD_03", "PETRA", "DUNGEON", "GARDEN")
# Regioncode's placeholder for a region it never named.
REGION_PLACEHOLDER = sky.REGION_PLACEHOLDER
# The regions the later client's refregion places in Arabia and its
# regioncode omits: 21851 (x91 y85) is the coast valley below Baghdad's
# south gate, and the only ARABIA_* refregion id without a code row. The
# client built its sector and navmesh all the same; without the region
# the town's gate opened onto unbuilt ground (the dead end reported
# 2026-11-30, ../research/findings/arabia-travel-routes-v1696.md).
EXTRA_REGIONS = {21851: "FIELD_03"}
KIND_PREFIXES = ("MOB_AR_", "MOB_ARABIA_")
FIRST_LEVEL = 120
LAST_LEVEL = 130
ARABIA = sky.Family(CHARACTER_SHARD, SKILL_SHARD, POPULATION_FILE, MARKER, REGION_PREFIX)
FIELD_WORLD = 1
DUNGEON_WORLD = 112
HIDEOUT_WORLD = 113
HIDEOUT_REGION = 32793
# The hideout's ground (the later client's own binding, v1.696
# Data.pk2 dungeon\Dungeoninfo.txt row 25 -> Dungeon\Arabia\Bagh_mong\
# bagh_mong_boss.dof, and the DOF's embedded generalRegionId is this
# region): the template beside the table, the region's AINavData and
# the template's block, staged only while the extraction carries
# hideout nests (below). Archive names are the archive index's folded
# keys; the DOF's written path is the dungeonInfo probe's own casing.
HIDEOUT_DOF_ARCHIVE = "dungeon/arabia/bagh_mong/bagh_mong_boss.dof"
HIDEOUT_DOF_PATH = "Data/dungeon/Arabia/Bagh_mong/bagh_mong_boss.dof"
HIDEOUT_NAV_ARCHIVE = f"navmesh/ainavdata_{HIDEOUT_REGION}.dat"
HIDEOUT_NAV_PATH = f"Data/navmesh/ainavdata_{HIDEOUT_REGION}.dat"
HIDEOUT_BLOCK_SEED = "res/dun/arabia/bagh_mong/bagh_mong_boss.bsr"
HIDEOUT_BLOCK_PATH = "Data/res/dun/arabia/bagh_mong/bagh_mong_boss.bsr"
HIDEOUT_GROUND_PATHS = (HIDEOUT_DOF_PATH, HIDEOUT_NAV_PATH, HIDEOUT_BLOCK_PATH)
# The population envelope's tactics shape (cap110_monsters.tactics_controls);
# an extraction row naming anything else is a contract break, refused.
CONTROL_KEYS = {
	"ID", "ObjectID", "AIQoS", "MaxStamina", "StaminaVariance", "SightRange",
	"AggressType", "AggressData", "ChangeTarget", "HelpRequest", "HelpResponse",
	"BattleStyle", "BattleStyleData", "DiversionBasis", "DiversionKeepBasis",
	"KeepDistance", "KeepDistanceData", "TraceType", "TraceBoundary", "TraceData",
	"HomingType", "HomingData", "AggressOnHoming", "FleeType", "ChampionID",
	"Flags", "DiversionBasisData", "DiversionKeepBasisData",
}
ROW_KEYS = {
	"Codename", "NestID", "WorldID", "RegionID", "X", "Y", "Z", "Radius",
	"GenerateRadius", "MaxCount", "RespawnDelayMinSec", "RespawnDelayMaxSec",
	"Respawn", "InitialDir", "SpawnType", "ChampionGenPercentage", "Controls",
	"Champion", "HiveKey", "HiveMaxCount",
}


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# nests_path
#
# The authored nest extraction SRO_ARABIA_NESTS names. It is operator
# data with no default, like every later world's population export: a
# default into ../research only exists on a maintainer's machine, and a
# contributor met it as a FileNotFoundError deep in the variant build.
# ================
def nests_path(env=None):
	configured = build_env.setting(NESTS_ENV, env)
	if not configured:
		raise missing_export(FLAG, NESTS_ENV, "the Arabia nest extraction (arabia-population.json)")
	return Path(configured)


# ================
# continent_regions
#
# {region id: family} of the RN_ARABIA_* regioncode rows, plus the
# EXTRA_REGIONS the later refregion places in Arabia without a code row
# of its own. Every family the issue names must be present in the
# regioncode; an unknown suffix is a contract break, refused by name
# rather than silently dropped.
# ================
def continent_regions(regioncode_rows):
	regions = {}
	for row in regioncode_rows:
		if len(row) < 3 or not row[1].isdigit():
			continue
		code = row[2].strip()
		if not code.startswith(REGION_PREFIX):
			continue
		suffix = code[len(REGION_PREFIX):]
		family = next((name for name in REGION_FAMILIES
			if suffix == name or suffix.startswith(name + "_")), None)
		if family is None:
			raise ValueError(f"v1.696 regioncode names an unknown Arabia family: {code}")
		regions[int(row[1])] = family
	missing = [name for name in REGION_FAMILIES if name not in regions.values()]
	if missing:
		raise ValueError(f"v1.696 regioncode lacks Arabia families: {missing}")
	# After the family check, so a regioncode that lost a whole family
	# still refuses instead of being covered by the authored rows.
	regions.update(EXTRA_REGIONS)
	return regions


# ================
# require_refregion
#
# The later client's refregion must still place every EXTRA_REGIONS id
# in its Arabia family: the import authors the region's code row from a
# neighbour, so a source that stopped naming it there is a contract
# break, refused by name rather than shipped under a guessed family.
# ================
def require_refregion(refregion_rows):
	for region, family in sorted(EXTRA_REGIONS.items()):
		code = REFREGION_PREFIX + family
		if any(len(row) >= 4 and row[0] == str(region) and row[3].strip() == code
			for row in refregion_rows):
			continue
		raise ValueError(f"v1.696 refregion does not name region {region} {code}")


# ================
# authored_region_rows
#
# A region code row for each EXTRA_REGIONS id the later regioncode omits:
# a region of the same family's row, copied (every coast region carries
# RN_ARABIA_FIELD_03, so the copied code name is an inference) with its
# id replaced. Authored only where the variant's current row is absent or
# a placeholder, the rule every imported row follows.
# ================
def authored_region_rows(later_rows, current_by_id):
	present = {row[1] for row in later_rows if len(row) > 1}
	rows = []
	for region, family in sorted(EXTRA_REGIONS.items()):
		if current_by_id.get(str(region), [0, 0, REGION_PLACEHOLDER])[2] != REGION_PLACEHOLDER:
			continue
		if str(region) in present:
			continue
		code = REGION_PREFIX + family
		template = next((list(row) for row in later_rows
			if len(row) >= 4 and row[1].isdigit() and row[2].strip() == code), None)
		if template is None:
			raise ValueError(f"v1.696 regioncode has no {code} row to copy for region {region}")
		template[1] = str(region)
		rows.append(template)
	return rows


# ================
# project_row
#
# One authored nest row into the population envelope (cap110.go's
# cap110Nest keys, nothing else). The extraction's bookkeeping columns
# (Continent, NestFlag, Hive) are consumed here: a nest flag or an
# unprojectable hive refuses the row by id; an overwrite cap projects
# onto the loader's hive key under the kind's own codename.
# ================
def project_row(row, regions):
	for key in ("Codename", "NestID", "WorldID", "RegionID", "Controls"):
		if key not in row:
			raise ValueError(f"Arabia nest row lacks {key}: {row.get('NestID')}")
	if row.get("NestFlag"):
		raise ValueError(f"Arabia nest {row['NestID']} carries a nest flag the projection refuses")
	if set(row["Controls"]) != CONTROL_KEYS:
		raise ValueError(f"Arabia nest {row['NestID']} tactics name {sorted(set(row['Controls']) - CONTROL_KEYS)}")
	champion = row.get("Champion")
	if champion is not None and set(champion) != CONTROL_KEYS:
		raise ValueError(f"Arabia nest {row['NestID']} champion tactics are malformed")
	if int(row["WorldID"]) not in (FIELD_WORLD, DUNGEON_WORLD, HIDEOUT_WORLD):
		raise ValueError(f"Arabia nest {row['NestID']} names world {row['WorldID']}")
	if int(row["RegionID"]) not in regions:
		raise ValueError(f"Arabia nest {row['NestID']} names region {row['RegionID']} outside the client continent")
	projected = {key: row[key] for key in ROW_KEYS if key in row}
	hive = row.get("Hive") or {}
	overwrite = int(hive.get("OverwriteMaxTotalCount") or 0)
	if overwrite:
		projected["HiveKey"] = row["Codename"]
		projected["HiveMaxCount"] = overwrite
	elif hive.get("KeepMonsterCountType"):
		raise ValueError(f"Arabia nest {row['NestID']} hive keeps a count the projection cannot carry")
	if int(projected.get("RespawnDelayMaxSec") or 0) < int(projected.get("RespawnDelayMinSec") or 0):
		# An inverted pair authors a fixed delay, not an interval:
		# the native delay draw widens only upward from the first
		# value, so a smaller second value can never draw. Stored
		# as (min, min), which draws the identical delay; the
		# loader's ordered-pair invariant stands for every family.
		projected["RespawnDelayMaxSec"] = projected["RespawnDelayMinSec"]
	return projected


# ================
# load_nests
#
# The extraction split for the import: the projected monster rows of
# the population envelope, the authored NPC rows (consumed by the NPC
# pass below), and the hive-capped nest ids the projection carried.
# A row whose codename is neither a monster kind nor an NPC refuses
# the whole file: a partial population must not reach gameplay.
# ================
def load_nests(path, regions):
	raw = Path(path).read_bytes()
	data = json.loads(raw)
	rows = data.get("rows") if isinstance(data, dict) else None
	if not isinstance(rows, list) or not rows:
		raise ValueError(f"{path} is not an Arabia nest extraction")
	require_native_nest_table(data.get("nestTable"), f"Arabia nest extraction {path}")
	seen, monster_rows, npc_rows, capped, normalised = set(), [], [], [], []
	for row in rows:
		projected = project_row(row, regions)
		if projected["NestID"] in seen:
			raise ValueError(f"Arabia nest id {projected['NestID']} is authored twice")
		seen.add(projected["NestID"])
		if projected["Codename"].startswith(KIND_PREFIXES):
			monster_rows.append(projected)
			if "HiveKey" in projected:
				capped.append(projected["NestID"])
			if int(row.get("RespawnDelayMaxSec") or 0) < int(row.get("RespawnDelayMinSec") or 0):
				normalised.append(projected["NestID"])
		elif projected["Codename"].startswith("NPC_"):
			npc_rows.append(row)
		else:
			raise ValueError(f"Arabia nest {projected['NestID']} names {projected['Codename']}, "
				"neither an Arabia monster kind nor an NPC")
	monster_rows.sort(key=lambda row: row["NestID"])
	return {
		"sha256": hashlib.sha256(raw).hexdigest(),
		"source": data.get("source"), "sourceSha256": data.get("sourceSha256"),
		"monsters": monster_rows, "npcs": npc_rows, "hiveCapped": sorted(capped),
		"delaysNormalised": sorted(normalised),
	}


# ================
# build_population
#
# The monster nests in the Version-2 envelope the cap-110 populations
# use, in authored nest order, so a rebuild of the same sources writes
# the same file.
# ================
def build_population(monster_rows):
	return {"Version": 2, "Rows": monster_rows}


# ================
# select_kinds
#
# The placed kinds, converted to the v1.150 layout. A placed monster
# outside the authored level window is a data-contract break, refused
# by name rather than silently dropped or admitted. NPC rows convert
# without the window (their levels are the client's own business).
# ================
def select_kinds(later, codes, window):
	refs = {}
	for code in sorted(codes):
		row = later.get(code)
		if row is None:
			raise ValueError("placed character has no later character row: " + code)
		if window:
			level = int(row[57])
			if not FIRST_LEVEL <= level <= LAST_LEVEL:
				raise ValueError(f"placed monster {code} is level {level}, outside {FIRST_LEVEL}-{LAST_LEVEL}")
		refs[code] = characters.convert_character(row)
	return refs



#============================================================================
# The import
#============================================================================

# ================
# remove_owned
#
# The off path is the Sky Temple family's one implementation
# (skytemple_import.remove_owned) over Arabia's shard names and
# region prefix; the speech, chat and standing sets this import's
# marker records ride the same reap.
# ================
def remove_owned(variant, prior):
	return sky.remove_owned(variant, prior, ARABIA)


# ================
# arabia_resource_closure
#
# The resource walk with the gap posture the later sources need:
# files their archives name but do not hold, and files the shared
# parsers cannot read, are recorded in the summary rather than
# stopping the continent - the nameless event standings and the
# unbuilt boss sector follow the same rule, and none of the missing
# bytes can be invented. Sky Temple's strict default stands.
# ================
def arabia_resource_closure(seeds, archives, variant):
	return sky.copy_resource_closure(seeds, archives, variant, tolerate_gaps=True)


# ================
# copy_hideout_ground
#
# The Kalia hideout's ground: its DOF template and the region's
# AINavData out of the v1.696 Data.pk2 (the template's block rides the
# resource closure as a seed of add_arabia's). Both files are the
# region's whole geometry - a dungeon-bit region has no sector files -
# so a missing one is a source break, refused by name. A copy already
# standing with the same bytes is left (the marker keeps owning it).
# ================
def copy_hideout_ground(data_archive, variant):
	copied = []
	for archive_name, game_path in ((HIDEOUT_DOF_ARCHIVE, HIDEOUT_DOF_PATH), (HIDEOUT_NAV_ARCHIVE, HIDEOUT_NAV_PATH)):
		entry = data_archive.index.get(archive_name)
		if entry is None:
			raise ValueError(f"v1.696 Data.pk2 has no {archive_name}")
		stored = sro_pk2.payload(data_archive.data, entry)
		if variant.exists(game_path) and variant.read(game_path) == stored:
			continue
		variant.write(game_path, stored)
		copied.append(game_path)
	return copied


# ================
# add_arabia
# ================
def add_arabia(native, output, source=None, nests=None, closure=arabia_resource_closure):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("arabia output must be separate from the native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not enabled():
			return remove_arabia(variant, prior)
		# Resolved before any archive is read: a missing extraction refuses
		# here, by name, not after the continent's tables are loaded.
		nests = Path(nests) if nests else nests_path()
		root = Path(source) if source else build_env.v1696_input_root()
		sky.verify_archives(root)
		with ExitStack() as stack:
			later = LaterClient(root, lambda name: sky.entered_archive(stack, root, name))
			return stage_arabia(variant, later, (nests, prior), closure)


# ================
# remove_arabia
#
# The off path: the map art and labels, the quest items and tables, and
# everything the family's marker owns.
# ================
def remove_arabia(variant, prior):
	restore_map_tiles(variant, prior)
	remove_map_labels(variant, prior)
	arabia_quest_items.remove_quest_items(variant)
	arabia_quest_tables.remove_quest_tables(variant)
	return remove_owned(variant, prior)


# ================
# named_placements
#
# A standing no source can name does not stand: the later client's own
# npcpos plants event props (a circus bear, a carnival frame) whose
# NameStrID no text shard of either client holds, so converting them
# would ship a name lookup that can never resolve. They are skipped and
# logged; the name step still refuses any kind that slips through. A
# native kind is named by its native row, which the native client
# already ships.
# ================
def named_placements(variant, placements, later, native_by_code, object_texts):
	later_name_keys = {row[1] for row in object_texts}
	native_name_keys = {row[1] for row in characters.translation_rows(
		variant.read(variant_tables.text_path(sky.NAME_TABLE))) if len(row) > 1}
	nameless = collections.Counter(
		place[0] for place in placements
		if place[0] not in native_by_code and place[0] in later
		and later[place[0]][5] not in later_name_keys and later[place[0]][5] not in native_name_keys)
	for code in sorted(nameless):
		tables.log(f"arabia npcs: {code} skipped - name {later[code][5]} is in no text "
			f"table of either client ({nameless[code]} standings)")
	return [place for place in placements if place[0] not in nameless]


# ================
# without_prior_gates
#
# A rebuild re-derives the gate identities from the source tables; the
# rows an earlier run of this import wrote must not read as identity
# collisions (they would be renumbered above the used range and
# orphaned, one set per rebuild). current is changed in place.
# ================
def without_prior_gates(current, prior):
	prior_gate_codes = set(prior.get("gateCodes", []))
	data_rows = tables.table_rows(current[sky.TELEPORT_DATA])
	gone_ids = {row[1] for row in data_rows if len(row) > 2 and row[2] in prior_gate_codes}
	if not gone_ids:
		return
	prior_buildings = set(prior.get("gateBuildingCodes", []))
	current[sky.TELEPORT_DATA] = monsters.encode_rows(
		[row for row in data_rows if len(row) <= 2 or row[2] not in prior_gate_codes])
	current[sky.TELEPORT_BUILDING] = monsters.encode_rows(
		[row for row in tables.table_rows(current[sky.TELEPORT_BUILDING]) if len(row) <= 2 or row[2] not in prior_buildings])
	current[sky.TELEPORT_LINK] = monsters.encode_rows(
		[row for row in tables.table_rows(current[sky.TELEPORT_LINK])
			if len(row) <= 2 or (row[1] not in gone_ids and row[2] not in gone_ids)])


# ================
# stage_standings
#
# The NPC standings, on the Alexandria rules (a codename the native
# tables already have keeps its native row; shops ride only for native
# stores, and Baghdad's are not native, so none ride). A native kind's
# standings share its native id with the standings the native world
# already has, so the off path cannot strip them by id: the marker names
# these rows exactly. A rebuild finds its own earlier rows already
# standing and keeps owning the ones the prior marker named; a row the
# native world had stays native. Returns those native-kind rows.
# ================
def stage_standings(variant, placements, kinds, prior):
	native_by_code, allocated = kinds
	all_npcpos_rows = [[native_by_code[code][1] if code in native_by_code else str(allocated[code]),
		str(region), format_coord(x), format_coord(y), format_coord(z)]
		for code, region, x, y, z in placements]
	game_path = variant_tables.text_path(sky.STANDING_TABLE)
	raw = variant.read(game_path)
	existing_standings = {tuple(row[:5]) for row in tables.table_rows(raw) if len(row) >= 5}
	npcpos_rows = [row for row in all_npcpos_rows if tuple(row) not in existing_standings]
	native_ids = {row[1] for row in native_by_code.values()}
	prior_standings = {tuple(row) for row in prior.get("npcStandings", [])}
	if npcpos_rows:
		variant.write(game_path, characters.append_rows(raw, npcpos_rows))
	return [row for row in all_npcpos_rows if row[0] in native_ids
		and (tuple(row) not in existing_standings or tuple(row) in prior_standings)]


# ================
# stage_chat
#
# The talk rows of the staged NPC kinds the variant lacks. Kinds the
# native client already talks for keep their native row (nothing is
# appended); their codes stay out of the owned set or the flag-off strip
# would delete native talk rows. Returns (owned chat codes, the SN_ keys
# the appended rows name).
# ================
def stage_chat(variant, read, npc_refs, prior):
	chat_codes_owned = set(prior.get("chatCodes", []))
	if not read.has(sky.CHAT_TABLE):
		return chat_codes_owned, set()
	game_path = variant_tables.text_path(sky.CHAT_TABLE)
	raw = variant.read(game_path)
	current_chat = {row[1] for row in tables.table_rows(raw) if len(row) > 1}
	later_chat = [row for row in tables.table_rows(read(sky.CHAT_TABLE))
		if len(row) >= 4 and row[0] == "1" and row[1] in npc_refs]
	chat_rows = [row[:4] for row in later_chat if row[1] not in current_chat]
	if chat_rows:
		variant.write(game_path, characters.append_rows(raw, chat_rows))
	native_chat_codes = {row[1] for row in tables.table_rows(variant.native.read(game_path))
		if len(row) > 1} if variant.native.exists(game_path) else set()
	chat_codes_owned |= {row[1] for row in later_chat} - native_chat_codes
	return chat_codes_owned, {cell for row in chat_rows for cell in row[2:] if cell.startswith("SN_")}


# ================
# stage_speech
#
# Talk strings ride into textquest.txt, the table the native client
# keeps its own SN_NPC_*_BS/_PS rows in; the later client keeps them in
# its speech shards instead. The _PS keys resolve nowhere - the native
# tables leave the same column dangling - so they are recorded, not
# demanded; a run that can resolve nothing at all is an extraction break
# and still refuses. Returns (owned speech symbols, unresolved keys).
# ================
def stage_speech(variant, read, chat_codes_owned, prior):
	game_path = variant_tables.text_path(sky.QUEST_TEXT_TABLE)
	quest_text = variant.read(game_path)
	quest_keys = {row[1] for row in tables.table_rows(quest_text) if len(row) > 1}
	all_chat_keys = {cell for row in tables.table_rows(read(sky.CHAT_TABLE))
		if len(row) >= 4 and row[0] == "1" and row[1] in chat_codes_owned
		for cell in row[2:4] if cell.startswith("SN_")}
	new_keys = all_chat_keys - quest_keys
	speech_rows, speech_unresolved = [], []
	if new_keys:
		speech_rows, speech_unresolved = speech_texts_for(read, new_keys)
		variant.write(game_path, characters.append_rows(quest_text, speech_rows))
		quest_keys |= {row[1] for row in speech_rows}
	native_quest_keys = {row[1] for row in tables.table_rows(variant.native.read(game_path)) if len(row) > 1}
	speech_symbols = sorted(({row[1] for row in speech_rows}
		| (set(prior.get("speechSymbols", [])) & quest_keys)) - native_quest_keys)
	return speech_symbols, speech_unresolved


# ================
# speech_texts_for
#
# The later speech rows of keys, in the native layout, and the keys no
# table resolves (logged).
# ================
def speech_texts_for(read, keys):
	speech_texts = {row[1]: row for row in later_speech_texts(read)}
	if not speech_texts:
		raise ValueError("missing Arabia NPC speech texts")
	unresolved = sorted(keys - set(speech_texts))
	if unresolved:
		tables.log(f"arabia npcs: {len(unresolved)} talk keys resolve in no text "
			"table of either client (the dangling SN_..._PS family); recorded in the marker")
	return [native_text_row(speech_texts[key]) for key in sorted(keys & set(speech_texts))], unresolved


# ================
# arabia_kinds
#
# The continent's regions, nests, NPC placements and kinds, read from
# the later client and the nest extraction.
# ================
def arabia_kinds(variant, read, nests):
	later = later_tables.characters(read)
	region_rows = tables.table_rows(read(sky.REGION_TABLE))
	regions = continent_regions(region_rows)
	require_refregion(tables.table_rows(read("refregion.txt")))
	extraction = load_nests(nests, regions)
	# The Alexandria rule (alexandria_npcs.merge_npc_tables): an NPC
	# kind the tables already hold keeps its row and its id, and only
	# its Arabia standings are added. Converting it again shipped a
	# second row under the same codename (NPC_CH_GACHA_MACHINE,
	# NPC_CH_GACHA_OPERATOR, NPC_CH_EVENT_KISAENG1), which the NPC
	# model build refuses (2026-11-15).
	native_by_code = {row[2]: row for row in monsters.tree_characters(variant, CHARACTER_SHARD) if len(row) > 2}
	object_texts = sky.later_object_texts(read)
	placements = npc_placements(extraction["npcs"], tables.table_rows(read(sky.STANDING_TABLE)),
		{row[1]: row[2] for row in later.values()}, regions)
	placements = named_placements(variant, placements, later, native_by_code, object_texts)
	refs = select_kinds(later, {row["Codename"] for row in extraction["monsters"]}, window=True)
	npc_refs = select_kinds(later, {place[0] for place in placements} - set(native_by_code), window=False)
	# The hideout rides its nests: an extraction carrying world-113 rows
	# stages the lair's ground with them (and the run that stops carrying
	# them takes it away); an extraction without them builds
	# byte-identical to before.
	hideout = any(int(row["WorldID"]) == HIDEOUT_WORLD for row in extraction["monsters"])
	return {"regionRows": region_rows, "regions": regions, "extraction": extraction, "nativeByCode": native_by_code,
		"objectTexts": object_texts, "placements": placements, "refs": refs, "npcRefs": npc_refs, "hideout": hideout}


# ================
# stage_arabia_gates
#
# The continent's gates over the variant's current ones. Symbol
# ownership is measured against the native tables, never the current
# ones: a rebuild must not forget what an earlier run wrote (the off
# path strips exactly these sets). Returns (gate tables, gate codes,
# summary, native name keys).
# ================
def stage_arabia_gates(variant, read, kinds, allocated, prior):
	current = sky.current_gate_tables(variant)
	without_prior_gates(current, prior)
	native_text_keys = {row[1] for row in tables.table_rows(
		variant.native.read(variant_tables.text_path(sky.NAME_TABLE))) if len(row) > 1}
	gate_tables, gate_codes = prepare_gates(
		sky.later_gate_tables(read, kinds["objectTexts"]),
		tables.table_rows(variant.native.read(variant_tables.text_path(sky.TELEPORT_DATA))),
		{row[1] for row in tables.table_rows(current[sky.TELEPORT_DATA]) if len(row) > 1},
		variant_gates.gate_building_taken(current[sky.TELEPORT_BUILDING], variant, CHARACTER_SHARD, allocated),
		hideout=kinds["hideout"],
	)
	summary = sky.merge_gates(variant, current, (gate_tables, gate_codes), "arabia")
	return gate_tables, gate_codes, summary, native_text_keys


# ================
# kind_seeds
#
# The closure seeds of the staged kinds' models and the gate buildings'.
# A kind can name several model variants in one cell (the Mad General's
# three .bsr files, comma-joined); every variant is a seed of its own.
# The gate buildings' own models: the Kirk portal's and the hideout
# pair's quest\teleport01.bsr ships only in the v1.696 Data.pk2, so its
# meshes and material ride the closure. The hideout template's block is
# a seed of its own: the dungeon bundle reads the block's meshes from
# the tree.
# ================
def kind_seeds(all_refs, gate_tables, hideout):
	seeds = {"res/" + model.replace("\\", "/") for row in all_refs.values()
		for model in row[characters.MODEL_COLUMN].split(",") if model not in ("", "xxx")}
	seeds |= building_model_seeds(tables.table_rows(gate_tables[sky.TELEPORT_BUILDING]))
	if hideout:
		seeds.add(HIDEOUT_BLOCK_SEED)
	return seeds


# ================
# LaterClient
#
# The v1.696 client of one pass: its folder, and open(name), which opens
# one of its archives for the pass.
# ================
LaterClient = collections.namedtuple("LaterClient", "root open")


# ================
# stage_arabia
#
# The on path; see add_arabia. sources is (nests path, prior marker).
# ================
def stage_arabia(variant, later, sources, closure):
	nests, prior = sources
	media = later.open("Media")
	media_index = tables.archive_index(media)
	archive_hashes = {"Media": tables.sha256_of(media)}
	read = later_tables.Archive.media(media, media_index)
	kinds = arabia_kinds(variant, read, nests)
	regions, refs, npc_refs = kinds["regions"], kinds["refs"], kinds["npcRefs"]
	population = build_population(kinds["extraction"]["monsters"])
	hideout = kinds["hideout"]
	all_refs = {**refs, **npc_refs}
	allocated = sky.allocate_kinds(variant, all_refs, prior, CHARACTER_SHARD)
	added = sky.staged_skills(variant, read, all_refs, prior, SKILL_SHARD)
	gate_tables, gate_codes, gate_summary, native_text_keys = stage_arabia_gates(variant, read, kinds, allocated, prior)
	sky.write_kinds(variant, ARABIA, all_refs, added)
	native_kind_standings = stage_standings(variant, kinds["placements"], (kinds["nativeByCode"], allocated), prior)
	chat_codes_owned, chat_keys = stage_chat(variant, read, npc_refs, prior)
	texts = sky.stage_names(variant, kinds["objectTexts"], {row[5] for row in all_refs.values()}, prior, chat_keys)
	speech_symbols, speech_unresolved = stage_speech(variant, read, chat_codes_owned, prior)
	# The continent's quest items and quest rows with their strings
	# (#4134): steps of this layer, gated with it, reaped against their
	# own markers.
	quest_item_summary = arabia_quest_items.add_quest_items(read, later.root, variant)
	quest_summary = arabia_quest_tables.add_quest_tables(read, archive_hashes["Media"], variant)
	presentation = effects.stage_later_effects(effects.LaterEffects(variant, effects.later_skill_effect_text(read),
		{row[3] for row in added}, lambda code: code in all_refs, all_refs, prior))
	# The regions the later regioncode omits are authored from a family
	# neighbour.
	sky.merge_regions(variant, kinds["regionRows"], regions, authored_region_rows)
	sky.merge_zone_names(variant, read, regions, REGION_PREFIX)
	variant.write(variant_tables.text_path(POPULATION_FILE), (json.dumps(population, sort_keys=True) + "\n").encode())
	map_archive = sky.source_archive(later.open("Map"), sky.LATER_SOURCE)
	archive_hashes["Map"] = tables.sha256_of(map_archive.data)
	# A sector the later client authors a code for but never built (the
	# field-02 boss lair, a dungeon-bit region whose ground is the DOF
	# template staged with its nests) is skipped; its region code row
	# still imports.
	terrain = later_sectors.stage_map(variant, map_archive, later_sectors.region_sectors(regions), "arabia", skip_unbuilt=True)
	data_archive, particles = sky.source_archive(later.open("Data"), sky.LATER_SOURCE), later.open("Particles")
	archive_hashes["Data"] = tables.sha256_of(data_archive.data)
	archive_hashes["Particles"] = tables.sha256_of(particles)
	archives = {"Data": (data_archive.data, data_archive.index), "Particles": (particles, tables.archive_index(particles))}
	copied = terrain["copied"] + later_sectors.copy_sector_navmesh(data_archive, terrain["sectors"], variant, terrain["objectRemap"])
	if hideout:
		copied += copy_hideout_ground(data_archive, variant)
	seeds = later_sectors.object_seeds(variant, terrain, "Arabia") | kind_seeds(all_refs, gate_tables, hideout)
	closure_result = closure(seeds, archives, variant)
	copied += closure_result["files"]
	later_sectors.enable_mapinfo(variant, terrain["sectors"])
	map_art = stage_map_art(variant, (media, media_index), regions, prior)
	copied += map_art["owned"]
	files = later_sectors.owned_files(prior, copied, set(map_art["replaced"]))
	if not hideout:
		files = drop_hideout_ground(variant, files)
	summary = {
		"enabled": True,
		"characters": {code: int(row[1]) for code, row in all_refs.items()},
		"skills": {row[3]: int(row[1]) for row in added},
		"nests": len(population["Rows"]),
		"hideoutNests": sum(1 for row in population["Rows"] if int(row["WorldID"]) == HIDEOUT_WORLD),
		"kinds": len(refs),
		"npcs": len(npc_refs),
		"npcPlacements": len(kinds["placements"]),
		"npcIds": sorted(int(allocated[code]) for code in npc_refs),
		"npcStandings": native_kind_standings,
		"npcCodes": sorted(npc_refs),
		"chatCodes": sorted(chat_codes_owned),
		"hiveCapped": kinds["extraction"]["hiveCapped"],
		"delaysNormalised": kinds["extraction"]["delaysNormalised"],
		"nestsSource": {"sha256": kinds["extraction"]["sha256"],
			"source": kinds["extraction"]["source"], "sourceSha256": kinds["extraction"]["sourceSha256"]},
		"regions": sorted(regions),
		"sectors": [[x, y] for x, y in terrain["sectors"]],
		"tileRemap": {str(k): v for k, v in sorted(terrain["tileRemap"].items())},
		"objectRemap": {str(k): v for k, v in sorted(terrain["objectRemap"].items())},
		"tileTextureClashes": later_sectors.clashes(copied),
		"missingSounds": closure_result["missingSounds"],
		"missingEffects": closure_result["missingEffects"],
		"missingFiles": closure_result.get("missingFiles", []),
		"unparsedFiles": closure_result.get("unparsedFiles", []),
		"gates": gate_summary,
		"gateCodes": list(gate_codes),
		"gateBuildingCodes": sorted(row[2] for row in tables.table_rows(gate_tables[sky.TELEPORT_BUILDING])),
		# The prepared rows also carry Jangan's and the entry anchors'
		# (mapped to the variant's ids by code, never appended): their
		# names are the shipped world's and Alexandria's, so only the
		# gates this layer appends own a text.
		"gateTextSymbols": sorted((({
			row[4] for row in tables.table_rows(gate_tables[sky.TELEPORT_DATA])
			if len(row) > 4 and row[2] in gate_codes
		} | {
			row[5] for row in tables.table_rows(gate_tables[sky.TELEPORT_BUILDING]) if len(row) > 5
		}) - native_text_keys) | set(prior.get("gateTextSymbols", []))),
		**presentation,
		# Owned names follow characters.owned_name_symbols
		# (#3767): the old union with the base table claimed rows
		# an earlier layer added, and the off strip drops them.
		# A native row is never in the added set, so the old
		# native subtraction is subsumed.
		"nameSymbols": characters.owned_name_symbols(
			texts, prior.get("nameSymbols", []),
			{row[5] for row in all_refs.values()} | chat_keys),
		"speechSymbols": speech_symbols,
		"speechUnresolved": speech_unresolved,
		"questItems": quest_item_summary,
		"quests": quest_summary,
		"files": files,
		"replacedTiles": map_art["replaced"],
		"mapPins": sorted(set(prior.get("mapPins", [])) | set(map_art["pins"])),
		"mapTexts": sorted(set(prior.get("mapTexts", [])) | set(map_art["labelKeys"])),
		"mapPages": sorted(set(prior.get("mapPages", [])) | set(map_art["pages"])),
		"archives": archive_hashes,
	}
	write_atomically(variant.root / MARKER, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# stage_map_art
#
# The continent's M map labels and its map and minimap tiles
# (arabia_map_tiles.py). Returns {"pins", "labelKeys", "pages", "owned",
# "replaced"}; replaced is the union with the prior marker's.
# ================
def stage_map_art(variant, media_archive, regions, prior):
	media, media_index = media_archive
	mapinfo_table = variant_tables.text_path(MAPINFO_TABLE)
	box = overview_box(variant.read(mapinfo_table)) if variant.exists(mapinfo_table) else None
	pins, label_keys, label_art, map_pages = import_map_labels(
		media, media_index, variant, regions, prior.get("mapPins", []))
	owned_tiles, replaced_tiles = import_map_tiles(media, media_index, variant, map_tile_paths(regions, box) + label_art)
	return {"pins": pins, "labelKeys": label_keys, "pages": map_pages, "owned": owned_tiles,
		"replaced": sorted(set(prior.get("replacedTiles", [])) | set(replaced_tiles))}


# ================
# drop_hideout_ground
#
# The extraction carries no hideout nests: the lair's ground leaves with
# this run and the marker stops owning it. The block's own dependency
# bytes follow the closure's shared ownership, as every seed's do;
# without the template nothing publishes them.
# ================
def drop_hideout_ground(variant, files):
	for game_path in HIDEOUT_GROUND_PATHS:
		if variant.laid_file(game_path) is not None:
			variant.remove(game_path)
	return [entry for entry in files if entry not in HIDEOUT_GROUND_PATHS]


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--native-extracted", required=True)
	parser.add_argument("--output", required=True)
	parser.add_argument("--source-root")
	parser.add_argument("--nests")
	args = parser.parse_args()
	print(json.dumps(add_arabia(args.native_extracted, args.output, args.source_root, args.nests), indent=2))
