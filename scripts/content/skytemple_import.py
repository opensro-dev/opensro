"""
===========================================================================

skytemple_import.py - the Sky Temple fields A-D from the v1.696 client

PORT-ONLY, NOT NATIVE. Off unless SRO_SKYTEMPLE is "1", "on" or "true".
Called by build_alexandria_variant.py after the cap-110 monsters, inside
the Alexandria variant build; the server reads the population only while
its own SRO_SKYTEMPLE is on. Build and server must agree.

The source is the operator's own v1.696 client (SRO_V1696_ROOT, default
inputs/sro_1696 beside the game root); its archives are never committed.
When scripts/data/v1696_archive_pins.json exists (the mall-avatar import's pin
file, #3250) the three archives are verified against it before anything
reads them; until then the marker records their sha256 hashes.

What the source authors, and what this import does with it:

	fields    288 regions RN_OTHER_SKYTEMPLE_A..D (four 72-sector islands,
	          sectors x 217-233, y 82-100). Terrain, navmesh, tile and
	          object catalogues merge over the variant's current ones;
	          a colliding later tile or object id moves past the end and
	          the copied terrain (.m) and placements (.o2) are patched.
	monsters  the 67 MOB_SKYTEMPLE_* kinds npcpos places inside the
	          fields (1,009 placements, 429 in-field). Kinds npcpos never
	          places (summons and clones) stay out. Levels stay as the
	          client authors them, 131-178 (see docs/features/CAP110.md
	          for the level decision); skills join by codename, native
	          records win, identities are allocated once and kept in the
	          marker. Nests take the client-only posture recorded for
	          this import (#3269): one monster on the placement point,
	          respawn 1-3 s, sight 100.
	gates     the source chain stands in a Jupiter field this port does
	          not import, and its C links name gates whose buildings the
	          later client itself never shipped. Authored at import:
	          Jangan's own gate (GATE_CH) lists the four fields, A and B
	          on the source entry's links and C and D on authored links,
	          each field leads back to it, and D gets an authored return
	          building in the source's own shape. No second gate stands in
	          Jangan (skytemple_gates.py). The rows name world 1:
	          the later per-field world ids (132-134) are not worlds of
	          this port, whose portal catalogue refuses unknown worlds.
	          Link level conditions clamp to the build's cap as every
	          imported gate's do (variant_gates.gate_level_cap).

Turning the flag off removes the shards, the population, the copied
files and the owned table rows (the marker lists them); the gate tables
and catalogues need no reaping because the variant build rewrites them
from the native tables on every run.

===========================================================================
"""
import argparse
from collections import namedtuple
from contextlib import ExitStack
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as characters
from variant import variant_gates
from cap110 import cap110_monsters as monsters
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from core import published_ids
from core import skilldata_enc as skill_tables
from content import later_sectors
from content import later_tables
from content.alexandria_map_tables import later_zone_rows, native_text_row
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from content.skytemple_gates import FIELD_WORLD, d_arrival, prepare_gates
from core.sro_paths import V1696_ARCHIVE_PINS, trees_overlap
from core import build_env

FLAG = "SRO_SKYTEMPLE"
MARKER = ".opensro-skytemple.json"
CHARACTER_SHARD = "characterdata_160000.txt"
SKILL_SHARD = "skilldata_160000.txt"
POPULATION_FILE = "skytemple-monsters.txt"
PIN_FILE = V1696_ARCHIVE_PINS
# The sky temple's regions, in four fields A-D.
SKYTEMPLE_REGIONS = 288
SKYTEMPLE_FIELDS = ("A", "B", "C", "D")

# The tables the family's stages read and write.
CHARACTER_INDEX = "characterdata.txt"
SKILL_INDEX = "skilldata.txt"
NAME_TABLE = "textdataname.txt"
QUEST_TEXT_TABLE = "textquest.txt"
CHAT_TABLE = "npcchat.txt"
STANDING_TABLE = "npcpos.txt"
REGION_TABLE = "regioncode.txt"
ZONE_TABLE = "textzonename.txt"
TELEPORT_DATA = "teleportdata.txt"
TELEPORT_BUILDING = "teleportbuilding.txt"
TELEPORT_LINK = "teleportlink.txt"
GATE_TABLES = (TELEPORT_DATA, TELEPORT_BUILDING, TELEPORT_LINK)
# The key variant_gates.merge_gate_tables holds the name table under.
GATE_TEXT = "text"
# Regioncode's placeholder for a region it never named.
REGION_PLACEHOLDER = "xxx"

# One continent family's own names: its shards, population, marker and
# region prefix (Sky Temple's below; Arabia's in arabia_import.py).
Family = namedtuple("Family", "character_shard skill_shard population_file marker region_prefix")
# One opened source archive: its bytes, its index, and the client it
# came from, which a refusal names.
SourceArchive = namedtuple("SourceArchive", "data index source")
# The client this family's sources come from.
LATER_SOURCE = "v1.696"

PREFIX = "MOB_SKYTEMPLE_"
REGION_PREFIX = "RN_OTHER_SKYTEMPLE_"
FIRST_LEVEL = 131
LAST_LEVEL = 178
SKYTEMPLE = Family(CHARACTER_SHARD, SKILL_SHARD, POPULATION_FILE, MARKER, REGION_PREFIX)

# The client-only nest posture (#3269): the client tables carry placements
# but no tactics, so an ordinary aggressive field monster is synthesized -
# respawn 1-3 seconds and sight 100, the commonest authored values of the
# population evidence the native server ships. Port-only inference.
CLIENT_NEST_RESPAWN_MIN_SEC = 1
CLIENT_NEST_RESPAWN_MAX_SEC = 3
CLIENT_NEST_SIGHT_RANGE = 100
# The home radius and spawn spread: the evidence's commonest for a
# respawning nest, as cap110_monsters.py CLIENT_NEST_RADIUS explains (a
# radius 0 nest keeps its monsters homing forever).
CLIENT_NEST_RADIUS = 700
CLIENT_NEST_GENERATE_RADIUS = 600


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# verify_archives
#
# The mall-avatar import pins these archives (v1696_archive_pins.json,
# #3250). While that pin file is absent there is nothing to verify
# against; when it lands, a changed archive fails the build before any
# of it is read, as the VSRO pin does (#1745).
# ================
def verify_archives(root):
	if not PIN_FILE.is_file():
		return
	pin = json.loads(PIN_FILE.read_text(encoding="utf-8"))
	pins = pin.get("archives") if isinstance(pin, dict) else None
	if not isinstance(pins, dict):
		raise ValueError(f"{PIN_FILE} is not a pin file")
	for name in ("Map", "Media", "Data", "Particles"):
		if name in pins:
			tables.verify_vsro_archive(root, name, pins)


# ================
# open_archive
# ================
def open_archive(root, name):
	path = Path(root) / f"{name}.pk2"
	if not path.is_file():
		raise ValueError(f"{path} not found; {build_env.V1696_ROOT_ENV} must name the v1.696 client folder")
	handle = open(path, "rb")
	return path, handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ)


# ================
# field_regions
#
# {region id: field letter} of the RN_OTHER_SKYTEMPLE_* regioncode rows,
# and the four named entry regions (the rows named exactly
# RN_OTHER_SKYTEMPLE_A..D).
# ================
def field_regions(regioncode_rows):
	fields, named = {}, {}
	for row in regioncode_rows:
		if len(row) < 3 or not row[1].isdigit():
			continue
		code = row[2].strip()
		if not code.startswith(REGION_PREFIX):
			continue
		letter = code[len(REGION_PREFIX):][:1]
		if letter not in "ABCD":
			continue
		fields[int(row[1])] = letter
		if code == REGION_PREFIX + letter:
			named[letter] = int(row[1])
	return fields, named


# ================
# placements
#
# The in-field monster placements of the later npcpos.txt: one
# (codename, region, x, y, z) per distinct row naming a MOB_SKYTEMPLE_*
# character whose region is one of the fields'. npcpos names characters
# by their later identity (the join alexandria_npcs makes) and writes
# the region as the signed u16 the server's own parser normalizes.
# ================
def placements(npcpos_rows, codename_by_id, fields):
	found, seen = [], set()
	for row in npcpos_rows:
		if len(row) < 5 or row[0] not in codename_by_id:
			continue
		code = codename_by_id[row[0]]
		if not code.startswith(PREFIX):
			continue
		try:
			region, x, y, z = int(row[1]) & 0xFFFF, float(row[2]), float(row[3]), float(row[4])
		except ValueError:
			continue
		if region not in fields:
			continue
		key = (code, region, row[2], row[3], row[4])
		if key in seen:
			continue
		seen.add(key)
		found.append((code, region, x, y, z))
	return found


# ================
# select_kinds
#
# The placed kinds, converted to the v1.150 layout. A placed kind
# outside the authored level window is a data-contract break, refused
# by name rather than silently dropped or admitted.
# ================
def select_kinds(later, placed_codes):
	refs = {}
	for code in sorted(placed_codes):
		row = later.get(code)
		if row is None:
			raise ValueError("placed monster has no later character row: " + code)
		level = int(row[57])
		if not FIRST_LEVEL <= level <= LAST_LEVEL:
			raise ValueError(f"placed monster {code} is level {level}, outside {FIRST_LEVEL}-{LAST_LEVEL}")
		refs[code] = characters.convert_character(row)
	return refs


# ================
# client_controls
#
# The tactics key set at the client-only posture: an ordinary aggressive
# field monster (AggressType 0, as the server reads it) with the
# synthesized sight range and no champion. Every other field is 0, the
# value the native template itself keeps for an anchor whose tactics
# row it does not hold.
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
# build_population
#
# The field nests from the placements alone, in the Version-2 envelope
# the cap-110 populations use. One placement of an admitted kind is one
# nest standing on its point, with the evidence's commonest home radius
# and spawn spread, holding one monster. Nest identities are sequential over the sorted placements,
# so a rebuild of the same client writes the same file.
# ================
def build_population(found, refs):
	ordered = sorted((p for p in found if p[0] in refs), key=lambda p: (p[1], p[0], p[2], p[3], p[4]))
	rows = []
	for nest_id, (code, region, x, y, z) in enumerate(ordered, 1):
		rows.append({
			"Codename": code, "NestID": nest_id, "WorldID": FIELD_WORLD, "RegionID": region,
			"X": x, "Y": y, "Z": z, "Radius": CLIENT_NEST_RADIUS,
			"GenerateRadius": CLIENT_NEST_GENERATE_RADIUS, "MaxCount": 1,
			"RespawnDelayMinSec": CLIENT_NEST_RESPAWN_MIN_SEC,
			"RespawnDelayMaxSec": CLIENT_NEST_RESPAWN_MAX_SEC,
			"Respawn": True, "InitialDir": 0, "ChampionGenPercentage": 0,
			"Controls": client_controls(), "Champion": None,
		})
	return {"Version": 2, "Rows": rows}


# ================
# later_object_texts
#
# The later client's name texts in the layout the gate and name merges
# consume (the VSRO textdata_object shape: service, key, Korean, ...,
# English in the ninth column). v1.696 shards textdata_object.txt
# behind a manifest, and its rows carry an identity column the VSRO
# rows lack: service, id, key, Korean, five locale slots this build
# leaves 0, the English text, three more slots, then English variants.
# The conversion keeps the Korean text and the first authored English
# text; the other v1.150 locales stay empty, as they are for a name the
# source never translated.
# ================
def later_object_texts(read):
	rows = []
	for row in read.rows("textdata_object.txt", characters.translation_rows, indexed_only=True):
		if len(row) < 10 or not row[2]:
			continue
		english = next((row[at] for at in (9, 13, 14, 15, 16)
			if len(row) > at and row[at] not in ("0", "")), "")
		rows.append([row[0], row[2], row[3], "", "", "", "", "", english, ""])
	return rows


# ================
# copy_resource_closure
#
# The Sky Temple family's walk over the later archives (archives maps
# "Data" / "Particles" to (mmap, index)), through the one walk
# (cap110_item_import.walk_closure): monster sounds and every particle
# set walk with the models, a file the tree already holds (native or an
# earlier import) is parsed but never rewritten, and a missing sound or
# effect program is recorded. With tolerate_gaps (Arabia and the later
# layers) every other miss and every unparsable file is recorded too.
# A seed is a Data path, or an (archive, path) pair. Returns the written
# files (under the variant's folder) and the recorded misses.
# ================
def copy_resource_closure(seeds, archives, variant, tolerate_gaps=False):
	from cap110.cap110_item_import import (CLOSURE_GAPS_ALL, CLOSURE_GAPS_MEDIA, CLOSURE_KEEP, WALK_EVERYTHING,
		closure_policy, normalized_path, walk_closure)
	# Normalized before the walk sorts them, as this walk always did, so
	# its files keep their order.
	pending = {(seed[0], normalized_path(seed[1])) if isinstance(seed, tuple) else ("Data", normalized_path(seed))
		for seed in seeds}
	policy = closure_policy(WALK_EVERYTHING, CLOSURE_KEEP, CLOSURE_GAPS_ALL if tolerate_gaps else CLOSURE_GAPS_MEDIA)
	result = walk_closure(pending, variant, archives, policy)
	del result["records"]
	return result


#============================================================================
# The family's stages, shared with Arabia (arabia_import.py) and the
# later fortresses (later_fortress_import.py)
#============================================================================


# ================
# source_archive
#
# One opened source archive with its index, and the client it came from
# (named in a refusal).
# ================
def source_archive(data, source):
	return SourceArchive(data, tables.archive_index(data), source)


# ================
# entered_archive
#
# One v1.696 archive, open until stack closes.
# ================
def entered_archive(stack, root, name):
	_path, handle, data = open_archive(root, name)
	stack.callback(handle.close)
	stack.callback(data.close)
	return data


# ================
# allocate_kinds
#
# Identities for refs above every object row of the variant but the
# family's own shard (kept from the marker), written into the rows.
# ================
def allocate_kinds(variant, refs, prior, character_shard):
	occupied = published_ids.occupied_objects(variant, (character_shard,))
	allocated = monsters.allocate_characters(occupied, sorted(refs), prior.get("characters", {}))
	for code, row in sorted(refs.items()):
		row[1] = str(allocated[code])
	return allocated


# ================
# staged_skills
#
# The skill rows refs' default skills need, from the client's skills as
# the client reads them (its encrypted skilldataenc set when it ships
# one, else the plain manifest, skilldata_enc.py #3374), merged above the
# variant's skills; refs' skill columns are remapped onto them in place.
# ================
def staged_skills(variant, read, refs, prior, skill_shard):
	native_skills = monsters.tree_skills(variant, skill_shard)
	needed = {int(skill) for row in refs.values()
		for skill in row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] if int(skill)}
	source_skills = [row for row in skill_tables.client_skill_rows(read) if len(row) > 3 and row[1].isdigit()]
	client = {int(row[1]): row for row in source_skills}
	source_skills = monsters.add_native_client_skills(source_skills, needed, native_skills, lambda: client)
	added, skill_map = monsters.merge_skills(native_skills, source_skills, needed, prior.get("skills", {}))
	for row in refs.values():
		row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] = [
			str(skill_map[int(skill)]) if int(skill) else "0"
			for skill in row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END]]
	return added


# ================
# write_kinds
#
# The family's character and skill shards, listed in their indexes.
# ================
def write_kinds(variant, family, refs, added):
	variant.write(variant_tables.text_path(family.character_shard),
		monsters.encode_rows(sorted(refs.values(), key=lambda row: int(row[1]))))
	variant.write(variant_tables.text_path(family.skill_shard), monsters.encode_rows(added))
	variant_tables.list_shard(variant, CHARACTER_INDEX, family.character_shard)
	variant_tables.list_shard(variant, SKILL_INDEX, family.skill_shard)


# ================
# current_gate_tables
#
# The variant's gate tables and name table, keyed as
# variant_gates.merge_gate_tables reads them.
# ================
def current_gate_tables(variant):
	current = {name: variant.read(variant_tables.text_path(name)) for name in GATE_TABLES}
	current[GATE_TEXT] = variant.read(variant_tables.text_path(NAME_TABLE))
	return current


# ================
# later_gate_tables
#
# The later client's gate tables and its object texts, keyed the same.
# ================
def later_gate_tables(read, object_texts):
	later = {name: tables.table_rows(read(name)) for name in GATE_TABLES}
	later[GATE_TEXT] = monsters.encode_rows(object_texts)
	return later


# ================
# merge_gates
#
# The prepared gate rows (gate tables, gate codes) merged over current
# and written; a link condition the v1.150 server cannot evaluate is
# dropped and logged. Returns the merge summary. Gates go first: the
# merge rewrites textdataname.txt, and the name step appends onto what
# it leaves.
# ================
def merge_gates(variant, current, prepared, label):
	gate_tables, gate_codes = prepared
	merged, summary = variant_gates.merge_gate_tables(
		current, gate_tables, codes=gate_codes, level_cap=variant_gates.gate_level_cap())
	for dropped in summary.get("droppedConditions", []):
		tables.log(f"{label} gates: link {dropped['from']} -> {dropped['to']}: condition kind "
			f"{dropped['kind']} dropped; the v1.150 server has no evaluator for it")
	for name, content in merged.items():
		variant.write(variant_tables.text_path(NAME_TABLE if name == GATE_TEXT else name), content)
	return summary


# ================
# stage_names
#
# The name rows of the family's kinds the variant lacks, from the later
# object texts, appended to its name table. A name an earlier build
# owned that neither names nor keep holds leaves first. Returns the rows
# appended; a name no text holds refuses.
# ================
def stage_names(variant, object_texts, names, prior, keep=frozenset()):
	base_text = variant.read(variant_tables.text_path(NAME_TABLE))
	known = {row[1] for row in characters.translation_rows(base_text) if len(row) > 1}
	wanted = names - known
	texts = [native_text_row(row) for row in object_texts if len(row) >= 10 and row[1] in wanted]
	missing = wanted - {row[1] for row in texts}
	if missing:
		raise ValueError(f"missing character names: {sorted(missing)}")
	stale_names = set(prior.get("nameSymbols", [])) - names - keep
	if stale_names:
		base_text = monsters.encode_rows(monsters.drop_symboled_rows(characters.translation_rows(base_text), stale_names))
	variant.write(variant_tables.text_path(NAME_TABLE), characters.append_rows(base_text, texts))
	return texts


# ================
# merge_regions
#
# Region codes on the rules the Alexandria map merge uses: a later code
# row of region_ids joins where the variant's row is absent or a
# placeholder; authored(later_rows, current_by_id) adds rows the later
# table omits.
# ================
def merge_regions(variant, later_rows, region_ids, authored=None):
	game_path = variant_tables.text_path(REGION_TABLE)
	current_regions = tables.table_rows(variant.read(game_path))
	current_by_id = {row[1]: row for row in current_regions if len(row) >= 3}
	code_rows = [row for row in later_rows
		if len(row) >= 4 and row[1].isdigit() and int(row[1]) in region_ids
		and current_by_id.get(row[1], [0, 0, REGION_PLACEHOLDER])[2] == REGION_PLACEHOLDER]
	if authored is not None:
		code_rows += authored(later_rows, current_by_id)
	replaced = {row[1] for row in code_rows}
	kept = [row for row in current_regions if len(row) < 2 or row[1] not in replaced]
	variant.write(game_path, monsters.encode_rows(kept + code_rows))


# ================
# merge_zone_names
#
# The later zone names of region_ids, or of keys starting with
# prefixes, appended where the variant lacks their key.
# ================
def merge_zone_names(variant, read, region_ids, prefixes):
	game_path = variant_tables.text_path(ZONE_TABLE)
	raw = variant.read(game_path)
	zone_keys = {row[1] for row in tables.table_rows(raw) if len(row) > 1}
	ids = {str(region) for region in region_ids}
	zone_rows = [native_text_row(row) for row in later_zone_rows(read)
		if len(row) >= 10 and (row[1] in ids or row[1].startswith(prefixes)) and row[1] not in zone_keys]
	variant.write(game_path, characters.append_rows(raw, zone_rows))


#============================================================================
# The off path
#============================================================================


# ================
# keep_rows
#
# The rows of one of the variant's tables that keep(row) holds; a table
# the variant never wrote is the native one and holds no import's rows.
# ================
def keep_rows(variant, name, keep):
	game_path = variant_tables.text_path(name)
	if variant.laid_file(game_path) is None:
		return
	rows = tables.table_rows(variant.read(game_path))
	kept = [row for row in rows if keep(row)]
	if len(kept) != len(rows):
		variant.write(game_path, monsters.encode_rows(kept))


# ================
# strip_symbols
# ================
def strip_symbols(variant, symbols):
	game_path = variant_tables.text_path(NAME_TABLE)
	if variant.laid_file(game_path) is None:
		return
	rows = characters.translation_rows(variant.read(game_path))
	variant.write(game_path, monsters.encode_rows(monsters.drop_symboled_rows(rows, symbols)))


# ================
# strip_gates
#
# The gate rows the marker names: its gates, their buildings, and every
# link touching one of their ids.
# ================
def strip_gates(variant, prior):
	gate_codes = set(prior.get("gateCodes", []))
	if not gate_codes or variant.laid_file(variant_tables.text_path(TELEPORT_DATA)) is None:
		return
	data_rows = tables.table_rows(variant.read(variant_tables.text_path(TELEPORT_DATA)))
	removed_ids = {row[1] for row in data_rows if len(row) > 2 and row[2] in gate_codes}
	if not removed_ids:
		return
	buildings = set(prior.get("gateBuildingCodes", []))
	keep_rows(variant, TELEPORT_DATA, lambda row: len(row) <= 2 or row[2] not in gate_codes)
	keep_rows(variant, TELEPORT_BUILDING, lambda row: len(row) <= 2 or row[2] not in buildings)
	keep_rows(variant, TELEPORT_LINK, lambda row: len(row) <= 2 or (row[1] not in removed_ids and row[2] not in removed_ids))


# ================
# strip_owned_rows
#
# The table rows a marker owns: names, speech, presentation, gates, NPC
# talk and standings, region codes. Standings of kinds the native tables
# own carry the native id, so they leave by their exact row, never by id
# (Arabia).
# ================
def strip_owned_rows(variant, prior, region_prefix):
	symbols = set(prior.get("nameSymbols", [])) | set(prior.get("gateTextSymbols", []))
	if symbols:
		strip_symbols(variant, symbols)
	speech_symbols = set(prior.get("speechSymbols", []))
	if speech_symbols:
		keep_rows(variant, QUEST_TEXT_TABLE, lambda row: len(row) <= 1 or row[1] not in speech_symbols)
	effects.reap_later_effects(variant, prior)
	strip_gates(variant, prior)
	chat_codes = set(prior.get("chatCodes", prior.get("npcCodes", [])))
	if chat_codes:
		keep_rows(variant, CHAT_TABLE, lambda row: len(row) <= 1 or row[1] not in chat_codes)
	npc_ids = {str(identity) for identity in prior.get("npcIds", [])}
	npc_standings = {tuple(row) for row in prior.get("npcStandings", [])}
	if npc_ids or npc_standings:
		keep_rows(variant, STANDING_TABLE,
			lambda row: len(row) < 1 or (row[0] not in npc_ids and tuple(row[:5]) not in npc_standings))
	region_ids = {str(region) for region in prior.get("regions", [])}
	if region_ids:
		keep_rows(variant, REGION_TABLE,
			lambda row: len(row) <= 2 or row[1] not in region_ids or not row[2].startswith(region_prefix))


# ================
# remove_owned
#
# The off path, the Sky Temple family's one implementation (Arabia
# calls it with its own family): everything the marker owns leaves -
# the shards, the population, the NPC standings and talk rows, the
# copied files and the owned name, characterinfo, animation and gate
# rows.
# ================
def remove_owned(variant, prior, family=SKYTEMPLE):
	if prior:
		strip_owned_rows(variant, prior, family.region_prefix)
	variant_tables.remove_file(variant, family.population_file)
	variant_tables.remove_shard(variant, CHARACTER_INDEX, family.character_shard)
	variant_tables.remove_shard(variant, SKILL_INDEX, family.skill_shard)
	for game_path in prior.get("files", []):
		if variant.laid_file(game_path) is not None:
			variant.remove(game_path)
	(variant.root / family.marker).unlink(missing_ok=True)
	return {"enabled": False}


#============================================================================
# The import
#============================================================================


# ================
# add_skytemple
# ================
def add_skytemple(native, output, source=None, closure=copy_resource_closure):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("sky temple output must be separate from the native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not enabled():
			return remove_owned(variant, prior)
		root = Path(source) if source else build_env.v1696_input_root()
		verify_archives(root)
		with ExitStack() as stack:
			return stage_skytemple(variant, lambda name: entered_archive(stack, root, name), prior, closure)


# ================
# skytemple_kinds
#
# The later client's sky temple fields, the monsters placed in them and
# their kinds: (fields, placements, refs).
# ================
def skytemple_kinds(read):
	later = later_tables.characters(read)
	codename_by_id = {row[1]: row[2] for row in later.values()}
	fields, _named = field_regions(tables.table_rows(read(REGION_TABLE)))
	if len(fields) != SKYTEMPLE_REGIONS or set(fields.values()) != set(SKYTEMPLE_FIELDS):
		raise ValueError(f"v1.696 regioncode names {len(fields)} sky temple regions, expected {SKYTEMPLE_REGIONS} in four fields")
	found = placements(tables.table_rows(read(STANDING_TABLE)), codename_by_id, fields)
	if not found:
		raise ValueError("v1.696 npcpos places no sky temple monsters in the fields")
	return fields, found, select_kinds(later, {code for code, *_rest in found})


# ================
# stage_skytemple
#
# The on path; see add_skytemple. open_later(name) opens one v1.696
# archive for the pass.
# ================
def stage_skytemple(variant, open_later, prior, closure):
	media = open_later("Media")
	archive_hashes = {"Media": tables.sha256_of(media)}
	read = later_tables.Archive.media(media, tables.archive_index(media))
	fields, found, refs = skytemple_kinds(read)
	population = build_population(found, refs)
	allocated = allocate_kinds(variant, refs, prior, CHARACTER_SHARD)
	added = staged_skills(variant, read, refs, prior, SKILL_SHARD)
	object_texts = later_object_texts(read)
	current = current_gate_tables(variant)
	pre_gate_keys = {row[1] for row in tables.table_rows(current[GATE_TEXT]) if len(row) > 1}
	gate_tables, gate_codes = prepare_gates(
		later_gate_tables(read, object_texts),
		tables.table_rows(variant.native.read(variant_tables.text_path(TELEPORT_DATA))),
		{row[1] for row in tables.table_rows(current[TELEPORT_DATA]) if len(row) > 1},
		variant_gates.gate_building_taken(current[TELEPORT_BUILDING], variant, CHARACTER_SHARD, allocated),
		d_arrival(found, fields),
	)
	gate_summary = merge_gates(variant, current, (gate_tables, gate_codes), "sky temple")
	write_kinds(variant, SKYTEMPLE, refs, added)
	texts = stage_names(variant, object_texts, {row[5] for row in refs.values()}, prior)
	presentation = effects.stage_later_effects(effects.LaterEffects(variant, effects.later_skill_effect_text(read),
		{row[3] for row in added}, lambda code: code.startswith(PREFIX), refs, prior))
	merge_regions(variant, tables.table_rows(read(REGION_TABLE)), fields)
	merge_zone_names(variant, read, fields, tuple(sorted({REGION_PREFIX + letter + "_" for letter in SKYTEMPLE_FIELDS})))
	variant.write(variant_tables.text_path(POPULATION_FILE), (json.dumps(population) + "\n").encode())
	map_archive = source_archive(open_later("Map"), LATER_SOURCE)
	archive_hashes["Map"] = tables.sha256_of(map_archive.data)
	terrain = later_sectors.stage_map(variant, map_archive, later_sectors.region_sectors(fields), "sky temple")
	data_archive, particles = source_archive(open_later("Data"), LATER_SOURCE), open_later("Particles")
	archive_hashes["Data"] = tables.sha256_of(data_archive.data)
	archive_hashes["Particles"] = tables.sha256_of(particles)
	archives = {"Data": (data_archive.data, data_archive.index), "Particles": (particles, tables.archive_index(particles))}
	copied = terrain["copied"] + later_sectors.copy_sector_navmesh(data_archive, terrain["sectors"], variant, terrain["objectRemap"])
	seeds = later_sectors.object_seeds(variant, terrain, "sky temple")
	seeds |= {"res/" + row[characters.MODEL_COLUMN].replace("\\", "/")
		for row in refs.values() if row[characters.MODEL_COLUMN] not in ("", "xxx")}
	closure_result = closure(seeds, archives, variant)
	copied += closure_result["files"]
	later_sectors.enable_mapinfo(variant, terrain["sectors"])
	summary = {
		"enabled": True,
		"characters": {code: int(row[1]) for code, row in refs.items()},
		"skills": {row[3]: int(row[1]) for row in added},
		"nests": len(population["Rows"]),
		"kinds": len(refs),
		"regions": sorted(fields),
		"sectors": [[x, y] for x, y in terrain["sectors"]],
		"placements": len(found),
		"tileRemap": {str(k): v for k, v in sorted(terrain["tileRemap"].items())},
		"objectRemap": {str(k): v for k, v in sorted(terrain["objectRemap"].items())},
		"tileTextureClashes": later_sectors.clashes(copied),
		"missingSounds": closure_result["missingSounds"],
		"missingEffects": closure_result["missingEffects"],
		"gates": gate_summary,
		"gateCodes": list(gate_codes),
		"gateBuildingCodes": sorted(row[2] for row in tables.table_rows(gate_tables[TELEPORT_BUILDING])),
		"gateTextSymbols": sorted(({
			row[4] for row in tables.table_rows(gate_tables[TELEPORT_DATA]) if len(row) > 4
		} | {
			row[5] for row in tables.table_rows(gate_tables[TELEPORT_BUILDING]) if len(row) > 5
		}) - pre_gate_keys),
		**presentation,
		# Owned names follow characters.owned_name_symbols
		# (#3767): the old union with the base table claimed rows
		# this build never added, and the off reap drops them.
		"nameSymbols": characters.owned_name_symbols(texts, prior.get("nameSymbols", []),
			{row[5] for row in refs.values()}),
		"files": later_sectors.owned_files(prior, copied),
		"archives": archive_hashes,
	}
	write_atomically(variant.root / MARKER, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--native-extracted", required=True)
	parser.add_argument("--output", required=True)
	parser.add_argument("--source-root")
	args = parser.parse_args()
	print(json.dumps(add_skytemple(args.native_extracted, args.output, args.source_root), indent=2))
