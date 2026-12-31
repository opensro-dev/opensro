"""
===========================================================================

variant_gates.py - the Alexandria variant's teleport-gate tables

The gate rows the variant carries (the city's gates and ferry, the
authored crossings, the tomb and temple gates behind their flags), the
level cap their conditions are clamped to, and the pure merge of the
VSRO teleportdata, teleportbuilding and teleportlink rows into the native
tables. The merge is pure functions over table bytes; the gates step
(add_gates, at the end) reads the tables and writes the merge, and the
later importers (Arabia, Roc, Sky Temple, the cap-110 quests) reuse the
merge for their own gates. Split out of build_alexandria_variant.py; the
step moved here too, so its key is this module's code (#4251).

===========================================================================
"""

import itertools
import typing

from vsro import import_vsro_alexandria as stage1
from content import later_tables

from variant.variant_files import log, log_omitted_links
from content import variant_tables
from core import game_tree
from content import pharaoh_temple as temple
from core import published_ids
from content.alexandria_map_tables import native_text_row
from content.alexandria_npcs import append_rows
from core import build_env

# Port-only, not native: the city's gates and ferry, plus the two authored
# outdoor crossings: Delta East is Abundance Ground; Delta West is Forbidden Plain.
# Ferry teleportdata names an NPC, not a teleportbuilding.
# The crossings' far ends come from stage 1, which imports their terrain.
GATE_CODES = (
	"GATE_SD1", "GATE_SD2", "GATE_NPC_SD_M_AREA_FERRY", "GATE_DELTA_GATE_E", "GATE_DELTA_GATE_W"
) + stage1.CROSSING_GATE_CODES
# Port-only, not native: the Pharaoh Tomb's gates, added with SRO_PHARAOH_TOMB.
# The one entrance in Kings Valley links to the three tomb exits. The source's
# GATE_TOMBOSIRIS_* rows have no position and are not carried.
TOMB_GATE_CODES = (
	"GATE_TOMB_GATE_IN", "GATE_TOMB_GATE_OUT_1", "GATE_TOMB_GATE_OUT_2", "GATE_TOMB_GATE_OUT_3"
)
# Port-only, not native: the Pharaoh Temple's four gates, added with
# SRO_PHARAOH_TEMPLE (pharaoh_temple.py): the two clicked desert gates and the
# two walk-in gates inside the Temple. Their world column is flattened (below).
TEMPLE_GATE_CODES = temple.GATE_CODES

# The three gate tables, and the key the merge holds the object-name text
# table under: textdataname.txt in the native tree, textdata_object.txt in
# the source client.
TELEPORT_DATA = "teleportdata.txt"
TELEPORT_BUILDING = "teleportbuilding.txt"
TELEPORT_LINK = "teleportlink.txt"
GATE_TABLES = (TELEPORT_DATA, TELEPORT_BUILDING, TELEPORT_LINK)
TEXT_TABLE = "text"
NATIVE_TEXT_FILE = "textdataname.txt"
SOURCE_TEXT_FILE = "textdata_object.txt"

# teleportdata: a gate's id, its code, the building (or NPC) it stands on
# and its name's text key.
TELEPORT_COLUMNS = 13
TELEPORT_ID_COLUMN = 1
TELEPORT_CODE_COLUMN = 2
TELEPORT_BUILDING_COLUMN = 3
TELEPORT_TEXT_COLUMN = 4
# The last teleportdata column names the destination game world. The source's
# tomb exits name worlds 57-59, one per tomb. The v1.150 world table does not
# define them, but the port does while SRO_PHARAOH_TOMB is on (the three
# permanent per-tomb worlds, #1750), so the column stands as authored and the
# server resolves it through its widened world catalogue.
TELEPORT_WORLD_COLUMN = 12

# teleportbuilding, an object table: every object's id and code sit in the
# same two columns; a building's name's text key follows.
BUILDING_COLUMNS = 58
OBJECT_ID_COLUMN = 1
OBJECT_CODE_COLUMN = 2
BUILDING_TEXT_COLUMN = 5
# The server spawns a gate building at GID 250000 + its id, below the
# ground items' band at 300000 (npcworlddata.go, domain.GroundItemGIDBase:
# "teleport identity overflow"), so a building id stays under 50000.
BUILDING_ID_LIMIT = 50000

# teleportlink: whether the row is in service, its two ends, the
# scheduling pair, then five conditions of [kind, operand, operand].
LINK_COLUMNS = 21
LINK_SERVICE_COLUMN = 0
LINK_FROM_COLUMN = 1
LINK_TO_COLUMN = 2
LINK_SCHEDULE_COLUMNS = slice(4, 6)
# The one scheduling pair the v1.150 server accepts.
LINK_SCHEDULE_ALWAYS = ["1", "0"]
LINK_CONDITIONS_START = 6
LINK_CONDITION_WIDTH = 3
LINK_CONDITION_COLUMNS = range(LINK_CONDITIONS_START, LINK_COLUMNS, LINK_CONDITION_WIDTH)
NO_CONDITION_KIND = 0
NO_CONDITION = ["0", "0", "0"]
IN_SERVICE = "1"
LINK_KIND_LEVEL = 1
# The condition kinds the v1.150 server's portal catalogue evaluates
# (portalAdmission): 1 level, 2 transport, 4 and 5 an item held (5 spends
# one), 6 outside job mode (portal_conditions.go, #3399), 7 thief suit
# with a transport (#1749 PR-C(ii)). Any other kind is dropped and
# reported, below.
LINK_KINDS_EVALUATED = (1, 2, 4, 5, 6, 7)
# The item kinds: Data_1 is an item identity of the source client, which
# the variant's item tables number differently.
LINK_KINDS_ITEM = (4, 5)

# The object-name text table: a row's key, and the width of a whole row.
TEXT_KEY_COLUMN = 1
TEXT_COLUMNS = 10

# The v1.150 server's level cap (levels.json levelCap). The VSRO links need
# level 95 for a cap of 110; clamped here so the city stays reachable.
NATIVE_LEVEL_CAP = 90
# The server's max-level spellings (progression/levelcap.go MaxLevelFromEnv):
# the gate conditions are clamped to the max the shard runs, read with the
# same values the server accepts so build and server can never disagree.
# SRO_MAX_LEVEL names the max directly; SRO_LEVEL_CAP is its kept alias and
# speaks only when the numeric setting does not (owner 2026-12-06, #5013).
MAX_LEVEL_FLAG = "SRO_MAX_LEVEL"
LEVEL_CAP_FLAG = "SRO_LEVEL_CAP"
# The highest level either spelling may name: the installed v1.150 curve's
# last row (progression.MaxLevelMax).
MAX_LEVEL_MAX = 140
# The degree-10 stopping level (progression.Degree10LevelCap): it admits the
# degree-10 levels of the same installed curve and lifts no expansion rule,
# so conditions clamp to 100 while every cap-110 table stays off.
DEGREE10_LEVEL_CAP = 100
EXPANSION_LEVEL_CAP = 110


# ================
# GateNumbering
#
# How one merge numbers its gates: ids maps every source teleport id to
# the variant's (a gate the native table holds keeps the native id, by
# code), new_ids are the source ids of the gates being added, and
# source_codes and native_ids name a source id's code and a code's
# native id.
# ================
class GateNumbering(typing.NamedTuple):
	ids: dict
	new_ids: set
	source_codes: dict
	native_ids: dict


# ================
# by_column
# ================
def by_column(raw, column, width=0):
	"""{value of column: row} of a table, keeping rows at least width wide."""
	return {row[column]: row for row in stage1.table_rows(raw) if len(row) > column and len(row) >= width}


# ================
# by_ids
#
# The object ids an object table's rows hold.
# ================
def by_ids(raw):
	rows = [row for row in stage1.table_rows(raw) if len(row) > OBJECT_ID_COLUMN]
	return {int(row[OBJECT_ID_COLUMN]) for row in rows if row[OBJECT_ID_COLUMN].isdigit()}


#============================================================================
# Gate building ids
#============================================================================


# ================
# free_building_ids
#
# count building ids no object holds, the highest first under
# BUILDING_ID_LIMIT: the native items and characters sit low, the later
# imports' fresh ids above the limit, so the top of the band is free.
# ================
def free_building_ids(taken, count):
	taken = set(taken)
	free = (candidate for candidate in range(BUILDING_ID_LIMIT - 1, 0, -1) if candidate not in taken)
	out = list(itertools.islice(free, count))
	if len(out) < count:
		raise ValueError("no free gate building id under the server's limit")
	return out


# ================
# gate_building_taken
#
# The ids, as strings, a later gate import's buildings must step over:
# its teleportbuilding table as it stands (its own earlier rows already
# stripped, so a rebuild keeps its chain), every other object of the tree
# and the pin (published_ids.taken_objects, its own character shard left
# out), and the characters it just allocated, which its shard holds only
# once written. Numbered against teleportbuilding alone, the Sky Temple
# gate took the id a fox pet held (#4004).
# ================
def gate_building_taken(buildings_raw, tree, character_shard, allocated):
	held = published_ids.taken_objects(tree, (character_shard, TELEPORT_BUILDING), BUILDING_ID_LIMIT)
	held |= by_ids(buildings_raw) | {int(identity) for identity in allocated.values()}
	return {str(identity) for identity in held}


# ================
# building_identities
#
# {source id: variant id} for gate building rows (id in column 1, code in
# column 2), the one numbering rule of every gate import: a code the pin
# holds takes its released id, since a player's appointed rebirth gate
# names it by id (#4024); a source id no object holds and under the
# server's band keeps itself; any other takes a free id under the limit.
# taken holds the pin's ids, a code's own among them, so the pinned rows
# are settled first and never read their own id as a clash.
# ================
def building_identities(rows, taken):
	pinned = published_ids.published(published_ids.OBJECTS)
	coded = [row for row in rows if len(row) > OBJECT_CODE_COLUMN and row[OBJECT_CODE_COLUMN] in pinned]
	ids = {row[OBJECT_ID_COLUMN]: str(pinned[row[OBJECT_CODE_COLUMN]]) for row in coded}
	held = set(taken) | {int(identity) for identity in ids.values()}
	unpinned = [row[OBJECT_ID_COLUMN] for row in rows if row[OBJECT_ID_COLUMN] not in ids]
	moving = [identity for identity in unpinned if int(identity) in held or int(identity) >= BUILDING_ID_LIMIT]
	staying = [identity for identity in unpinned if identity not in set(moving)]
	ids.update({identity: identity for identity in staying})
	fresh = free_building_ids(held | {int(row[OBJECT_ID_COLUMN]) for row in rows}, len(moving))
	ids.update({identity: str(new) for identity, new in zip(moving, fresh)})
	return ids


# ================
# gate_buildings
#
# A gate building is an object: its id shares one space with every item
# and character (#3994). A VSRO building id another object already holds
# moves to a fresh id from the id owner (published_ids), in place in
# buildings; returns {old id: new id} for the gate rows that name it.
# Released items keep theirs: r203q shipped six Halloween avatars on the
# ids of the Alexandria and temple gate buildings (27751-27756), and the
# client resolved one object for both. The server and the hiding rules
# name a building by code, never by id, so the building is free to move.
# ================
def gate_buildings(buildings, taken):
	ids = building_identities(buildings, taken)
	old_ids = [row[OBJECT_ID_COLUMN] for row in buildings]
	for row in buildings:
		row[OBJECT_ID_COLUMN] = ids[row[OBJECT_ID_COLUMN]]
	return {old: ids[old] for old in old_ids if ids[old] != old}


#============================================================================
# Links and their conditions
#============================================================================


# ================
# is_unevaluated
# ================
def is_unevaluated(condition):
	"""Whether a link condition is of a kind the v1.150 server does not evaluate."""
	kind = int(condition[0])
	return kind != NO_CONDITION_KIND and kind not in LINK_KINDS_EVALUATED


# ================
# translate_condition
#
# One link condition [kind, operand, operand] as the native table holds
# it: a level clamped to the build's cap, an item renumbered through
# items, a kind the server does not evaluate emptied (the server refuses
# the whole catalogue otherwise). None when an item condition names an
# item items does not map.
# ================
def translate_condition(condition, level_cap, items):
	kind, operand, second = condition
	if int(kind) in LINK_KINDS_ITEM:
		item = items.get(operand)
		return None if item is None else [kind, item, second]
	if kind == str(LINK_KIND_LEVEL) and int(operand) > level_cap:
		return [kind, str(level_cap), second]
	return list(NO_CONDITION) if is_unevaluated(condition) else condition


# ================
# translate_link
# ================
def translate_link(row, ids, level_cap, dropped=None, items=None):
	"""
	One VSRO teleportlink row for the native table: its two ends renumbered by
	teleport code, the scheduling word set to the one v1.150 server accepts
	(1), a level condition clamped to the build's cap, an item condition's
	item renumbered through items ({source item id: variant item id}) and
	conditions of a kind the server does not evaluate dropped. Every drop is
	appended to dropped (when given) as {"from", "to", "kind", "operands"}
	with the renumbered ends, so the loss is reported, never silent (#1749
	PR-C(i); kind 3 still has no port evaluator).

	Returns None when an item condition names an item items does not map:
	dropping that condition would open a keyed gate to everyone, so the
	whole link stays out (merge_gate_tables reports it). The conditions
	dropped ahead of that item's are still reported, as they always were.
	"""
	columns = list(row[:LINK_COLUMNS])
	columns[LINK_FROM_COLUMN], columns[LINK_TO_COLUMN] = ids[row[LINK_FROM_COLUMN]], ids[row[LINK_TO_COLUMN]]
	columns[LINK_SCHEDULE_COLUMNS] = LINK_SCHEDULE_ALWAYS
	sources = [columns[at:at + LINK_CONDITION_WIDTH] for at in LINK_CONDITION_COLUMNS]
	translated = [translate_condition(source, level_cap, items or {}) for source in sources]
	unmapped = translated.index(None) if None in translated else len(translated)
	lost = [source for source in sources[:unmapped] if is_unevaluated(source)]
	if dropped is not None:
		dropped.extend(dropped_condition(columns, source) for source in lost)
	if unmapped < len(translated):
		return None
	return columns[:LINK_CONDITIONS_START] + [value for condition in translated for value in condition]


# ================
# dropped_condition
# ================
def dropped_condition(columns, condition):
	"""The report of one condition a link lost, by the link's renumbered ends."""
	return {
		"from": columns[LINK_FROM_COLUMN], "to": columns[LINK_TO_COLUMN],
		"kind": int(condition[0]), "operands": condition[1:]
	}


# ================
# joins_new_gate
#
# Whether a source link belongs in the merge: in service, with a new
# gate at one end, and at the other a new gate or one the native table
# holds by code.
# ================
def joins_new_gate(row, numbering):
	if len(row) != LINK_COLUMNS or row[LINK_SERVICE_COLUMN] != IN_SERVICE:
		return False
	near, far = row[LINK_FROM_COLUMN], row[LINK_TO_COLUMN]
	if near not in numbering.new_ids and far not in numbering.new_ids:
		return False
	other = far if near in numbering.new_ids else near
	return other in numbering.new_ids or numbering.source_codes.get(other) in numbering.native_ids


# ================
# omitted_link
# ================
def omitted_link(row, ids):
	"""The report of a link left out for an item the variant does not carry."""
	conditions = [row[at:at + LINK_CONDITION_WIDTH] for at in LINK_CONDITION_COLUMNS]
	return {
		"from": ids[row[LINK_FROM_COLUMN]], "to": ids[row[LINK_TO_COLUMN]],
		"items": sorted({condition[1] for condition in conditions if int(condition[0]) in LINK_KINDS_ITEM})
	}


# ================
# gate_links
#
# The source links that join the new gates, translated; with the
# conditions they lost and the links left out whole.
# ================
def gate_links(links_raw, numbering, level_cap, items):
	dropped = []
	joining = [row for row in stage1.table_rows(links_raw) if joins_new_gate(row, numbering)]
	translated = [(row, translate_link(row, numbering.ids, level_cap, dropped, items)) for row in joining]
	links = [link for _, link in translated if link is not None]
	omitted = [omitted_link(row, numbering.ids) for row, link in translated if link is None]
	return links, dropped, omitted


#============================================================================
# The merge
#============================================================================


# ================
# gate_numbering
#
# The merge's numbering, refused when the source lacks one of codes or
# when a new gate's source id is already a native teleport id.
# ================
def gate_numbering(native_gates, source_gates, codes):
	native_ids = {code: row[TELEPORT_ID_COLUMN] for code, row in native_gates.items()}
	source_codes = {row[TELEPORT_ID_COLUMN]: code for code, row in source_gates.items()}
	new_ids = {row[TELEPORT_ID_COLUMN] for code, row in source_gates.items() if code in codes}
	if len(new_ids) != len(codes):
		raise SystemExit(f"VSRO teleportdata lacks some of {codes}")
	if new_ids & set(native_ids.values()):
		raise SystemExit("a VSRO gate id is already a native teleport id")
	ids = {source_id: native_ids.get(code, source_id) for source_id, code in source_codes.items()}
	return GateNumbering(ids, new_ids, source_codes, native_ids)


# ================
# gate_data_rows
#
# The new gates' teleportdata rows; a gate named in flatten has its
# destination world set to the persistent world.
# ================
def gate_data_rows(source_gates, codes, flatten):
	rows = [list(source_gates[code]) for code in codes]
	for row in [row for code, row in zip(codes, rows) if code in flatten]:
		row[TELEPORT_WORLD_COLUMN] = temple.SOURCE_WORLD_COLUMN_VALUE
	return rows


# ================
# gate_building_rows
#
# The source building rows the gates stand on, and the standalone ones
# named by code; refused when a standalone code has no row.
# ================
def gate_building_rows(buildings_raw, building_ids, standalone):
	whole = [row for row in stage1.table_rows(buildings_raw) if len(row) >= BUILDING_COLUMNS]
	rows = [
		list(row) for row in whole
		if row[OBJECT_ID_COLUMN] in building_ids or row[OBJECT_CODE_COLUMN] in standalone
	]
	missing = standalone - {row[OBJECT_CODE_COLUMN] for row in rows}
	if missing:
		raise SystemExit(f"VSRO teleportbuilding lacks {sorted(missing)}")
	return rows


# ================
# gate_text_rows
#
# The names of the new gates and buildings the native text table lacks,
# as native rows.
# ================
def gate_text_rows(native_text, source_text, data_rows, buildings):
	wanted = {row[TELEPORT_TEXT_COLUMN] for row in data_rows} | {row[BUILDING_TEXT_COLUMN] for row in buildings}
	held = {row[TEXT_KEY_COLUMN] for row in stage1.table_rows(native_text) if len(row) > TEXT_KEY_COLUMN}
	texts = {
		row[TEXT_KEY_COLUMN]: row for row in stage1.table_rows(source_text)
		if len(row) >= TEXT_COLUMNS and row[TEXT_KEY_COLUMN] in wanted
	}
	return [native_text_row(texts[key]) for key in sorted(texts) if key not in held]


# ================
# without_gates
#
# The teleport tables with the gates in gate_codes taken out, their
# buildings by codename and every link touching one of those gates: an
# importer's earlier pass, or its whole off path. Tables without them
# come back as they are.
# ================
def without_gates(current, gate_codes, building_codes):
	data = stage1.table_rows(current[TELEPORT_DATA])
	gone = {row[TELEPORT_ID_COLUMN] for row in data if len(row) > TELEPORT_CODE_COLUMN and row[TELEPORT_CODE_COLUMN] in gate_codes}
	if not gone:
		return current
	kept = dict(current)
	kept[TELEPORT_DATA] = variant_tables.encode_rows([row for row in data
		if len(row) <= TELEPORT_CODE_COLUMN or row[TELEPORT_CODE_COLUMN] not in gate_codes])
	kept[TELEPORT_BUILDING] = variant_tables.encode_rows([row for row in stage1.table_rows(current[TELEPORT_BUILDING])
		if len(row) <= OBJECT_CODE_COLUMN or row[OBJECT_CODE_COLUMN] not in building_codes])
	kept[TELEPORT_LINK] = variant_tables.encode_rows([row for row in stage1.table_rows(current[TELEPORT_LINK])
		if len(row) <= LINK_TO_COLUMN or not {row[LINK_FROM_COLUMN], row[LINK_TO_COLUMN]} & gone])
	return kept


# ================
# merge_gate_tables
# ================
def merge_gate_tables(
	native, vsro, codes=GATE_CODES, level_cap=NATIVE_LEVEL_CAP, flatten=(), items=None, taken=frozenset(),
	buildings=()
):
	"""
	The native tables with the gates in codes added. native and vsro map
	"teleportdata.txt", "teleportbuilding.txt", "teleportlink.txt" and
	"text" (textdataname / textdata_object) to raw bytes. Teleport ids differ
	between the clients, so links are renumbered by code; the new gates take
	their VSRO ids, which the native table does not use. A gate named in
	flatten has its destination world set to the persistent world (the
	temple's source world 60 does not exist in the port). items maps the
	source client's item ids to the variant's for item conditions
	(translate_link); a link whose item does not map is left out and
	listed under omittedLinks. taken is the object ids other rows hold
	(gate_buildings). buildings names teleportbuilding rows no teleport row
	points at, by code: objects the server places itself (the temple's
	sanctum teleporters), numbered and named as every gate building is.
	Returns {name: bytes} for the changed files, and the list of gates
	added.
	"""
	native_gates = by_column(native[TELEPORT_DATA], TELEPORT_CODE_COLUMN, TELEPORT_COLUMNS)
	source_gates = by_column(vsro[TELEPORT_DATA], TELEPORT_CODE_COLUMN, TELEPORT_COLUMNS)
	numbering = gate_numbering(native_gates, source_gates, codes)

	data_rows = gate_data_rows(source_gates, codes, flatten)
	building_ids = {row[TELEPORT_BUILDING_COLUMN] for row in data_rows}
	building_rows = gate_building_rows(vsro[TELEPORT_BUILDING], building_ids, set(buildings))
	moved = gate_buildings(building_rows, taken | by_ids(native[TELEPORT_BUILDING]))
	for row in data_rows:
		row[TELEPORT_BUILDING_COLUMN] = moved.get(row[TELEPORT_BUILDING_COLUMN], row[TELEPORT_BUILDING_COLUMN])
	links, dropped_conditions, omitted_links = gate_links(vsro[TELEPORT_LINK], numbering, level_cap, items)
	text_rows = gate_text_rows(native[TEXT_TABLE], vsro[TEXT_TABLE], data_rows, building_rows)
	return {
		TELEPORT_DATA: append_rows(native[TELEPORT_DATA], data_rows),
		TELEPORT_BUILDING: append_rows(native[TELEPORT_BUILDING], building_rows),
		TELEPORT_LINK: append_rows(native[TELEPORT_LINK], links),
		TEXT_TABLE: append_rows(native[TEXT_TABLE], text_rows)
	}, {
		"gates": list(codes), "links": len(links), "buildings": len(building_rows), "texts": len(text_rows),
		# The server hides these structures while SRO_ALEXANDRIA is off (alexandria.go).
		"buildingCodes": sorted(row[OBJECT_CODE_COLUMN] for row in building_rows),
		# Link conditions the native catalogue cannot evaluate yet, reported
		# so the loss is visible in the build output and manifest (#1749).
		**({"droppedConditions": dropped_conditions} if dropped_conditions else {}),
		# Keyed links whose item the variant does not carry (translate_link).
		**({"omittedLinks": omitted_links} if omitted_links else {}),
		**({"worldsFlattened": [code for code in codes if code in flatten]} if set(codes) & set(flatten) else {})
	}


#============================================================================
# The level cap
#============================================================================


# ================
# _max_level_opinion
#
# One spelling's opinion of the max level: None when it does not speak,
# the native cap for the off words, the number itself inside the curve's
# range, and a refusal outside it (progression.maxLevelOpinion).
# ================
def _max_level_opinion(flag, value):
	value = value.strip()
	if not value:
		return None
	if value.lower() in ("0", "off", "false"):
		return NATIVE_LEVEL_CAP
	digits = value[1:] if value[:1] in ("+", "-") else value
	level = int(value) if digits.isascii() and digits.isdigit() else None
	if level is None or not NATIVE_LEVEL_CAP <= level <= MAX_LEVEL_MAX:
		raise ValueError(f"{flag} must be off or a whole level from {NATIVE_LEVEL_CAP} to {MAX_LEVEL_MAX}, not {value!r}")
	return level


# ================
# max_level
# ================
def max_level(environ=None):
	"""
	The shard's max level, from SRO_MAX_LEVEL with SRO_LEVEL_CAP as its
	kept alias: the numeric setting wins when both speak, junk in either
	spelling is refused, and neither speaking is the native 90 - exactly
	the server's resolution (progression.MaxLevelFromEnv), so the build
	and the server can never disagree about the max.
	"""
	numeric = _max_level_opinion(MAX_LEVEL_FLAG, build_env.setting(MAX_LEVEL_FLAG, environ))
	alias = _max_level_opinion(LEVEL_CAP_FLAG, build_env.setting(LEVEL_CAP_FLAG, environ))
	if numeric is not None:
		return numeric
	return alias if alias is not None else NATIVE_LEVEL_CAP


# ================
# gate_level_cap
#
# The level cap the gate conditions are clamped to: the resolved max
# level, under the name the clamp callers already use.
# ================
def gate_level_cap(environ=None):
	return max_level(environ)


#============================================================================
# The gates step
#============================================================================


# ================
# read_gate_tables
#
# The gate tables and the object-name text table of the native tree and
# of the source client, each keyed as merge_gate_tables reads them.
# ================
def read_gate_tables(vsro_root, native_tree):
	tables = {name: native_tree.read(variant_tables.text_path(name)) for name in GATE_TABLES}
	tables[TEXT_TABLE] = native_tree.read(variant_tables.text_path(NATIVE_TEXT_FILE))
	with later_tables.Archive.open(vsro_root) as source:
		vsro = {name: source.file(name) for name in GATE_TABLES}
		vsro[TEXT_TABLE] = source.file(SOURCE_TEXT_FILE)
	return tables, vsro


# ================
# add_gates
# ================
def add_gates(vsro_root, native, out):
	"""Write the gate rows into the variant's textdata; returns their summary and tables."""
	with game_tree.variant_tree(native, out) as variant:
		return stage_gates(vsro_root, variant)


# ================
# stage_gates
#
# add_gates over the variant's tree.
# ================
def stage_gates(vsro_root, variant):
	level_cap = gate_level_cap()
	tables, vsro = read_gate_tables(vsro_root, variant.native)
	from cap110.cap110_monsters import tomb_enabled
	codes = GATE_CODES + TOMB_GATE_CODES if tomb_enabled() else GATE_CODES
	buildings = ()
	if temple.temple_enabled():
		codes += TEMPLE_GATE_CODES
		buildings = temple.TELEPORTER_CODES
	# The ids the buildings must not take: every object row of the trees,
	# and every released id, whose items later steps add (the pin).
	# Every consumer tests building ids, all under BUILDING_ID_LIMIT
	# (building_identities, free_building_ids).
	taken = published_ids.occupied_objects(variant.native) | published_ids.taken_objects(
		variant, below=BUILDING_ID_LIMIT)
	merged, summary = merge_gate_tables(
		tables, vsro, codes=codes, level_cap=level_cap, flatten=TEMPLE_GATE_CODES, taken=taken,
		buildings=buildings
	)
	for dropped in summary.get("droppedConditions", []):
		log(f"gates: link {dropped['from']} -> {dropped['to']}: condition kind {dropped['kind']} "
			f"({', '.join(dropped['operands'])}) dropped; the v1.150 server has no evaluator for it")
	log_omitted_links("gates", summary)
	for name, content in merged.items():
		variant.write(variant_tables.text_path(NATIVE_TEXT_FILE if name == TEXT_TABLE else name), content)
	return summary, merged
