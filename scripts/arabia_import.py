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
scripts/v1696_archive_pins.json exists (the mall-avatar import's pin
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
import hashlib
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent / "build"))
import alexandria_npcs as characters  # noqa: E402
import variant_files as variant  # noqa: E402
import variant_gates  # noqa: E402
import cap110_monsters as monsters  # noqa: E402
import cap110_skill_effects as effects  # noqa: E402
import import_vsro_alexandria as tables  # noqa: E402
import published_ids  # noqa: E402
import skilldata_enc as skill_tables  # noqa: E402
import sro_pk2  # noqa: E402
from alexandria_map_tables import later_zone_rows, native_text_row, overview_box  # noqa: E402
from arabia_map_tiles import (  # noqa: E402
	import_map_labels,
	import_map_tiles,
	map_tile_paths,
	remove_map_labels,
	restore_map_tiles,
)
import arabia_quest_items  # noqa: E402
import arabia_quest_tables  # noqa: E402
import later_tables  # noqa: E402
from arabia_gates import building_model_seeds, prepare_gates  # noqa: E402
from arabia_people import SPEECH_ENGLISH, later_speech_texts, npc_placements, speech_english  # noqa: E402
from prepare_client_resources import write_atomically  # noqa: E402
from skytemple_import import (  # noqa: E402
	copy_resource_closure,
	copy_sector_navmesh,
	later_object_texts,
	merge_object_catalog_remap,
	o2_object_ids,
	open_archive,
	patch_o2_objects,
	remove_owned as shared_remove_owned,
	source_root,
	verify_archives,
)
from isror_nest_table import require_native_nest_table  # noqa: E402
from later_world_import import missing_export  # noqa: E402
from sro_paths import trees_overlap  # noqa: E402

FLAG = "SRO_ARABIA"
SOURCE_ENV = "SRO_V1696_ROOT"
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
TEXT_ROOT = Path("Media_extracted") / tables.TEXTDATA

REGION_PREFIX = "RN_ARABIA_"
# refregion names the same continents without regioncode's RN_ prefix.
REFREGION_PREFIX = "ARABIA_"
REGION_FAMILIES = ("TOWN", "FIELD_01", "FIELD_02", "FIELD_03", "PETRA", "DUNGEON", "GARDEN")
# Regioncode's placeholder for a region it never named.
REGION_PLACEHOLDER = "xxx"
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
HIDEOUT_DOF_PATH = "Data_extracted/dungeon/Arabia/Bagh_mong/bagh_mong_boss.dof"
HIDEOUT_NAV_ARCHIVE = f"navmesh/ainavdata_{HIDEOUT_REGION}.dat"
HIDEOUT_NAV_PATH = f"Data_extracted/navmesh/ainavdata_{HIDEOUT_REGION}.dat"
HIDEOUT_BLOCK_SEED = "res/dun/arabia/bagh_mong/bagh_mong_boss.bsr"
HIDEOUT_BLOCK_PATH = "Data_extracted/res/dun/arabia/bagh_mong/bagh_mong_boss.bsr"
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
def enabled(env=os.environ):
	return env.get(FLAG, "").strip().lower() in tables.FLAG_ON


# ================
# nests_path
#
# The authored nest extraction SRO_ARABIA_NESTS names. It is operator
# data with no default, like every later world's population export: a
# default into ../research only exists on a maintainer's machine, and a
# contributor met it as a FileNotFoundError deep in the variant build.
# ================
def nests_path(env=os.environ):
	configured = env.get(NESTS_ENV, "").strip()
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



# ================
# format_coord
#
# An npcpos coordinate: integers stay integers (the table's own
# spelling for whole values), the rest keep full precision.
# ================
def format_coord(value):
	number = float(value)
	if number == int(number):
		return str(int(number))
	return repr(number)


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
def remove_owned(output, prior):
	return shared_remove_owned(output, prior, CHARACTER_SHARD, SKILL_SHARD, POPULATION_FILE, MARKER, REGION_PREFIX)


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
def arabia_resource_closure(seeds, archives, native, output):
	return copy_resource_closure(seeds, archives, native, output, tolerate_gaps=True)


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
def copy_hideout_ground(data, data_index, output):
	copied = []
	for archive_name, relative in ((HIDEOUT_DOF_ARCHIVE, HIDEOUT_DOF_PATH),
		(HIDEOUT_NAV_ARCHIVE, HIDEOUT_NAV_PATH)):
		entry = data_index.get(archive_name)
		if entry is None:
			raise ValueError(f"v1.696 Data.pk2 has no {archive_name}")
		target = output / relative
		stored = sro_pk2.payload(data, entry)
		if target.exists() and target.read_bytes() == stored:
			continue
		variant.replace_file(target, stored)
		copied.append(relative)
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
	if not enabled():
		restore_map_tiles(output, prior)
		remove_map_labels(output / TEXT_ROOT, prior)
		arabia_quest_items.remove_quest_items(output)
		arabia_quest_tables.remove_quest_tables(output)
		return remove_owned(output, prior)
	# Resolved before any archive is read: a missing extraction refuses
	# here, by name, not after the continent's tables are loaded.
	nests = Path(nests) if nests else nests_path()
	root = Path(source) if source else source_root()
	verify_archives(root)
	text_root = output / TEXT_ROOT

	media_path, media_handle, media = open_archive(root, "Media")
	try:
		media_index = tables.archive_index(media)
		archive_hashes = {"Media": tables.sha256_of(media)}

		# ================
		# read
		# ================
		read = later_tables.Archive.media(media, media_index)

		later = later_tables.characters(read)
		codename_by_id = {row[1]: row[2] for row in later.values()}
		region_rows = tables.table_rows(read("regioncode.txt"))
		regions = continent_regions(region_rows)
		require_refregion(tables.table_rows(read("refregion.txt")))
		extraction = load_nests(nests, regions)
		population = build_population(extraction["monsters"])
		# The hideout rides its nests: an extraction carrying world-113
		# rows stages the lair's ground with them (and the run that
		# stops carrying them takes it away below); an extraction
		# without them builds byte-identical to before.
		hideout = any(int(row["WorldID"]) == HIDEOUT_WORLD for row in extraction["monsters"])
		placements = npc_placements(extraction["npcs"], tables.table_rows(read("npcpos.txt")),
			codename_by_id, regions)

		native_chars = monsters.tree_characters(text_root, CHARACTER_SHARD)
		# The Alexandria rule (alexandria_npcs.merge_npc_tables): an NPC
		# kind the tables already hold keeps its row and its id, and only
		# its Arabia standings are added. Converting it again shipped a
		# second row under the same codename (NPC_CH_GACHA_MACHINE,
		# NPC_CH_GACHA_OPERATOR, NPC_CH_EVENT_KISAENG1), which the NPC
		# model build refuses (2026-11-15).
		native_by_code = {r[2]: r for r in native_chars if len(r) > 2}

		# A standing no source can name does not stand: the later
		# client's own npcpos plants event props (a circus bear, a
		# carnival frame) whose NameStrID no text shard of either
		# client holds, so converting them would ship a name lookup
		# that can never resolve. They are skipped and logged; the
		# name step below still refuses any kind that slips through.
		object_texts = later_object_texts(read)
		later_name_keys = {row[1] for row in object_texts}
		native_name_keys = {row[1] for row in characters.translation_rows(
			(text_root / "textdataname.txt").read_bytes()) if len(row) > 1}
		nameless = {}
		for place in placements:
			row = later.get(place[0])
			# A native kind is named by its native row, which the
			# native client already ships.
			if place[0] in native_by_code:
				continue
			if row is not None and row[5] not in later_name_keys and row[5] not in native_name_keys:
				nameless[place[0]] = nameless.get(place[0], 0) + 1
		if nameless:
			placements = [place for place in placements if place[0] not in nameless]
			for code in sorted(nameless):
				tables.log(f"arabia npcs: {code} skipped - name {later[code][5]} is in no text "
					f"table of either client ({nameless[code]} standings)")

		refs = select_kinds(later, {row["Codename"] for row in extraction["monsters"]}, window=True)
		npc_refs = select_kinds(later, {place[0] for place in placements} - set(native_by_code), window=False)
		all_refs = {**refs, **npc_refs}

		occupied = published_ids.occupied_objects(text_root, (CHARACTER_SHARD,))
		allocated = monsters.allocate_characters(occupied, sorted(all_refs), prior.get("characters", {}))
		for code, row in sorted(all_refs.items()):
			row[1] = str(allocated[code])
		native_skills = monsters.tree_skills(text_root, SKILL_SHARD)
		needed = {int(s) for r in all_refs.values() for s in r[89:99] if int(s)}
		# The client's skills as the client reads them: its encrypted
		# skilldataenc set when it ships one, else the plain manifest
		# (skilldata_enc.py, #3374).
		source_skills = [r for r in skill_tables.client_skill_rows(read)
			if len(r) > 3 and r[1].isdigit()]

		# ================
		# load_client_skills
		# ================
		def load_client_skills():
			return {int(r[1]): r for r in source_skills}

		source_skills = monsters.add_native_client_skills(source_skills, needed, native_skills, load_client_skills)
		added, skill_map = monsters.merge_skills(native_skills, source_skills, needed, prior.get("skills", {}))
		for row in all_refs.values():
			row[89:99] = [str(skill_map[int(s)]) if int(s) else "0" for s in row[89:99]]

		# Gates first: the merge rewrites textdataname.txt, and the name
		# step below appends onto what it leaves.
		current = {name: (text_root / name).read_bytes()
			for name in ("teleportdata.txt", "teleportbuilding.txt", "teleportlink.txt")}
		current["text"] = (text_root / "textdataname.txt").read_bytes()

		# A rebuild re-derives the gate identities from the source
		# tables; the rows an earlier run of this import wrote must
		# not read as identity collisions (they would be renumbered
		# above the used range and orphaned, one set per rebuild).
		prior_gate_codes = set(prior.get("gateCodes", []))
		if prior_gate_codes:
			data_rows = tables.table_rows(current["teleportdata.txt"])
			gone_ids = {row[1] for row in data_rows if len(row) > 2 and row[2] in prior_gate_codes}
			if gone_ids:
				prior_buildings = set(prior.get("gateBuildingCodes", []))
				current["teleportdata.txt"] = monsters.encode_rows(
					[row for row in data_rows if len(row) <= 2 or row[2] not in prior_gate_codes])
				current["teleportbuilding.txt"] = monsters.encode_rows(
					[row for row in tables.table_rows(current["teleportbuilding.txt"])
						if len(row) <= 2 or row[2] not in prior_buildings])
				current["teleportlink.txt"] = monsters.encode_rows(
					[row for row in tables.table_rows(current["teleportlink.txt"])
						if len(row) <= 2 or (row[1] not in gone_ids and row[2] not in gone_ids)])
		native_text_root = native / TEXT_ROOT
		later_gate_tables = {
			"teleportdata.txt": tables.table_rows(read("teleportdata.txt")),
			"teleportbuilding.txt": tables.table_rows(read("teleportbuilding.txt")),
			"teleportlink.txt": tables.table_rows(read("teleportlink.txt")),
			"text": monsters.encode_rows(object_texts),
		}
		# Symbol ownership is measured against the native tables,
		# never the current ones: a rebuild must not forget what an
		# earlier run wrote (the off path strips exactly these sets).
		native_text_keys = {row[1] for row in tables.table_rows(
			(native_text_root / "textdataname.txt").read_bytes()) if len(row) > 1}
		gate_tables, gate_codes = prepare_gates(
			later_gate_tables,
			tables.table_rows((native_text_root / "teleportdata.txt").read_bytes()),
			{row[1] for row in tables.table_rows(current["teleportdata.txt"]) if len(row) > 1},
			variant_gates.gate_building_taken(current["teleportbuilding.txt"], text_root, CHARACTER_SHARD, allocated),
			hideout=hideout,
		)
		merged_gates, gate_summary = variant_gates.merge_gate_tables(
			current, gate_tables, codes=gate_codes, level_cap=variant_gates.gate_level_cap())
		for dropped in gate_summary.get("droppedConditions", []):
			tables.log(f"arabia gates: link {dropped['from']} -> {dropped['to']}: condition kind "
				f"{dropped['kind']} dropped; the v1.150 server has no evaluator for it")
		for name, content in merged_gates.items():
			variant.replace_file(text_root / ("textdataname.txt" if name == "text" else name), content)

		write_atomically(text_root / CHARACTER_SHARD,
			monsters.encode_rows(sorted(all_refs.values(), key=lambda row: int(row[1]))))
		write_atomically(text_root / SKILL_SHARD, monsters.encode_rows(added))
		monsters.list_shard(text_root, "characterdata.txt", CHARACTER_SHARD)
		monsters.list_shard(text_root, "skilldata.txt", SKILL_SHARD)

		# The NPC pass: standings and talk rows, on the Alexandria
		# rules (a codename the native tables already have keeps its
		# native row; shops ride only for native stores, and Baghdad's
		# are not native, so none ride).
		all_npcpos_rows = [[native_by_code[code][1] if code in native_by_code else str(allocated[code]),
			str(region), format_coord(x), format_coord(y), format_coord(z)]
			for code, region, x, y, z in placements]
		existing_standings = {tuple(row[:5]) for row in tables.table_rows((text_root / "npcpos.txt").read_bytes())
			if len(row) >= 5}
		npcpos_rows = [row for row in all_npcpos_rows if tuple(row) not in existing_standings]
		# A native kind's standings share its native id with the standings
		# the native world already has, so the off path cannot strip them
		# by id: the marker names these rows exactly. A rebuild finds its
		# own earlier rows already standing and keeps owning the ones the
		# prior marker named; a row the native world had stays native.
		native_ids = {row[1] for row in native_by_code.values()}
		prior_standings = {tuple(row) for row in prior.get("npcStandings", [])}
		native_kind_standings = [row for row in all_npcpos_rows if row[0] in native_ids
			and (tuple(row) not in existing_standings or tuple(row) in prior_standings)]
		if npcpos_rows:
			write_atomically(text_root / "npcpos.txt", characters.append_rows(
				(text_root / "npcpos.txt").read_bytes(), npcpos_rows))
		chat_rows = []
		chat_codes_owned = set(prior.get("chatCodes", []))
		if any(name.endswith("npcchat.txt") for name in media_index):
			current_chat = {row[1] for row in tables.table_rows((text_root / "npcchat.txt").read_bytes())
				if len(row) > 1}
			later_chat = [row for row in tables.table_rows(read("npcchat.txt"))
				if len(row) >= 4 and row[0] == "1" and row[1] in npc_refs]
			chat_rows = [row[:4] for row in later_chat if row[1] not in current_chat]
			if chat_rows:
				write_atomically(text_root / "npcchat.txt", characters.append_rows(
					(text_root / "npcchat.txt").read_bytes(), chat_rows))
			# Kinds the native client already talks for keep their
			# native row (nothing was appended above); their codes
			# stay out of the owned set or the flag-off strip would
			# delete native talk rows.
			native_chat_path = native_text_root / "npcchat.txt"
			native_chat_codes = {row[1] for row in tables.table_rows(native_chat_path.read_bytes())
				if len(row) > 1} if native_chat_path.exists() else set()
			chat_codes_owned |= {row[1] for row in later_chat} - native_chat_codes
		chat_keys = {cell for row in chat_rows for cell in row[2:] if cell.startswith("SN_")}

		base_text = (text_root / "textdataname.txt").read_bytes()
		known = {r[1] for r in characters.translation_rows(base_text) if len(r) > 1}
		wanted = {r[5] for r in all_refs.values()} - known
		texts = [native_text_row(r) for r in object_texts if len(r) >= 10 and r[1] in wanted]
		if wanted - {r[1] for r in texts}:
			raise ValueError("missing Arabia character names")
		stale_names = set(prior.get("nameSymbols", [])) - {r[5] for r in all_refs.values()} - chat_keys
		if stale_names:
			base_text = monsters.encode_rows(monsters.drop_symboled_rows(
				characters.translation_rows(base_text), stale_names))
		write_atomically(text_root / "textdataname.txt", characters.append_rows(base_text, texts))

		# Talk strings ride into textquest.txt, the table the native
		# client keeps its own SN_NPC_*_BS/_PS rows in; the later
		# client keeps them in its speech shards instead. The _PS
		# keys resolve nowhere - the native tables leave the same
		# column dangling - so they are recorded, not demanded; a
		# run that can resolve nothing at all is an extraction
		# break and still refuses.
		quest_path = text_root / "textquest.txt"
		quest_text = quest_path.read_bytes()
		quest_keys = {row[1] for row in tables.table_rows(quest_text) if len(row) > 1}
		all_chat_keys = {cell for row in tables.table_rows(read("npcchat.txt"))
			if len(row) >= 4 and row[0] == "1" and row[1] in chat_codes_owned
			for cell in row[2:4] if cell.startswith("SN_")}
		new_keys = all_chat_keys - quest_keys
		speech_rows, speech_unresolved = [], []
		if new_keys:
			speech_texts = {row[1]: row for row in later_speech_texts(read)}
			if not speech_texts:
				raise ValueError("missing Arabia NPC speech texts")
			speech_unresolved = sorted(new_keys - set(speech_texts))
			speech_rows = [native_text_row(speech_texts[key])
				for key in sorted(new_keys & set(speech_texts))]
			write_atomically(quest_path, characters.append_rows(quest_text, speech_rows))
			quest_keys |= {row[1] for row in speech_rows}
			if speech_unresolved:
				tables.log(f"arabia npcs: {len(speech_unresolved)} talk keys resolve in no text "
					"table of either client (the dangling SN_..._PS family); recorded in the marker")
		native_quest_keys = {row[1] for row in tables.table_rows(
			(native_text_root / "textquest.txt").read_bytes()) if len(row) > 1}
		speech_symbols = sorted(({row[1] for row in speech_rows}
			| (set(prior.get("speechSymbols", [])) & quest_keys)) - native_quest_keys)

		# The continent's quest items (#4134): one step of this layer,
		# gated with it, reaped against their own marker by
		# arabia_quest_items.
		quest_item_summary = arabia_quest_items.add_quest_items(read, root, native, output)
		# The continent's quest rows and their strings (#4134): one
		# step of this layer, gated with it, reaped against their own
		# marker by arabia_quest_tables.
		quest_summary = arabia_quest_tables.add_quest_tables(read, archive_hashes["Media"], output)

		presentation = effects.stage_later_effects(effects.LaterEffects(text_root, effects.later_skill_effect_text(read),
			{r[3] for r in added}, lambda code: code in all_refs, all_refs, prior))

		# Region codes and zone names, on the rules the Alexandria map
		# merge uses: a code row joins where the current row is absent or
		# a placeholder, a zone name where its key is new. The regions the
		# later regioncode omits are authored from a family neighbour.
		region_path = text_root / "regioncode.txt"
		current_regions = tables.table_rows(region_path.read_bytes())
		current_by_id = {row[1]: row for row in current_regions if len(row) >= 3}
		code_rows = [row for row in region_rows
			if len(row) >= 4 and row[1].isdigit() and int(row[1]) in regions
			and current_by_id.get(row[1], [0, 0, REGION_PLACEHOLDER])[2] == REGION_PLACEHOLDER]
		code_rows += authored_region_rows(region_rows, current_by_id)
		replaced = {row[1] for row in code_rows}
		kept = [row for row in current_regions if len(row) < 2 or row[1] not in replaced]
		write_atomically(region_path, monsters.encode_rows(kept + code_rows))
		zone_path = text_root / "textzonename.txt"
		zone_keys = {row[1] for row in tables.table_rows(zone_path.read_bytes()) if len(row) > 1}
		zone_rows = [native_text_row(row) for row in later_zone_rows(read)
			if len(row) >= 10 and (row[1] in {str(region) for region in regions}
				or row[1].startswith(REGION_PREFIX)) and row[1] not in zone_keys]
		write_atomically(zone_path, characters.append_rows(zone_path.read_bytes(), zone_rows))

		write_atomically(text_root / POPULATION_FILE, (json.dumps(population, sort_keys=True) + "\n").encode())

		# Map: catalogues over the variant's current ones, terrain with
		# its tile ids remapped, placements with their object ids.
		map_path, map_handle, map_data = open_archive(root, "Map")
		try:
			map_index = tables.archive_index(map_data)
			archive_hashes["Map"] = tables.sha256_of(map_data)
			sectors = sorted({(region & 0xFF, (region >> 8) & 0xFF) for region in regions})
			terrain, used_tiles, used_objects = {}, set(), set()
			built = []
			for sector_x, sector_y in sectors:
				paths = [f"{sector_y}/{sector_x}{extension}" for extension in tables.MAP_EXTENSIONS]
				if any(path not in map_index for path in paths):
					# The later client authors this region's code
					# but never built its sector (the field-02 boss
					# lair, a dungeon-bit region whose ground is
					# the DOF template staged with its nests, not
					# sector terrain): the sector is skipped and
					# logged, never fabricated; its region code
					# row still imports.
					tables.log(f"arabia map: sector {sector_x}/{sector_y} has no terrain in the "
						"v1.696 Map.pk2 and is skipped")
					continue
				built.append((sector_x, sector_y))
				for archive_path in paths:
					terrain[archive_path] = sro_pk2.payload(map_data, map_index[archive_path])
				used_tiles |= tables.terrain_tile_ids(terrain[f"{sector_y}/{sector_x}.m"])
				used_objects |= o2_object_ids(terrain[f"{sector_y}/{sector_x}.o2"])
			sectors = built
			if "tile2d.ifo" not in map_index or "object.ifo" not in map_index:
				raise ValueError("v1.696 Map.pk2 lacks tile2d.ifo or object.ifo")
			later_tiles = tables.tile_catalog(sro_pk2.payload(map_data, map_index["tile2d.ifo"]))
			tiles_merged, tile_remap = variant.merge_tile_catalog(
				(output / "Map_extracted" / "tile2d.ifo").read_bytes(),
				sro_pk2.payload(map_data, map_index["tile2d.ifo"]), used_tiles)
			variant.replace_file(output / "Map_extracted" / "tile2d.ifo", tiles_merged)
			objects_merged, object_remap = merge_object_catalog_remap(
				(output / "Map_extracted" / "object.ifo").read_bytes(),
				sro_pk2.payload(map_data, map_index["object.ifo"]), used_objects)
			variant.replace_file(output / "Map_extracted" / "object.ifo", objects_merged)

			copied = []
			current_tiles = tables.tile_catalog((output / "Map_extracted" / "tile2d.ifo").read_bytes())
			for tile_id in sorted(used_tiles):
				if tile_id not in later_tiles:
					raise ValueError(f"Arabia terrain paints tile id {tile_id} missing from tile2d.ifo")
				if current_tiles.get(tile_remap.get(tile_id, tile_id)) != later_tiles[tile_id]:
					continue
				name = later_tiles[tile_id][1].replace("\\", "/")
				entry = map_index.get("tile2d/" + name.lower())
				if entry is None:
					entry = map_index.get("tile2d/" + later_tiles[tile_id][0].replace("\\", "/").lower() + "/" + name.lower())
				if entry is None:
					raise ValueError(f"v1.696 Map.pk2 has no tile texture {name}")
				target = output / "Map_extracted" / "tile2d" / name
				stored = sro_pk2.payload(map_data, entry)
				if target.exists() and target.read_bytes() == stored:
					continue
				if target.exists():
					# The variant already holds a texture of this name from
					# an earlier import; it stands, as in the Alexandria
					# build, and the clash is reported in the summary.
					copied.append("clash:Map_extracted/tile2d/" + name)
					continue
				variant.replace_file(target, stored)
				copied.append("Map_extracted/tile2d/" + name)
			for sector_x, sector_y in sectors:
				for extension in tables.MAP_EXTENSIONS:
					archive_path = f"{sector_y}/{sector_x}{extension}"
					stored = terrain[archive_path]
					if extension == ".m":
						stored = variant.remap_terrain(stored, tile_remap)
					elif extension == ".o2":
						stored = patch_o2_objects(stored, object_remap)
					variant.replace_file(output / "Map_extracted" / archive_path, stored)
					copied.append("Map_extracted/" + archive_path)
		finally:
			map_data.close()
			map_handle.close()

		# Data: the continent's navmesh and the model closures.
		data_path, data_handle, data = open_archive(root, "Data")
		particles_path, particles_handle, particles = open_archive(root, "Particles")
		try:
			data_index = tables.archive_index(data)
			archive_hashes["Data"] = tables.sha256_of(data)
			archive_hashes["Particles"] = tables.sha256_of(particles)
			archives = {"Data": (data, data_index),
				"Particles": (particles, tables.archive_index(particles))}
			copied += copy_sector_navmesh(data, data_index, sectors, output, object_remap)
			if hideout:
				copied += copy_hideout_ground(data, data_index, output)
			merged_objects = tables.object_catalog((output / "Map_extracted" / "object.ifo").read_bytes())
			final_ids = {object_remap.get(object_id, object_id) for object_id in used_objects}
			if not final_ids <= set(merged_objects):
				raise ValueError("Arabia placements use object ids the merged catalogue lacks")
			seeds = {merged_objects[object_id][1] for object_id in final_ids}
			# A kind can name several model variants in one cell
			# (the Mad General's three .bsr files, comma-joined);
			# every variant is a closure seed of its own.
			seeds |= {"res/" + model.replace("\\", "/")
				for row in all_refs.values()
				for model in row[characters.MODEL_COLUMN].split(",")
				if model not in ("", "xxx")}
			# The gate buildings' own models: the Kirk portal's and the
			# hideout pair's quest\teleport01.bsr ships only in the v1.696
			# Data.pk2, so its meshes and material ride the closure.
			seeds |= building_model_seeds(tables.table_rows(gate_tables["teleportbuilding.txt"]))
			# The hideout template's block is a seed of its own: the
			# dungeon bundle reads the block's meshes from the tree.
			if hideout:
				seeds.add(HIDEOUT_BLOCK_SEED)
			closure_result = closure(seeds, archives, native, output)
			copied += closure_result["files"]
		finally:
			data.close()
			data_handle.close()
			particles.close()
			particles_handle.close()

		mapinfo = output / "Data_extracted" / "navmesh" / "mapinfo.mfo"
		variant.replace_file(mapinfo, variant.enable_regions(mapinfo.read_bytes(), sectors))

		mapinfo_table = text_root / MAPINFO_TABLE
		box = overview_box(mapinfo_table.read_bytes()) if mapinfo_table.exists() else None
		pins, label_keys, label_art, map_pages = import_map_labels(
			media, media_index, text_root, regions, prior.get("mapPins", []))
		owned_tiles, replaced_tiles = import_map_tiles(media, media_index, output,
			map_tile_paths(regions, box) + label_art)
		copied += owned_tiles
		replaced_tiles = sorted(set(prior.get("replacedTiles", [])) | set(replaced_tiles))

		files = sorted({entry for entry in set(prior.get("files", [])) | set(copied)
			if not entry.startswith("clash:") and entry not in replaced_tiles})
		if not hideout:
			# The extraction carries no hideout nests: the lair's
			# ground leaves with this run and the marker stops
			# owning it. The block's own dependency bytes follow
			# the closure's shared ownership, as every seed's do;
			# without the template nothing publishes them.
			for relative in HIDEOUT_GROUND_PATHS:
				(output / relative).unlink(missing_ok=True)
			files = [entry for entry in files if entry not in HIDEOUT_GROUND_PATHS]
		summary = {
			"enabled": True,
			"characters": {code: int(row[1]) for code, row in all_refs.items()},
			"skills": {row[3]: int(row[1]) for row in added},
			"nests": len(population["Rows"]),
			"hideoutNests": sum(1 for row in population["Rows"]
				if int(row["WorldID"]) == HIDEOUT_WORLD),
			"kinds": len(refs),
			"npcs": len(npc_refs),
			"npcPlacements": len(placements),
			"npcIds": sorted(int(allocated[code]) for code in npc_refs),
			"npcStandings": native_kind_standings,
			"npcCodes": sorted(npc_refs),
			"chatCodes": sorted(chat_codes_owned),
			"hiveCapped": extraction["hiveCapped"],
			"delaysNormalised": extraction["delaysNormalised"],
			"nestsSource": {"sha256": extraction["sha256"],
				"source": extraction["source"], "sourceSha256": extraction["sourceSha256"]},
			"regions": sorted(regions),
			"sectors": [[x, y] for x, y in sectors],
			"tileRemap": {str(k): v for k, v in sorted(tile_remap.items())},
			"objectRemap": {str(k): v for k, v in sorted(object_remap.items())},
			"tileTextureClashes": sorted(e[len("clash:"):] for e in copied if e.startswith("clash:")),
			"missingSounds": closure_result["missingSounds"],
			"missingEffects": closure_result["missingEffects"],
			"missingFiles": closure_result.get("missingFiles", []),
			"unparsedFiles": closure_result.get("unparsedFiles", []),
			"gates": gate_summary,
			"gateCodes": list(gate_codes),
			"gateBuildingCodes": sorted(row[2] for row in tables.table_rows(gate_tables["teleportbuilding.txt"])),
			# The prepared rows also carry Jangan's and the entry anchors'
			# (mapped to the variant's ids by code, never appended): their
			# names are the shipped world's and Alexandria's, so only the
			# gates this layer appends own a text.
			"gateTextSymbols": sorted((({
				row[4] for row in tables.table_rows(gate_tables["teleportdata.txt"])
				if len(row) > 4 and row[2] in gate_codes
			} | {
				row[5] for row in tables.table_rows(gate_tables["teleportbuilding.txt"]) if len(row) > 5
			}) - native_text_keys) | set(prior.get("gateTextSymbols", []))),
			**presentation,
			# Owned names follow characters.owned_name_symbols
			# (#3767): the old union with the base table claimed rows
			# an earlier layer added, and the off strip drops them.
			# A native row is never in the added set, so the old
			# native subtraction is subsumed.
			"nameSymbols": characters.owned_name_symbols(
				texts, prior.get("nameSymbols", []),
				{r[5] for r in all_refs.values()} | chat_keys),
			"speechSymbols": speech_symbols,
			"speechUnresolved": speech_unresolved,
			"questItems": quest_item_summary,
			"quests": quest_summary,
			"files": files,
			"replacedTiles": replaced_tiles,
			"mapPins": sorted(set(prior.get("mapPins", [])) | set(pins)),
			"mapTexts": sorted(set(prior.get("mapTexts", [])) | set(label_keys)),
			"mapPages": sorted(set(prior.get("mapPages", [])) | set(map_pages)),
			"archives": archive_hashes,
		}
		write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
		return summary
	finally:
		media.close()
		media_handle.close()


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


if __name__ == "__main__":
	main()
