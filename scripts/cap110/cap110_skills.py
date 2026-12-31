"""
===========================================================================

cap110_skills.py - optional player skills above the native mastery cap

Port-only, not native. Preserves every native skill row and remaps imported
identities by codename, never by the later client's numeric id: the later
client renumbers group, chain-next and prerequisite references. New ranks
attach to the native mastery ladder through that mapping; a genuinely new
group gets a collision-free id. No mastery, effect or execution owner is
invented here.

===========================================================================
"""
from collections import Counter

from core import published_ids

SKILL_COLUMNS = 118
SERVICE = 0
IDENTITY = 1
GROUP = 2
CODENAME = 3
LEVEL = 7
CHAIN_NEXT = 9
FIRST_PARAMETER = 69
REVIVAL_TARGET = FIRST_PARAMETER + 1
CAPTURE_ITEM = FIRST_PARAMETER + 2
CAPTURE_TAG = str(int.from_bytes(b"mcap", "big"))
REVIVAL_TAG = str(int.from_bytes(b"rmut", "big"))
MASTERY = 34
MASTERY_LEVEL = 36
PREREQ_IDS = (40, 41, 42)
PREREQ_LEVELS = (43, 44, 45)
SP = 46
RACE = 47
NATIVE_MASTERY_CAP = 90
IMPORT_MASTERY_CAP = 110
OUTPUT_SHARD = "skilldata_110000.txt"
MAX_ID = 0xFFFFFFFF


# ================
# player_skill
#
# The server's own catalogue line: a Chinese or European player rank. Chain
# sub-rows carry the same prefix and are selected with their roots.
# ================
def player_skill(codename):
	return codename.startswith("SKILL_CH_") or codename.startswith("SKILL_EU_")


# ================
# index_skills
#
# Every row is validated, not only the player lines: a chain-next target or a
# prerequisite may name any skill, and a short row would underrun the native
# 117-token parse.
# ================
def index_skills(rows):
	by_code, by_id = {}, {}
	for row in rows:
		if len(row) != SKILL_COLUMNS:
			raise ValueError(f"skill row must have {SKILL_COLUMNS} columns")
		code, identity = row[CODENAME], int(row[IDENTITY])
		if not code or not 0 < identity <= MAX_ID:
			raise ValueError("invalid skill identity")
		if code in by_code or identity in by_id:
			raise ValueError(f"duplicate skill identity: {code}")
		by_code[code], by_id[identity] = row, code
	return by_code, by_id


# ================
# build_group_map
#
# Later group ids are renumbered but the mapping is a bijection over shared
# player codenames. A collision would silently merge two native ladders, so an
# ambiguous mapping is refused rather than guessed.
# ================
def build_group_map(native_rows, later_rows):
	native = {row[CODENAME]: row for row in native_rows if row[SERVICE] == "1" and player_skill(row[CODENAME])}
	later = {row[CODENAME]: row for row in later_rows if row[SERVICE] == "1" and player_skill(row[CODENAME])}
	forward, reverse = {}, {}
	for code in native.keys() & later.keys():
		later_group, native_group = later[code][GROUP].strip(), native[code][GROUP].strip()
		if forward.setdefault(later_group, native_group) != native_group or reverse.setdefault(native_group, later_group) != later_group:
			raise ValueError(f"ambiguous skill group mapping at {code}")
	return forward


# ================
# apply_references
#
# One imported row with its resolved identity: id, group, chain-next and the
# three prerequisite group ids. Everything else is the later author's.
# ================
def apply_references(row, identity, group, chain_next, prereq_ids):
	converted = list(row)
	converted[IDENTITY] = str(identity)
	converted[GROUP] = str(group)
	converted[CHAIN_NEXT] = str(chain_next)
	for column, value in zip(PREREQ_IDS, prereq_ids):
		converted[column] = str(value)
	return converted


# ================
# resolve_reference
#
# Later numeric ids can already belong to unrelated native rows.
# ================
def resolve_reference(kind, code, identity, later_by_id, published):
	target = later_by_id.get(identity)
	if target is None:
		raise ValueError(f"unresolved {kind} target id at {code}")
	if target[CODENAME] not in published:
		raise ValueError(f"{kind} target is outside the import: {code} -> {target[CODENAME]}")
	return published[target[CODENAME]]


# ================
# capture_items
#
# Shared Mask ranks name the same Essence by different item IDs. Match
# their skill codenames, never an item number from a different client.
# ================
def capture_items(native, later):
	items = {}
	for row in later:
		if row[SERVICE] != "1" or row[FIRST_PARAMETER] != CAPTURE_TAG:
			continue
		base = native.get(row[CODENAME])
		if not base or base[SERVICE] != "1" or base[FIRST_PARAMETER] != CAPTURE_TAG:
			continue
		source, target = int(row[CAPTURE_ITEM]), int(base[CAPTURE_ITEM])
		if not 0 < source <= MAX_ID or not 0 < target <= MAX_ID or items.setdefault(source, target) != target:
			raise ValueError(f"invalid or ambiguous capture item at {row[CODENAME]}")
	return items


# ================
# merge_skills
#
# native_rows and later_rows are raw skilldata shard rows. Every native row is
# kept; only later player ranks above the native cap are added, with fresh
# collision-free ids and group ids and their references remapped by codename.
# previous_ids/previous_groups, read from a prior marker, keep published
# identities stable across rebuilds; reserved_ids are the ids the tree's other
# skill shards hold, which no rank takes. pinned is the released skill pin
# (published_ids.published): a rank this merge adds keeps its released id,
# and every other released skill id stays reserved (#3815), as
# cap110_items.merge_equipment does for items. mastery_cap is the highest
# rank admitted: the shard's max level, so a cap below 110 publishes no rank
# a character could never learn.
# ================
def merge_skills(native_rows, later_rows, reserved_ids=(), previous_ids=None, previous_groups=None, pinned=None,
		mastery_cap=IMPORT_MASTERY_CAP):
	native_by_code, _ = index_skills(native_rows)
	index_skills(later_rows)
	group_map = build_group_map(native_rows, later_rows)
	previous_ids, previous_groups = previous_ids or {}, previous_groups or {}

	native_codes = native_by_code.keys()
	selected = [
		row for row in later_rows
		if row[SERVICE] == "1" and player_skill(row[CODENAME])
		and row[CODENAME] not in native_codes and NATIVE_MASTERY_CAP < int(row[MASTERY_LEVEL]) <= mastery_cap
	]
	selected.sort(key=lambda row: int(row[IDENTITY]))

	occupied = {int(row[IDENTITY]) for row in native_rows + later_rows} | set(reserved_ids)
	# A remembered id another shard's row now holds is given up, not refused
	# (published_ids.allocate_unheld); the pin below lays a released id back.
	previous_ids = {code: entry for code, entry in previous_ids.items() if int(entry["target"]) not in occupied}
	if pinned:
		adding = {row[CODENAME]: row for row in selected}
		targets = {code: int(entry["target"]) for code, entry in previous_ids.items()}
		held, targets = published_ids.overlay(pinned, adding, occupied, targets)
		occupied = published_ids.Taken(occupied, held)
		previous_ids = {code: previous_ids[code] if code in previous_ids and int(previous_ids[code]["target"]) == identity
			else {"source": int(adding[code][IDENTITY]), "target": identity} for code, identity in targets.items()}
	retained = {int(entry["target"]) for entry in previous_ids.values()}
	if len(retained) != len(previous_ids) or retained & occupied or any(not 0 < identity <= MAX_ID for identity in retained):
		raise ValueError("previous imported skill IDs collide or exceed the wire width")
	for code, entry in previous_ids.items():
		source = next((row for row in later_rows if row[CODENAME] == code), None)
		if source is None or int(entry["source"]) != int(source[IDENTITY]):
			raise ValueError(f"previous imported skill identity changed: {code}")
	occupied |= retained
	group_occupied = {int(row[GROUP]) for row in native_rows + later_rows}
	if {int(value) for value in previous_groups.values()} & group_occupied:
		raise ValueError("previous imported group IDs collide with the tables")

	# Two passes: every identity first, so a chain can point at a later rank.
	# Asked only when a code takes a fresh id (published_ids.allocate_identities).
	next_id = None
	assigned, id_map = {}, {}
	for row in selected:
		code = row[CODENAME]
		if code in previous_ids:
			assigned[code] = int(previous_ids[code]["target"])
		else:
			if next_id is None:
				next_id = published_ids.top(occupied) + 1
			assigned[code] = next_id
			next_id += 1
		id_map[code] = {"source": int(row[IDENTITY]), "target": assigned[code]}

	# A group no shared codename uses is a genuinely new tier; 26 of them collide
	# with native group ids, so all take fresh ids from above the native range.
	next_group = max(group_occupied, default=0) + 1
	new_groups = {}
	for row in selected:
		later_group = row[GROUP].strip()
		if later_group in group_map or later_group in new_groups:
			continue
		if later_group in previous_groups:
			new_groups[later_group] = int(previous_groups[later_group])
		else:
			new_groups[later_group] = next_group
			next_group += 1
		if new_groups[later_group] in group_occupied:
			raise ValueError(f"imported group ID collides: {later_group}")

	native_id_by_code = {row[CODENAME]: int(row[IDENTITY]) for row in native_rows}
	published = native_id_by_code | assigned
	later_by_id = {int(row[IDENTITY]): row for row in later_rows}
	capsules = capture_items(native_by_code, later_rows)
	added = []
	for row in selected:
		code = row[CODENAME]
		chain = int(row[CHAIN_NEXT])
		if chain:
			chain = resolve_reference("chain", code, chain, later_by_id, published)
		prereqs = []
		for column in PREREQ_IDS:
			value = row[column].strip()
			if value in ("0", ""):
				prereqs.append(0)
			elif value in group_map:
				prereqs.append(int(group_map[value]))
			elif value in new_groups:
				prereqs.append(new_groups[value])
			else:
				raise ValueError(f"unresolved prerequisite group at {code}: {value}")
		group = int(group_map[row[GROUP].strip()]) if row[GROUP].strip() in group_map else new_groups[row[GROUP].strip()]
		converted = apply_references(row, assigned[code], group, chain, prereqs)
		# The Cleric resurrection program starts with rmut and its companion id.
		if row[FIRST_PARAMETER] == REVIVAL_TAG:
			buff = resolve_reference("revival", code, int(row[REVIVAL_TARGET]), later_by_id, published)
			converted[REVIVAL_TARGET] = str(buff)
		if row[FIRST_PARAMETER] == CAPTURE_TAG:
			item = capsules.get(int(row[CAPTURE_ITEM]))
			if item is None:
				raise ValueError(f"unresolved capture item at {code}")
			converted[CAPTURE_ITEM] = str(item)
		added.append(converted)

	referenced = {int(row[CHAIN_NEXT]) for row in added if int(row[CHAIN_NEXT]) not in (0, int(row[IDENTITY]))}
	learnable = [row for row in added if int(row[IDENTITY]) not in referenced]
	masteries = Counter(int(row[MASTERY]) for row in learnable)
	return added, {
		"added": len(added),
		"learnableRanks": len(learnable),
		"chainSubRanks": len(added) - len(learnable),
		"preservedNativeRows": len(native_rows),
		"newGroupIds": {later_group: group_id for later_group, group_id in sorted(new_groups.items(), key=lambda item: item[1])},
		"groupsMappedToNative": sum(row[GROUP].strip() in group_map for row in selected),
		"masteries": dict(sorted(masteries.items())),
		"races": dict(sorted(Counter(row[RACE].strip() for row in learnable).items())),
		"idMap": id_map,
	}


# ================
# report_limits
#
# Stated once, carried into the marker: this tool ships rows, nothing else.
# ================
def report_limits():
	return [
		"Existing native skill rows, IDs and group ids are unchanged.",
		"Imported ranks keep the later client's statistics, race, SP cost, mastery requirement and effects.",
		"A rank with no execution owner does nothing when pressed; this tool adds no owner.",
		"Mastery, skill-group and skill-board display are not modified.",
	]
