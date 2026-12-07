"""
===========================================================================

alexandria_npcs.py - the VSRO city's NPCs, in the v1.150 table layout

PORT-ONLY, NOT NATIVE. Used by build_alexandria_variant.py, which is off
unless SRO_ALEXANDRIA is "1", "on" or "true".

The VSRO client's characterdata has 104 columns and v1.150's has 120. The
server and the client both read the v1.150 layout, so an NPC row is
converted before it is added. The 16 extra v1.150 columns, found by lining
up 11,871 rows the two clients share by codename (the ids differ between
clients, so a codename is the only safe key):

	61..66    six resistances (frozen, frostbite, burn, shock, poison, zombie)
	99..108   five (skill id, rate) pairs; the rate is a float ("0.0")

Everything else keeps its place; the VSRO columns 61..92 become 67..98 and
93..103 become 109..119. An NPC has none of those values, so they are 0.

What an NPC needs besides its row:

	npcpos.txt            where it stands (the ids are VSRO ids; an NPC the
	                      native table already has keeps the native id)
	npcchat.txt           its talk row, and the SN_ texts that row names
	skilleffect.txt       its size, in the characterInfo section
	refshopgroup.txt and  its shop, but only when the shop's store is a
	refmappingshopgroup   native one: the city's own stores sell level-100+
	                      gear the v1.150 item tables do not have

Nothing native is changed: rows are appended, and a codename the native
tables already have is left alone.

===========================================================================
"""
from collections import Counter
import json
import re

from vsro import import_vsro_alexandria as stage1
from content import later_tables
from core import game_tree
from core.sro_paths import LATER_ELEMENT_RESISTS

# Characterdata columns. This module owns the layout: the columns
# below are the same in the later clients' 104 and v1.150's 120 (they
# sit before RESISTANCE_AT), and convert_character is the one map
# between the two. later_tables reads the codename column for its own
# shape checks, so it names it first.
SERVICE_COLUMN = 0
ID_COLUMN = 1
CODENAME_COLUMN = later_tables.CHARACTER_CODE_COLUMN
NAME_STRING_COLUMN = 3
# A leveled kind's rows chain: each names its first and its next form
# (COS_P_WOLF_050: COS_P_WOLF_001 and COS_P_WOLF_051).
FIRST_FORM_COLUMN = 4
NAME_KEY_COLUMN = 5
NEXT_FORM_COLUMN = 6
CHAR_BIT_COLUMN = 8
TID_COLUMNS = (9, 10, 11)
TID4_COLUMN = 12
# The body: walk and run speeds, scale (percent) and collision radius.
WALK_SPEED_COLUMN = 46
RUN_SPEED_COLUMN = 47
SCALE_COLUMN = 48
BODY_RADIUS_COLUMN = 50
BODY_COLUMNS = (WALK_SPEED_COLUMN, RUN_SPEED_COLUMN, SCALE_COLUMN, BODY_RADIUS_COLUMN)
MODEL_COLUMN = 52
ICON_COLUMN = 54
# A Fellow's saddle model (the v1.696 CICPet2 attach BSR, #4796): the
# later clients name it here; v1.150's own rows hold filler there, and
# the column sits before RESISTANCE_AT, so it keeps its place in both
# layouts.
SADDLE_MODEL_COLUMN = 55
# The later layout's CanRide byte: convert_character's resistance
# insertion moves it to the v1.150 column 72 the server reads. The
# later clients ride the Fellow band without it; staged on the v1.150
# growth lane, the byte is the native command gate (the client's ride
# command reads the converted column, RefObjChar +0x1D4).
CAN_RIDE_COLUMN = 66
LEVEL_COLUMN = 57
MAX_HP_COLUMN = 59
UNUSED_NAME = "xxx"

VSRO_CHARACTER_COLUMNS = 104
NATIVE_CHARACTER_COLUMNS = 120
# VSRO columns before the six resistances, and before the five skill pairs.
RESISTANCE_AT = 61
RESISTANCE_COUNT = 6
# The six element resists (ResistFrozen .. ResistZombie, the server's
# ElementResist) follow the character's level in every native table:
# 12,734 of v1.150's 12,761 rows, and 1,451 of the 1,644 rows only the
# v1.188 server database holds (#4802). Up to LINEAR_RESIST_END it is
# twice the level, from level 2; above it the native steps, each value
# held from its level up. The later clients ship no resist column, so a
# converted row takes the curve, unless the v1.188 server gives it its
# own values (carried_resists, #4803). Structures hold none.
# The snapshot sits beside this module, so the variant's code stamp
# (codeStamp.mjs DATA_LITERAL) counts its bytes and a refresh rebuilds.
CARRIED_RESISTS = LATER_ELEMENT_RESISTS
CARRIED_RESISTS_FORMAT = "sro-element-resists-v1"
LINEAR_RESIST_FROM = 2
LINEAR_RESIST_END = 40
RESIST_STEPS = ((40, 78), (42, 79), (44, 80), (47, 81), (50, 82), (53, 83), (57, 84), (61, 85), (66, 86),
	(72, 87), (78, 88), (86, 89), (95, 90), (106, 91), (120, 92), (137, 93))
STRUCTURE_TYPE = "5"
SKILL_PAIRS_AT = 93
SKILL_PAIR_COUNT = 5
# The ten DefaultSkillIDs: in the later layout from column 83, and in
# v1.150's after the six resistances convert_character inserts before
# them (83 + 6 = 89).
DEFAULT_SKILL_COUNT = 10
LATER_DEFAULT_SKILL_AT = 83
LATER_DEFAULT_SKILL_END = LATER_DEFAULT_SKILL_AT + DEFAULT_SKILL_COUNT
NATIVE_DEFAULT_SKILL_AT = LATER_DEFAULT_SKILL_AT + RESISTANCE_COUNT
NATIVE_DEFAULT_SKILL_END = NATIVE_DEFAULT_SKILL_AT + DEFAULT_SKILL_COUNT
# The native table that new rows join (its ids end below the city's).
CHARACTER_TARGET = "characterdata_25000.txt"

# CICNPC's class gate (GIDObject_SelectRuntimeClassAndSpawn), as the server's npcworlddata.go tests it.
NPC_TID_MASK = 0x7FE
NPC_TID_WORD = 0x0146

# Object text (textdata_object, textdata_equip&skill, textzonename ...)
# in the VSRO layout translation_rows returns: the key, then the language
# cells from the Korean one, English the ninth cell. The later clients'
# raw rows carry one more leading column, so their English is one on.
TEXT_KEY_COLUMN = 1
TEXT_FIRST_LANGUAGE_COLUMN = 2
TEXT_ENGLISH_COLUMN = 8
# translation_rows joins a wrapped line onto a row of fewer cells than
# this whose key is a name symbol.
WRAPPED_ROW_CELLS = 10
NAME_SYMBOL_PREFIX = "SN_"

SKILL_EFFECT_COLUMNS = 13
SKILL_EFFECT_KEPT = 12
SECTION_MARK = "#"

CHAT_COLUMNS = 4
STORE_GROUP_COLUMNS = 5
STORE_MAP_COLUMNS = 4

REGION_MASK = 0xFFFF
# Owner-supplied ISRO-R shard SHA256 89c6835f8e51b1a75950242c89cf3ad639ea7d50a22191a90632cca333664a45.
# Nest 37159 joins tactics 1288 to NPC_SD_T_AREA_ARMOR, independently of VSRO ids.
ARMOR_POSITION = ["23602", "639.19", "1364.63", "87.459999"]
ARMOR_MODEL = "npc\\sd\\sd_guild_agent3.bsr"
SHARON_POSITION = ["23087", "1731.92", "863.31", "875.04999"]
SHARON_MODEL = "npc\\sd\\sd_m_area_warehouse.bsr"
RESTORED_ARMOR_NPCS = {
	"NPC_SD_T_AREA_ARMOR": (ARMOR_POSITION, ARMOR_MODEL),
	"NPC_SD_M_AREA_ARMOR": (SHARON_POSITION, SHARON_MODEL),
}


# ================
# is_placeholder_text
#
# A text cell that carries no text: empty, "0", "xxx", "-" or "null",
# any case, around whitespace. The asset build's rule
# (scripts/build/shared/englishCompletions.mjs isPlaceholderText, which
# refuses an active row whose English is one of these), so an importer
# that asks "is the English missing?" answers as the build will.
# ================
PLACEHOLDER_TEXT = ("", "0", "xxx", "-", "null")


def is_placeholder_text(value):
	return not isinstance(value, str) or value.strip().lower() in PLACEHOLDER_TEXT


# ================
# translation_rows
#
# A text table's records. table_rows ends a record only at CRLF, so a
# cell keeps its own LF or U+2028 (VSRO's German Tausert cell) and a
# rewrite gives back the bytes it read (#4608). A row the archive wraps
# over two CRLF records (later_fixtures.wrap_last) is still joined back:
# a short name row whose next record does not open with a service digit.
# The pinned VSRO client's text tables hold none (census on #4785); the
# join keeps a client that does from losing the row's language cells.
# ================
def translation_rows(raw):
	rows = []
	for row in stage1.table_rows(raw):
		last = rows[-1] if rows else None
		if last and TEXT_KEY_COLUMN < len(last) < WRAPPED_ROW_CELLS and last[TEXT_KEY_COLUMN].startswith(NAME_SYMBOL_PREFIX) and not row[0].isdigit():
			rows[-1][-1] += " " + row[0].strip()
			rows[-1].extend(row[1:])
		else:
			rows.append(row)
	return rows


# ================
# owned_name_symbols
#
# The name symbols a staged import owns for its off reap: the rows
# this build added plus the ones a previous build's marker owned,
# narrowed to the symbols the staged kinds still name - never a row
# the table already held. A later kind may reuse a symbol the native
# table or an earlier layer owns (MOB_RM_TAHOMET_ROC names itself
# SN_MOB_RM_TAHOMET), and the reap drops every owned symbol, so
# claiming that row would strip a name this build never added
# (#3762, #3767).
# ================
def owned_name_symbols(added_rows, prior_symbols, named_symbols):
	added = {row[1] for row in added_rows if len(row) > 1}
	return sorted((added | set(prior_symbols)) & set(named_symbols))


# ================
# restore_missing_positions
#
# Port-only, not native: ISRO-R nests 37159 (Viviana) and 37158 (Sharon)
# restore the merchants in imported regions. Explicit client positions win.
# ================
def restore_missing_positions(placed, characters, region_ids):
	by_code = {row[CODENAME_COLUMN]: row for row in characters.values()}
	known = {row[0] for row in placed}
	restored = []
	for code, (position, _) in RESTORED_ARMOR_NPCS.items():
		target = by_code.get(code)
		if target is None or int(position[0]) not in region_ids or target[ID_COLUMN] in known:
			continue
		restored.append([target[ID_COLUMN]] + position)
	return restored


#============================================================================
# Characters
#============================================================================


# ================
# tid_word
# ================
def tid_word(row):
	"""The packed TypeID word of a characterdata row, as the server packs it."""
	word = (int(row[TID_COLUMNS[0]]) & 7) << 2 | (int(row[TID_COLUMNS[1]]) & 3) << 5 | (int(row[TID_COLUMNS[2]]) & 15) << 7
	if int(row[CHAR_BIT_COLUMN]) != 0:
		word |= 2
	return word


# ================
# is_npc
# ================
def is_npc(row):
	"""True for an enabled characterdata row in the NPC class."""
	if len(row) <= TID_COLUMNS[-1] or row[SERVICE_COLUMN] != "1":
		return False
	try:
		return tid_word(row) & NPC_TID_MASK == NPC_TID_WORD
	except ValueError:
		return False


# ================
# level_resist / curve_element_resist
#
# The native element resist of a level, and of one later row by the
# curve: the level's, or none for a structure (fortress gates and
# towers, typeid-3 5).
# ================
def level_resist(level):
	if level < LINEAR_RESIST_FROM:
		return 0
	if level < LINEAR_RESIST_END:
		return 2 * level
	return [value for start, value in RESIST_STEPS if start <= level][-1]


def curve_element_resist(row):
	if row[TID_COLUMNS[2]] == STRUCTURE_TYPE or not row[LEVEL_COLUMN].isdigit():
		return 0
	return level_resist(int(row[LEVEL_COLUMN]))


# ================
# carried_resists
#
# The v1.188 server's own six resists for the 193 later-only rows the
# curve misses (#4803): temple and event bosses, Roc, the Tomb general,
# trade transports. Nothing in the client row marks them, and their
# values fall in 19 shapes, some below the curve, so no rule stands in
# for them. import_element_resist_evidence.py writes the snapshot; it is
# read once.
# ================
_carried = {}


def carried_resists():
	if "rows" not in _carried:
		snapshot = json.loads(CARRIED_RESISTS.read_text(encoding="utf-8"))
		if snapshot.get("format") != CARRIED_RESISTS_FORMAT:
			raise ValueError(f"{CARRIED_RESISTS.name} is not {CARRIED_RESISTS_FORMAT}")
		_carried["rows"] = snapshot["rows"]
	return _carried["rows"]


# ================
# element_resist
#
# The six resists one later row converts with: the v1.188 server's when
# the snapshot carries its codename, otherwise the curve's in all six.
# ================
def element_resist(row):
	carried = carried_resists().get(row[CODENAME_COLUMN])
	if carried is not None:
		return list(carried)
	return [curve_element_resist(row)] * RESISTANCE_COUNT


# ================
# convert_character
# ================
def convert_character(row):
	"""One VSRO characterdata row in the 120-column v1.150 layout."""
	if len(row) != VSRO_CHARACTER_COLUMNS:
		raise ValueError(f"characterdata row {row[ID_COLUMN]} has {len(row)} columns")
	converted = (
		row[:RESISTANCE_AT] + [str(value) for value in element_resist(row)] + row[RESISTANCE_AT:SKILL_PAIRS_AT]
		+ ["0", "0.0"] * SKILL_PAIR_COUNT + row[SKILL_PAIRS_AT:]
	)
	# The VSRO name column holds a Korean placeholder; v1.150 writes "xxx".
	converted[NAME_STRING_COLUMN] = UNUSED_NAME
	return converted


# ================
# character_rows
# ================
def character_rows(raws):
	"""Every characterdata row in the raw tables, in file order."""
	return [row for raw in raws for row in stage1.table_rows(raw) if len(row) > CODENAME_COLUMN]


# ================
# position_rows
# ================
def position_rows(raw, region_ids):
	"""The npcpos rows (id, region, x, y, z) whose region is in region_ids."""
	rows = []
	for row in stage1.table_rows(raw):
		if len(row) >= 5 and row[1].lstrip("-").isdigit() and int(row[1]) & REGION_MASK in region_ids:
			rows.append(row[:5])
	return rows


#============================================================================
# Merge
#============================================================================


# ================
# table_text
# ================
def table_text(rows):
	return "\r\n".join("\t".join(row) for row in rows) + "\r\n"


# ================
# append_rows
# ================
def append_rows(raw, rows):
	"""The UTF-16 table with rows appended; the original bytes stay first."""
	if not rows:
		return raw
	text = stage1.end_last_record(stage1.decode_table(raw))
	return b"\xff\xfe" + (text.lstrip("\ufeff") + table_text(rows)).encode("utf-16-le")


# A text record starts on a "<digits>\t" line and a "//" line ends it
# without joining any record; every other line, blank ones included,
# continues the record above it (a multi-line message). Lines end at LF
# only. The asset build splits the text tables by this rule
# (textResources.mjs splitTextDataRecords), so a record dropped here is
# exactly a record the build would have read (#4177, #4362).
RECORD_START = re.compile(r"\d+\t")
RECORD_LINE = re.compile(r"[^\n]*\n|[^\n]+")


# ================
# without_rows
#
# The UTF-16 table without the records of the given keys (column 1).
# Every other byte stays as it was: the rows are not re-encoded. Split
# into lines and joined back with CRLF, a table's multi-line messages
# lose their bare LFs and blank lines, and the asset build's English
# coverage then finds them stale.
# ================
def without_rows(raw, keys):
	if not keys:
		return raw
	kept, dropping = [], False
	for line in RECORD_LINE.findall(stage1.decode_table(raw).lstrip("\ufeff")):
		if RECORD_START.match(line):
			columns = line.split("\t")
			dropping = len(columns) > 1 and columns[1].strip() in keys
		elif line.strip().startswith("//"):
			dropping = False
		if not dropping:
			kept.append(line)
	return b"\xff\xfe" + "".join(kept).encode("utf-16-le")


# ================
# common_value
# ================
def common_value(rows, column):
	"""The most common value of a column; the table kind the rows share."""
	return Counter(row[column] for row in rows if len(row) > column).most_common(1)[0][0]


# ================
# with_kind
# ================
def with_kind(row, kind):
	"""The row with its second column (the table kind: 11 native, 15 VSRO) set."""
	return [row[0], kind] + row[2:]


# ================
# shop_rows
# ================
def shop_rows(native, vsro, codes):
	"""
	The refshopgroup and refmappingshopgroup rows that give the NPCs in codes
	a shop. A group is added when the native tables lack it and the store it
	maps to is one the native refshop has.
	"""
	native_groups = stage1.table_rows(native["refshopgroup.txt"])
	native_maps = stage1.table_rows(native["refmappingshopgroup.txt"])
	stores = {row[3] for row in stage1.table_rows(native["refshop.txt"]) if len(row) > 3}
	known = {row[3] for row in native_groups if len(row) >= STORE_GROUP_COLUMNS}
	group_kind, map_kind = common_value(native_groups, 1), common_value(native_maps, 1)
	vsro_maps = [row for row in stage1.table_rows(vsro["refmappingshopgroup.txt"]) if len(row) >= STORE_MAP_COLUMNS]

	groups, maps, skipped = [], [], []
	for row in stage1.table_rows(vsro["refshopgroup.txt"]):
		if len(row) < STORE_GROUP_COLUMNS or row[0] != "1" or row[4] not in codes or row[3] in known:
			continue
		mapped = [m for m in vsro_maps if m[2] == row[3]]
		if not mapped or any(m[3] not in stores for m in mapped):
			skipped.append(row[3])
			continue
		groups.append(with_kind(row, group_kind))
		maps += [with_kind(m, map_kind) for m in mapped]
	taken = {row[2] for row in native_groups if len(row) > 2}
	if taken & {row[2] for row in groups}:
		raise SystemExit("a VSRO shop group id is already a native shop group id")
	return groups, maps, skipped


# ================
# text_keys
# ================
def text_keys(characters, chat_rows):
	"""The SN_ keys the NPC rows and their talk rows name."""
	keys = {row[NAME_KEY_COLUMN] for row in characters}
	for row in chat_rows:
		keys |= {key for key in row[2:CHAT_COLUMNS] if key.startswith("SN_")}
	return keys


# ================
# skill_effect_section
# ================
def skill_effect_section(raw, rows):
	"""
	The skilleffect.txt text with rows added at the end of its first section
	(characterInfo), the one that holds every character's size. Rows are cut
	to the native width.
	"""
	lines = stage1.decode_table(raw).split("\r\n")
	section_end = next((at for at, line in enumerate(lines) if at > 0 and line.startswith(SECTION_MARK)), len(lines))
	added = ["\t".join(row[:SKILL_EFFECT_KEPT] + [""] * (SKILL_EFFECT_COLUMNS - SKILL_EFFECT_KEPT)) for row in rows]
	merged = lines[:section_end] + added + lines[section_end:]
	return b"\xff\xfe" + "\r\n".join(merged).lstrip("\ufeff").encode("utf-16-le")


# ================
# merge_npc_tables
# ================
def merge_npc_tables(native, vsro, regions, native_text):
	"""
	The native tables with the NPCs placed in regions added. native and vsro
	map table names to raw bytes ("characters" is a list of every
	characterdata file). native_text and the vsro "textdata_object.txt" give
	the SN_ texts. Returns {name: bytes} for the changed files and a summary.
	"""
	region_ids = {(y << 8) | x for x, y in regions}
	native_rows = character_rows(native["characters"])
	native_by_code = {row[CODENAME_COLUMN]: row for row in native_rows}
	taken_ids = {row[ID_COLUMN] for row in native_rows}
	vsro_by_id = {row[ID_COLUMN]: row for row in character_rows(vsro["characters"])}

	placed = position_rows(vsro["npcpos.txt"], region_ids)
	restored_positions = restore_missing_positions(placed, vsro_by_id, region_ids)
	placed += restored_positions
	npcs = [vsro_by_id[row[0]] for row in placed if row[0] in vsro_by_id and is_npc(vsro_by_id[row[0]])]
	placed = [row for row in placed if row[0] in vsro_by_id and is_npc(vsro_by_id[row[0]])]

	characters, seen = [], set()
	for row in npcs:
		code = row[CODENAME_COLUMN]
		if code in native_by_code or code in seen:
			continue
		if row[ID_COLUMN] in taken_ids:
			raise SystemExit(f"VSRO NPC id {row[ID_COLUMN]} ({code}) is already a native id")
		seen.add(code)
		converted = convert_character(row)
		if code in RESTORED_ARMOR_NPCS:
			# ISRO-R references 26765/26736 supply the models for the restored merchants.
			converted[MODEL_COLUMN] = RESTORED_ARMOR_NPCS[code][1]
		characters.append(converted)
	codes = {row[CODENAME_COLUMN] for row in npcs}

	positions, known_positions = [], {tuple(row[:5]) for row in stage1.table_rows(native["npcpos.txt"]) if len(row) >= 5}
	for row in placed:
		native_row = native_by_code.get(vsro_by_id[row[0]][CODENAME_COLUMN])
		moved = [native_row[ID_COLUMN] if native_row else row[0]] + row[1:]
		if tuple(moved) not in known_positions:
			positions.append(moved)

	native_chat = {row[1] for row in stage1.table_rows(native["npcchat.txt"]) if len(row) > 1}
	chat = [
		row[:CHAT_COLUMNS] for row in stage1.table_rows(vsro["npcchat.txt"])
		if len(row) >= CHAT_COLUMNS and row[0] == "1" and row[1] in codes and row[1] not in native_chat
	]
	groups, maps, skipped = shop_rows(native, vsro, codes)

	native_keys = {row[1] for row in stage1.table_rows(native_text) if len(row) > 1}
	wanted = text_keys(characters, chat)
	texts = [
		[row[0], row[1], row[2], "", "", row[5], row[4], row[7], row[8], row[9], ""]
		for row in translation_rows(vsro["textdata_object.txt"])
		if len(row) >= 10 and row[1] in wanted and row[1] not in native_keys
	]

	new_codes = {row[CODENAME_COLUMN] for row in characters}
	native_effects = {row[0] for row in stage1.table_rows(native["skilleffect.txt"]) if len(row) > 1}
	effects = [
		row for row in stage1.table_rows(vsro["skilleffect.txt"])
		if row[0] in new_codes and len(row) > SKILL_EFFECT_KEPT and row[0] not in native_effects
	]

	merged = {
		CHARACTER_TARGET: append_rows(native[CHARACTER_TARGET], characters),
		"npcpos.txt": append_rows(native["npcpos.txt"], positions),
		"npcchat.txt": append_rows(native["npcchat.txt"], chat),
		"refshopgroup.txt": append_rows(native["refshopgroup.txt"], groups),
		"refmappingshopgroup.txt": append_rows(native["refmappingshopgroup.txt"], maps),
		"skilleffect.txt": skill_effect_section(native["skilleffect.txt"], effects) if effects else native["skilleffect.txt"],
		"textdataname.txt": append_rows(native_text, texts)
	}
	return merged, {
		"npcs": sorted(new_codes), "positions": len(positions), "chat": len(chat),
		"shopGroups": [row[3] for row in groups], "shopsSkipped": sorted(set(skipped)),
		"effects": len(effects), "texts": len(texts), "restoredPositions": restored_positions
	}


#============================================================================
# The NPC step
#============================================================================



# ================
# add_npcs
# ================
def add_npcs(vsro_root, native, out, regions):
	"""
	Write the city's NPCs: characterdata rows converted to the v1.150 layout,
	positions, talk rows, shops on native stores, sizes and texts. Returns a
	summary. The texts are added to the textdataname.txt the earlier steps left.
	"""
	with game_tree.variant_tree(native, out) as variant:
		return stage_npcs(vsro_root, variant, regions)


# ================
# stage_npcs
# ================
def stage_npcs(vsro_root, variant, regions):
	names = ("npcpos.txt", "npcchat.txt", "refshopgroup.txt", "refmappingshopgroup.txt", "refshop.txt", "skilleffect.txt")
	tables = {name: variant.native.read(f"{game_tree.TEXTDATA_FOLDER}/{name}") for name in names + (CHARACTER_TARGET,)}
	native_tree = later_tables.Archive.game(variant.native)
	tables["characters"] = [native_tree.file(shard) for shard in native_tree.files("characterdata.txt")]
	with later_tables.Archive.open(vsro_root) as source:
		vsro = {name: source.file(name) for name in tuple(n for n in names if n != "refshop.txt") + ("textdata_object.txt",)}
		# The characterdata index names the shards, as the client reads them.
		vsro["characters"] = [source.file(shard) for shard in source.files("characterdata.txt")]
	base_text = variant.read(f"{game_tree.TEXTDATA_FOLDER}/textdataname.txt")
	merged, summary = merge_npc_tables(tables, vsro, regions, base_text)
	for name, content in merged.items():
		variant.write(f"{game_tree.TEXTDATA_FOLDER}/{name}", content)
	return summary
