"""
===========================================================================

cap110_items.py - optional degree 10/11 equipment in the v1.150 layout

Port-only, not native. Preserves every native row and remaps imported item
identities by codename. Weapons, shields, armor and accessories share the
160-cell layout; set rows import with the rest, dormant: nothing on the
server or the client reads their Set cell yet, and their group catalogue
lands beside them for the later mechanics port. Does not invent prices,
statistics, shops, drops or set bonuses.

===========================================================================
"""
from collections import Counter
import re

from content import alexandria_npcs as text_tables
from vsro import import_vsro_alexandria as tables
from core import build_env
from core import published_ids
from content.alexandria_map_tables import native_text_row

ITEM_COLUMNS = 160
SERVICE = 0
IDENTITY = 1
CODENAME = 2
PLACEHOLDER_NAME = 3
NAME_KEY = 5
DESCRIPTION_KEY = 6
TYPE_FIRST = 9
TYPE_SECOND = 10
TYPE_THIRD = 11
TYPE_FOURTH = 12
RACE = 14
REQUIRED_LEVEL = 33
MODEL = 52
DROP_MODEL = 53
ICON = 54
CLASS = 61
SET = 62
PARAM_FIRST = 118
PARAM_END = 158
PARAM_DESCRIPTION = 119
# A summon scroll's first parameter names the COS it summons (the
# server's itemrefs.go reads the same column).
SUMMONED_CHARACTER = PARAM_DESCRIPTION
PARAM_STRIDE = 2
PARAM_LAST = 156
DEGREES = (10, 11)
# Port-only, not native (owner 2026-12-06): the highest equipment degree a
# build stages. Empty stages every degree of DEGREES; "10" leaves degree 11
# out, so no degree-11 piece exists to drop, sell or reward.
MAX_DEGREE_ENV = "SRO_MAX_ITEM_DEGREE"
# "12" adds the gear Awaken Stones make (later_gear_import.py, from the v1.696
# client); this module's own source has none.
UPGRADE_DEGREE = 12
# An equipment codename's degree: ITEM_<race>_<kind>_<two digits>_...
EQUIPMENT_DEGREE = re.compile(r"ITEM_(?:CH|EU)_[A-Z0-9]+_(\d{2})_")
CLASSES_PER_DEGREE = 3
RACES = ("0", "1")
ARMOR_TYPES = ("1", "2", "3", "9", "10", "11")
ACCESSORY_TYPES = ("5", "12")
EQUIPMENT_TYPES = ARMOR_TYPES + ACCESSORY_TYPES + ("4", "6")
# The Roc range's set armour (ITEM_ROC_*_SET, class 30, set groups 1-12):
# admitted only when the Roc range is built too (#3399 step 5c).
ROC_PREFIX = "ITEM_ROC_"
LINKED_CODE = 4
OUTPUT_SHARD = "itemdata_110000.txt"
SET_GROUP_TABLE = "refsetitemgroup.txt"
MAGIC_GROUP_TABLE = "refmagicoptgroup.txt"
MAGIC_OPTION_TABLE = "magicoption.txt"
SET_GROUP_ID = 1
SET_GROUP_CODE = 2
SET_GROUP_NAME = 4
# The interface symbols naming the two set options (389 reinforce, 390 resist all).
# The set tooltip's option labels, and the degree 11 first seal tier ("Seal of Nova").
SET_UI_SYMBOLS = ("PARAM_REINFORCE_ITEM_SET", "PARAM_RESIST_ALL_SET", "PARAM_RARE_FIRST2")
# Sealed set weapons and shields: the family's seal particle follows the set (A moon, B sun).
RARE_SET_A, RARE_SET_B = "_SET_A_RARE", "_SET_B_RARE"
RARE_FAMILY_MOON = "_B_RARE"
SET_LINK_FIRST = 6
SET_LINK_LAST = 17
MAGIC_GROUP_ID = 1
MAGIC_GROUP_CODE = 3
MAGIC_GROUP_OPTION = 4
MAGIC_OPTION_ID = 1
SET_MAGIC_PREFIX = "MAGIC_11_SET_"
UNUSED = "xxx"
MAX_ID = 0xFFFFFFFF
PACKAGE_CODE = 2
PACKAGE_ITEM = 3
SHOP_PACKAGE = 3
SHOP_TAB = 2
PRICE_CURRENCY = 3
PRICE_AMOUNT = 4
LEGACY_SHOP_TAB = 1
LEGACY_SHOP_ITEM = 2


# ================
# index_items
# ================
def index_items(rows):
	by_code, by_id = {}, {}
	for row in rows:
		if len(row) != ITEM_COLUMNS:
			raise ValueError(f"item row must have {ITEM_COLUMNS} columns")
		code, identity = row[CODENAME], int(row[IDENTITY])
		if not code.startswith("ITEM_") or not 0 < identity <= MAX_ID:
			raise ValueError("invalid item identity")
		if code in by_code or identity in by_id:
			raise ValueError(f"duplicate item identity: {code}")
		by_code[code], by_id[identity] = row, code
	return by_code


# ================
# equipment_degree
#
# Existing enterworld.EquipmentDegree owns the same three-classes rule.
# Selection uses typed cells; the codename prefix only excludes event items,
# and the Roc's set armour unless roc asks for it.
# ================
def equipment_degree(row, roc=False):
	if row[SERVICE] != "1" or row[TYPE_FIRST:TYPE_SECOND + 1] != ["3", "1"]:
		return 0
	if row[TYPE_THIRD] not in EQUIPMENT_TYPES:
		return 0
	prefixes = ("ITEM_CH_", "ITEM_EU_", ROC_PREFIX) if roc else ("ITEM_CH_", "ITEM_EU_")
	if row[RACE] not in RACES or not row[CODENAME].startswith(prefixes):
		return 0
	item_class = int(row[CLASS])
	return (item_class - 1) // CLASSES_PER_DEGREE + 1 if item_class > 0 else 0


# ================
# highest_degree
#
# SRO_MAX_ITEM_DEGREE, by default the last of DEGREES. Any other value
# refuses rather than staging nothing by surprise.
# ================
def highest_degree(env=None):
	value = build_env.setting(MAX_DEGREE_ENV, env)
	if not value:
		return max(DEGREES)
	allowed = (*DEGREES, UPGRADE_DEGREE)
	if not value.isdigit() or int(value) not in allowed:
		raise ValueError(f"{MAX_DEGREE_ENV} names one of {allowed}, not {value!r}")
	return int(value)


# ================
# staged_degrees
#
# The degrees of DEGREES this build stages, below SRO_MAX_ITEM_DEGREE.
# ================
def staged_degrees(env=None):
	highest = highest_degree(env)
	return tuple(degree for degree in DEGREES if degree <= highest)


# ================
# within_staged_degrees
#
# Whether an equipment codename's degree is one this build stages: degrees
# outside DEGREES (the native ones) always are, and any other code is no
# equipment of a degree at all. Another import that stages later equipment
# (the Battle Arena store's accessories) asks here, so SRO_MAX_ITEM_DEGREE
# leaves no degree-11 piece anywhere in the tree (#5833).
# ================
def within_staged_degrees(code, env=None):
	match = EQUIPMENT_DEGREE.match(code)
	if match is None or int(match.group(1)) not in DEGREES:
		return True
	return int(match.group(1)) in staged_degrees(env)


# ================
# convert_equipment
#
# Later degree-11 rare rows also name degree-12 items in parameter labels.
# Scope inference, port-only: v1.150 has no such conversion feature, and
# degree 12 is outside this expansion. Remove only verified out-of-scope
# item links, recording them rather than importing unsupported content.
# Set rows convert with the rest; their Set cell survives untouched as
# dormant data, bound to its group catalogue by set_catalogue below.
# ================
def convert_equipment(row, identity, later, roc=False):
	if equipment_degree(row, roc) not in DEGREES:
		raise ValueError(f"unsupported equipment family: {row[CODENAME]}")
	if not 0 < identity <= MAX_ID:
		raise ValueError("imported item ID exceeds the wire width")
	converted = list(row)
	trimmed = []
	family = re.fullmatch(r"(ITEM_(?:CH|EU)_[A-Z_]+)_11_([A-Z_]*?)A_RARE", row[CODENAME])
	expected = {f"{family[1]}_12_{family[2]}{grade}_RARE" for grade in ("A", "B", "C")} if family else set()
	if int(row[SET]) != 0:
		# Set rows link to the plain degree-12 family, not a set one: the
		# SET_<grade> segment drops out of the expected names, so
		# ITEM_CH_BLADE_11_SET_A_RARE names ITEM_CH_BLADE_12_{A,B,C}_RARE
		# and ITEM_CH_M_CLOTHES_11_AA_SET_B_RARE names the AA family. The
		# plain family regex would carry SET_ into the names (and misses
		# SET_B rows entirely, since it requires an A_RARE tail).
		set_family = re.fullmatch(r"(ITEM_(?:CH|EU)_[A-Z_]+)_11_([A-Z_]*?)SET_[AB]_RARE", row[CODENAME])
		if set_family:
			expected = {f"{set_family[1]}_12_{set_family[2]}{grade}_RARE" for grade in ("A", "B", "C")}
	for column in range(PARAM_FIRST, PARAM_LAST, PARAM_STRIDE):
		if int(row[column]) == -1 and row[column + 1] == UNUSED:
			continue
		target = later.get(row[column + 1])
		if int(row[column]) != 1 or row[column + 1] not in expected:
			raise ValueError(f"equipment has unresolved parameter references: {row[CODENAME]}")
		if target is not None and (equipment_degree(target) != max(DEGREES) + 1 or
			target[TYPE_FIRST:TYPE_FOURTH + 1] != row[TYPE_FIRST:TYPE_FOURTH + 1] or target[RACE] != row[RACE]):
			raise ValueError("out-of-scope item link changes equipment family")
		trimmed.append({"code": row[CODENAME], "column": column, "target": row[column + 1], "targetPresent": target is not None})
		converted[column:column + PARAM_STRIDE] = ["-1", UNUSED]
	converted[IDENTITY], converted[PLACEHOLDER_NAME] = str(identity), UNUSED
	return converted, trimmed


# ================
# without_links
#
# A later equipment row without the items its parameters link to: gear of
# the next degree and strengthening items, which its client's later tables
# use and no build of this port has.
# ================
def without_links(row):
	unlinked = list(row)
	for column in range(PARAM_FIRST, PARAM_LAST, PARAM_STRIDE):
		if unlinked[column + 1].startswith("ITEM_"):
			unlinked[column:column + PARAM_STRIDE] = ["-1", UNUSED]
	return unlinked


# ================
# plain_worn_models
#
# Degree-11 set armour authors MODEL as a comma pair: the plain resource
# and its full-set variant. The v1.150 client reads MODEL as one path
# and has no full-set display, so the import keeps the first (plain)
# path (owner decision 2026-10-28, #1745). Returns how many rows it
# changed.
# ================
def plain_worn_models(equipment):
	changed = 0
	for row in equipment:
		if "," in row[MODEL]:
			row[MODEL] = row[MODEL].split(",")[0].strip()
			changed += 1
	return changed


# ================
# merge_equipment
#
# roc admits the Roc's set armour too. Its pieces are armour and ITEM_ROC_
# sorts after every ITEM_CH_ and ITEM_EU_ code, so they number after every
# other piece and a fresh overlay numbers the rest the same either way.
#
# pinned is the released object pin (published_ids.published): a piece
# this merge adds keeps its released id, and every other released id stays
# reserved, so a flag that adds pieces never moves one a player holds
# (#3815). Only the pieces this merge adds count as its own: a later code it
# leaves out (another import's honor goods) keeps its id reserved here.
# ================
def merge_equipment(native_rows, later_rows, reserved_ids=(), previous_ids=None, roc=False, pinned=None, degrees=DEGREES):
	native, later = index_items(native_rows), index_items(later_rows)
	occupied = {int(row[IDENTITY]) for row in native_rows + later_rows} | set(reserved_ids)
	previous_ids = previous_ids or {}
	if pinned:
		adding = [code for code, row in later.items() if code not in native and equipment_degree(row, roc) in degrees]
		targets = {code: int(entry["target"]) for code, entry in previous_ids.items()}
		held, targets = published_ids.overlay(pinned, adding, occupied, targets)
		occupied = published_ids.Taken(occupied, held)
		previous_ids = {code: previous_ids[code] if code in previous_ids and int(previous_ids[code]["target"]) == identity
			else {"source": int(later[code][IDENTITY]), "target": identity} for code, identity in targets.items()}
	retained = {int(entry["target"]) for entry in previous_ids.values()}
	if len(retained) != len(previous_ids) or retained & occupied or any(not 0 < identity <= MAX_ID for identity in retained):
		raise ValueError("previous imported IDs collide or exceed the wire width")
	for code, entry in previous_ids.items():
		row = later.get(code)
		if row is None or int(entry["source"]) != int(row[IDENTITY]) or code in native:
			raise ValueError(f"previous imported identity changed: {code}")
	occupied |= retained
	# Asked only when a code takes a fresh id (published_ids.allocate_identities).
	next_id = None
	added, existing, trimmed = [], [], []
	# Weapons precede the new families, preserving v1 import IDs even in a
	# fresh overlay. A prior marker additionally preserves every published ID.
	for code, row in sorted(later.items(), key=lambda entry: (entry[1][TYPE_THIRD] != "6", entry[0])):
		if equipment_degree(row, roc) not in degrees:
			continue
		if code in native:
			existing.append(code)
			continue
		if code not in previous_ids and next_id is None:
			next_id = published_ids.top(occupied) + 1
		identity = int(previous_ids[code]["target"]) if code in previous_ids else next_id
		converted, removed = convert_equipment(row, identity, later, roc)
		added.append(converted)
		trimmed.extend(removed)
		if code not in previous_ids:
			next_id += 1
	known_codes = native.keys() | {row[CODENAME] for row in added}
	for row in added:
		if row[LINKED_CODE] not in ("", UNUSED) and row[LINKED_CODE] not in known_codes:
			raise ValueError(f"unresolved linked equipment: {row[CODENAME]} -> {row[LINKED_CODE]}")
	return added, {
		"added": len(added), "existingNative": existing,
		"sets": [{"code": row[CODENAME], "setId": int(row[SET])} for row in added if int(row[SET]) != 0],
		"families": dict(sorted(Counter(
			f"race={row[RACE]},degree={equipment_degree(row, roc)},type={row[TYPE_THIRD]},kind={row[TYPE_FOURTH]}"
			for row in added
		).items())),
		"categories": dict(sorted(Counter(equipment_category(row) for row in added).items())),
		"idMap": {row[CODENAME]: {"source": int(later[row[CODENAME]][IDENTITY]), "target": int(row[IDENTITY])} for row in added},
		# A published identity this build no longer adds (the Roc's armour
		# with the Roc off) stays reserved, so no later item takes it.
		"retiredIds": {code: entry for code, entry in sorted(previous_ids.items())
			if code not in {row[CODENAME] for row in added}},
		"preservedNativeRows": len(native_rows),
		"trimmedOutOfScopeItemLinks": trimmed,
	}


# ================
# equipment_category
# ================
def equipment_category(row):
	if row[TYPE_THIRD] in ARMOR_TYPES:
		return "armor"
	if row[TYPE_THIRD] in ACCESSORY_TYPES:
		return "accessories"
	return "shields" if row[TYPE_THIRD] == "4" else "weapons"


# ================
# set_catalogue
#
# The dormant set-group catalogue: every refsetitemgroup row, plus only the
# degree-11 set rows of refmagicoptgroup. The chain is validated whole, so
# a missing link fails the build instead of shipping dead groups: every
# imported set row names a group, every piece-count link in a group names
# an imported magic group, and every option in those rows is defined by
# the later magicoption table. Link cells pair a requirement figure with
# a magic group id (armour A: 21/2, 0/3, 0/4); a zero group cell is an
# empty slot, and weapon and shield groups carry no links at all. The
# figure's meaning belongs to the mechanics port. Nothing here applies a
# bonus; the rows wait for it.
# ================
def set_catalogue(set_group_rows, magic_group_rows, option_rows, equipment):
	groups = {}
	for row in set_group_rows:
		if len(row) <= SET_LINK_LAST:
			raise ValueError("short set group row")
		group = int(row[SET_GROUP_ID])
		if group in groups:
			raise ValueError(f"duplicate set group: {group}")
		groups[group] = row
	magic = {}
	for row in magic_group_rows:
		if len(row) <= MAGIC_GROUP_OPTION:
			raise ValueError("short magic option group row")
		if not row[MAGIC_GROUP_CODE].startswith(SET_MAGIC_PREFIX):
			continue
		group = int(row[MAGIC_GROUP_ID])
		if (group, int(row[MAGIC_GROUP_OPTION])) in magic:
			raise ValueError(f"duplicate set magic option: {row[MAGIC_GROUP_CODE]}")
		magic[group, int(row[MAGIC_GROUP_OPTION])] = row
	options = {int(row[MAGIC_OPTION_ID]) for row in option_rows if len(row) > MAGIC_OPTION_ID}
	for row in equipment:
		if int(row[SET]) != 0 and int(row[SET]) not in groups:
			raise ValueError(f"set item names an unknown set group: {row[CODENAME]} -> {row[SET]}")
	magic_groups = {group for group, _option in magic}
	for group, row in groups.items():
		for column in range(SET_LINK_FIRST + 2, SET_LINK_LAST + 1, 2):
			if int(row[column]) != 0 and int(row[column]) not in magic_groups:
				raise ValueError(f"set group names an unknown magic group: {row[SET_GROUP_CODE]} -> {row[column]}")
	for (group, option), row in magic.items():
		if option not in options:
			raise ValueError(f"set magic group names an unknown magic option: {row[MAGIC_GROUP_CODE]} -> {option}")
	return list(set_group_rows), [row for _key, row in sorted(magic.items())], {
		"groups": len(groups), "magicGroups": len(magic_groups),
		"optionIds": sorted({option for _group, option in magic}),
		"setItems": sum(1 for row in equipment if int(row[SET]) != 0),
	}


# ================
# glow_rows
#
# Port-only inference. resinfo\\itemoption.txt names the reinforcement glow group
# of each item, and the v1.150 file knows no imported piece of a set, so a
# +8 weapon of a degree 11 set drew no glow at all (the v1.150 tier table
# serves groups 1-4 to the items that are listed). The later client's file
# lists them; their rows join the v1.150 file unchanged, for the imported
# codenames only and only for a group the v1.150 tier table has. A code the
# v1.150 file already lists keeps its own group (the two clients number their
# groups differently, so native rows are never replaced). Returns the file
# text and the codenames added.
# ================
def glow_rows(native_text, later_text, codenames, native_groups):
	def parse(text):
		rows = {}
		for line in text.splitlines():
			cells = line.split()
			if len(cells) == 2 and not cells[0].startswith("//"):
				rows[cells[0]] = int(cells[1])
		return rows
	native, later = parse(native_text), parse(later_text)
	added = sorted(code for code in codenames if code in later and code not in native and later[code] in native_groups)
	if not added:
		return native_text, []
	return tables.end_last_record(native_text) + "".join(f"{code}\t{later[code]}\r\n" for code in added), added


# ================
# rare_rows
#
# Port-only inference. resinfo\\itemrare.txt names the seal particle of each
# sealed weapon and shield (star, moon, sun by its step1 to step3 effect). The
# v1.150 file knows no sealed set piece. Every sealed set piece takes the later
# client's row (its scale and bone are tuned per family). The later file gives
# set A the same sun effect as set B, but set A is the moon tier, so a set A
# row takes its family's _B_RARE effect (the moon effect) in place of the
# later one (the premise, that set A is the moon tier, is the owner's observation
# of the official client; the later data alone shows both sets as the sun); with no family row the later row stands, and with no later row the
# family row is used under the piece's own code. A code the v1.150 file lists
# keeps its row. Returns the file text and the codenames added.
# ================
def rare_rows(native_text, later_text, codenames):
	def parse(text):
		rows = {}
		for line in text.splitlines():
			cells = line.split()
			if len(cells) == 5 and not cells[0].startswith("//"):
				rows[cells[0]] = cells
		return rows
	native, later = parse(native_text), parse(later_text)
	added = []
	for code in sorted(codenames):
		if code in native:
			continue
		if code.endswith(RARE_SET_B):
			source = later.get(code)
		elif code.endswith(RARE_SET_A):
			moon = code[:-len(RARE_SET_A)] + RARE_FAMILY_MOON
			family = native.get(moon) or later.get(moon)
			source = later.get(code)
			if source and family:
				source = [source[0], family[1]] + source[2:]
			else:
				source = source or family
		else:
			continue
		if source:
			added.append([code] + source[1:])
	if not added:
		return native_text, []
	return tables.end_last_record(native_text) + "".join("\t".join(row) + "\r\n" for row in added), [row[0] for row in added]


# ================
# merge_texts
#
# Later equip/skill translations use the same language order as the city's
# object table. Native symbols win; every imported item must have a name.
# ================
def merge_texts(native_raw, later_rows, equipment, extra=()):
	known = {row[1] for row in tables.table_rows(native_raw) if len(row) > 1}
	needed = {row[column] for row in equipment for column in (NAME_KEY, DESCRIPTION_KEY) if row[column] != UNUSED}
	# Symbols the item rows do not name but the client draws (the set names). A symbol the later
	# client has no text for is left out, never an error.
	needed |= {symbol for symbol in extra if symbol and symbol != UNUSED}
	extra_only = set(extra) - {row[column] for row in equipment for column in (NAME_KEY, DESCRIPTION_KEY)}
	translations = {}
	for row in later_rows:
		if len(row) > 1 and row[1] in needed:
			if len(row) < 10:
				raise ValueError(f"short translation row: {row[1]}")
			converted = native_text_row(row)
			if row[1] in translations and translations[row[1]] != converted:
				raise ValueError(f"conflicting translation: {row[1]}")
			translations[row[1]] = converted
	missing = needed - known - translations.keys() - extra_only
	missing_names = missing & {row[NAME_KEY] for row in equipment}
	if missing_names:
		raise ValueError(f"missing equipment names: {sorted(missing_names)}")
	# Ordinary equipment description symbols are often absent in both clients.
	# Retain that authored absence; never synthesize tooltip prose.
	return text_tables.append_rows(native_raw, [translations[key] for key in sorted(translations.keys() - known)]), sorted(missing)


# ================
# merge_ui_texts
#
# The interface strings the set tooltip draws ("Set enforcement", "Increase all resistance"):
# the later client's rows for the given symbols join the v1.150 table unchanged in meaning,
# in its row layout. A symbol the table already has keeps its row; one the later client lacks
# is skipped. Returns the table and the symbols added.
# ================
def merge_ui_texts(native_raw, later_rows, symbols):
	known = {row[1] for row in tables.table_rows(native_raw) if len(row) > 1}
	found = {}
	for row in later_rows:
		if len(row) > 9 and row[1] in symbols and row[1] not in known:
			found[row[1]] = native_text_row(row)
	if not found:
		return native_raw, []
	return text_tables.append_rows(native_raw, [found[key] for key in sorted(found)]), sorted(found)


# ================
# direct_assets
# ================
def direct_assets(rows):
	assets = set()
	for row in rows:
		# Worn models need the shared type-driven dual/female resolver.
		for column in (DROP_MODEL, ICON):
			value = row[column]
			if value in ("", UNUSED):
				raise ValueError(f"equipment has no required resource at {column}: {row[CODENAME]}")
			prefix = "icon/" if column == ICON else "res/"
			assets.add(("Media" if column == ICON else "Data", prefix + value.replace("\\", "/")))
	return assets


# ================
# shop_dependencies
#
# Report authored package/tab/price dependencies without adding merchandise.
# Shop import waits for its complete item and condition closure.
# ================
def shop_dependencies(source, equipment, native_codes, source_ids):
	codes = {row[CODENAME] for row in equipment}
	scraps = [row for row in source["refscrapofpackageitem.txt"] if len(row) >= 20 and row[SERVICE] == "1"]
	packages = {row[PACKAGE_CODE] for row in scraps if row[PACKAGE_ITEM] in codes}
	return {
		"legacyStock": [{"tabId": int(row[LEGACY_SHOP_TAB]), "sourceItemId": int(row[LEGACY_SHOP_ITEM]),
			"code": source_ids[int(row[LEGACY_SHOP_ITEM])]}
			for row in source.get("shopitemdata.txt", []) if len(row) > LEGACY_SHOP_ITEM and row[SERVICE] == "1"
			and int(row[LEGACY_SHOP_ITEM]) in source_ids],
		"packages": sorted(packages),
		"tabs": sorted({row[SHOP_TAB] for row in source["refshopgoods.txt"]
			if len(row) > SHOP_PACKAGE and row[SERVICE] == "1" and row[SHOP_PACKAGE] in packages}),
		"prices": [{"package": row[PACKAGE_CODE], "currency": int(row[PRICE_CURRENCY]), "amount": int(row[PRICE_AMOUNT])}
			for row in source["refpricepolicyofitem.txt"]
			if len(row) > PRICE_AMOUNT and row[SERVICE] == "1" and row[PACKAGE_CODE] in packages],
		"otherMissingItems": sorted({row[PACKAGE_ITEM] for row in scraps
			if row[PACKAGE_CODE] in packages and row[PACKAGE_ITEM] not in codes and row[PACKAGE_ITEM] not in native_codes})
	}
