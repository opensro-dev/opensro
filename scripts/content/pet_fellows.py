"""
===========================================================================

pet_fellows.py - v1.696's Fellow pets (COS_PET2_*) on the v1.150 attack-pet wire

v1.696 ships its Fellow pets as one level-1 row per kind on a COS band
of its own (typeid-4 9) with a 3.2.1.3 summon scroll, levelling to 140
with no per-level row (#4788, step 1). The v1.150 client that defines
our scope has no wire or window for that band, so slice 1 presents each
kind as a v1.150 growth pet: one row per level, 1..140, chained by the
next-form column the server levels along (itemrefs.go NextCodename), on
the attack band, summoned by a typeid-4 1 scroll (cossummoning.go admits
a COS whose band is the scroll's typeid-4 + 2).

Inferred, not native (no client table carries a Fellow's per-level
stats): level L's stats are the v1.150 attack pet's own level-L row
(COS_P_WOLF_L), the one native growth curve, for every role alike. The
kind keeps its own identity, name, body, model and icon. Its skills are
its six innate chains, each link unlocked at the level its code names
(P2SKILL_INNATE_ASS_DEF_A_008: level 8), at the highest link reached.

Left for the later slices, each its own issue: the seven-slot
equipment and its 3.5.x items (#4797), the role trees, sockets and
specials (#4798). Their columns (58 role, the scroll's equipment
defaults) mean something else in the v1.150 layout. The evolution
option (#4799) gives the rebirth forms the same growth curve and their
base species' innate chains.

Riding (#4796) is carried: every level row names the kind's saddle
model (column 55, the v1.696 CICPet2 attach BSR) and sets the CanRide
byte, the native command gate on the v1.150 lane. pet_import joins
the kind's characterinfo row with the saddle as its ride model, so
the asset closure bakes it and the roster names it; the server's
SRO_FELLOW_RIDING switch is the only door that admits the ride.

The rows this module returns are in the later clients' 104-column
layout, like pet_inference's: pet_import converts them.

===========================================================================
"""
import re

from content import alexandria_npcs as characters
from cap110 import cap110_items as items
from content import later_tables
from content import pet_rows, fellow_loadout

MAX_LEVEL = 140
TEMPLATE_FAMILY = "COS_P_WOLF"
TEMPLATE_SCROLL = "ITEM_COS_P_FLUTE"
# The v1.150 growth pet's scroll kind (ITEM_COS_P_FLUTE 3.2.1.1).
GROWTH_SCROLL_KIND = "1"
# The columns a Fellow keeps over the template: its identity and name,
# its body and look. Everything else (band, level, HP, attack, defence,
# EXP) is the template level's.
OWN_COLUMNS = (characters.NAME_STRING_COLUMN, characters.NAME_KEY_COLUMN) + characters.BODY_COLUMNS + (
	characters.MODEL_COLUMN, characters.ICON_COLUMN, characters.SADDLE_MODEL_COLUMN)
# The CanRide byte a staged Fellow row carries: on the v1.150 growth
# lane the byte is the ride command's gate, where the later clients
# ride the Fellow band itself (#4796).
CAN_RIDE = "1"
# An innate skill's code ends in the level its link unlocks at.
SKILL_LINK = re.compile(r"^(?P<chain>P2SKILL_\w+)_(?P<level>\d{3})$")
# A characterinfo row's ride-model cell (the second BSR a ride
# presents; characterInfo column 4, cap110_skill_effects joins rows).
RIDE_MODEL_COLUMN = 4
SKILL_ID_COLUMN = 1
SKILL_CODE_COLUMN = 3
EMPTY_SKILL = "0"


# ================
# level_code
# ================
def level_code(family, level):
	return f"{family}_{level:03d}"


# ================
# skill_chains
#
# Every innate chain's links by unlock level, and each skill id's chain:
# (chains {chain: [(level, id)] ascending}, chain_of {id: chain}).
# ================
def skill_chains(skill_rows):
	chains, chain_of = {}, {}
	for row in skill_rows:
		if len(row) <= SKILL_CODE_COLUMN:
			continue
		match = SKILL_LINK.match(row[SKILL_CODE_COLUMN])
		if not match:
			continue
		chains.setdefault(match["chain"], []).append((int(match["level"]), row[SKILL_ID_COLUMN]))
		chain_of[row[SKILL_ID_COLUMN]] = match["chain"]
	for links in chains.values():
		links.sort()
	return chains, chain_of


# ================
# skills_at
#
# A kind's default skills at a level: for each innate chain the row
# names, the highest link unlocked at or below the level; a chain whose
# first link is above it is not learned yet. The slots fill from the
# first, the rest empty.
# ================
def skills_at(row, level, chains, chain_of):
	learned = []
	for skill in row[characters.LATER_DEFAULT_SKILL_AT:characters.LATER_DEFAULT_SKILL_END]:
		if skill == EMPTY_SKILL:
			continue
		if skill not in chain_of:
			raise ValueError(f"{row[characters.CODENAME_COLUMN]}: default skill {skill} is no innate chain link")
		reached = [link for unlock, link in chains[chain_of[skill]] if unlock <= level]
		if reached:
			learned.append(reached[-1])
	return learned + [EMPTY_SKILL] * (characters.DEFAULT_SKILL_COUNT - len(learned))


# ================
# level_rows
#
# One kind's 140 rows: the template level's row under the kind's own
# columns, chained first form to next form. Level 1 keeps the kind's
# id; the others carry the template level's, which select_pets replaces
# with a free identity.
# ================
def level_rows(row, templates, chains, chain_of):
	family = row[characters.CODENAME_COLUMN]
	result = []
	for level in range(1, MAX_LEVEL + 1):
		out = list(templates[level])
		for column in OWN_COLUMNS:
			out[column] = row[column]
		out[characters.CODENAME_COLUMN] = level_code(family, level)
		out[characters.CAN_RIDE_COLUMN] = CAN_RIDE
		out[characters.FIRST_FORM_COLUMN] = level_code(family, 1)
		out[characters.NEXT_FORM_COLUMN] = level_code(family, level + 1) if level < MAX_LEVEL else characters.UNUSED_NAME
		out[characters.LATER_DEFAULT_SKILL_AT:characters.LATER_DEFAULT_SKILL_END] = skills_at(row, level, chains, chain_of)
		if level == 1:
			out[characters.ID_COLUMN] = row[characters.ID_COLUMN]
		result.append(out)
	return result


# ================
# growth_scroll
#
# The kind's own scroll as a v1.150 growth-pet scroll: the growth kind,
# naming the level-1 row, with the template scroll's empty parameter
# tail in place of the Fellow equipment defaults.
# ================
def growth_scroll(scroll, template, family):
	out = list(scroll)
	out[items.TYPE_FOURTH] = GROWTH_SCROLL_KIND
	out[items.SUMMONED_CHARACTER] = level_code(family, 1)
	out[items.SUMMONED_CHARACTER + 1:] = template[items.SUMMONED_CHARACTER + 1:]
	return out


# ================
# fellow_ride_rows
#
# The characterinfo rows the staged kinds ride with: the later
# client's own row for the kind (its profile and size), its ride cell
# naming the saddle BSR the kind's rows carry (characterdata column
# 55), one row per level codename so every per-codename record the
# server and the client keep resolves. A kind the later client holds
# no characterinfo row for, or whose rows name no saddle, keeps the
# fallback profile and no ride. Returns {codename: row} for
# cap110_skill_effects.join_characterinfo (pet_import stages them).
# ================
def fellow_ride_rows(char_rows, later_info, evolution_bases=None):
	evolution_bases = evolution_bases or {}
	rides = {}
	for row in char_rows:
		code = row[characters.CODENAME_COLUMN]
		if not pet_rows.is_fellow(code):
			continue
		family = pet_rows.family_of(code)
		base = (later_info.get(family) or later_info.get(row[characters.FIRST_FORM_COLUMN])
			or later_info.get(evolution_bases.get(family)))
		saddle = row[characters.SADDLE_MODEL_COLUMN].strip() if len(row) > characters.SADDLE_MODEL_COLUMN else ""
		if base is None or not saddle:
			continue
		ride = list(base)
		ride[0] = code
		ride[RIDE_MODEL_COLUMN] = "res\\" + saddle.replace("/", "\\")
		rides[code] = ride
	return rides


# ================
# fellow_tables
#
# later_chars / later_items with every summonable Fellow kind replaced
# by its level rows, and each of its scrolls (the plain one and its
# event copy; premium copies are never ported, pet_rows) by a growth
# scroll. A kind is summonable when a plain scroll names it; evolution
# forms stay untouched unless the port stages the evolution system. Returns
# (chars, items, kinds), where kinds are the families expanded.
# A source without the template curve refuses.
# ================
def fellow_tables(later_chars, later_items, skill_rows, *, evolution=False, loadout=False):
	fellows = {row[characters.CODENAME_COLUMN]: row for row in later_chars
		if len(row) > characters.CODENAME_COLUMN and pet_rows.is_fellow(row[characters.CODENAME_COLUMN])}
	plain = {row[items.SUMMONED_CHARACTER].strip() for row in pet_rows.scroll_rows(later_items, set(fellows))
		if row[items.SERVICE] == later_tables.SERVICE_ON}
	kinds = sorted(code for code in fellows if code in plain and (evolution or not pet_rows.is_evolution(code)))
	if not kinds:
		return later_chars, later_items, []
	by_code = {row[characters.CODENAME_COLUMN]: row for row in later_chars if len(row) > characters.CODENAME_COLUMN}
	templates = {level: by_code.get(level_code(TEMPLATE_FAMILY, level)) for level in range(1, MAX_LEVEL + 1)}
	template_scroll = next((row for row in later_items if len(row) > items.CODENAME and row[items.CODENAME] == TEMPLATE_SCROLL), None)
	absent = [level for level, row in templates.items() if row is None]
	if absent or template_scroll is None:
		raise ValueError(f"fellow pets need the {TEMPLATE_FAMILY} curve and {TEMPLATE_SCROLL}; missing levels {absent[:3]}")
	chains, chain_of = skill_chains(skill_rows)
	replaced = set(kinds)
	chars = [row for row in later_chars if row[characters.CODENAME_COLUMN] not in replaced]
	for code in kinds:
		row = list(fellows[code])
		if pet_rows.is_evolution(code):
			start, end = characters.LATER_DEFAULT_SKILL_AT, characters.LATER_DEFAULT_SKILL_END
			row[start:end] = fellows[row[4]][start:end]
		chars += level_rows(row, templates, chains, chain_of)
	item_rows = []
	for row in later_items:
		named = row[items.SUMMONED_CHARACTER].strip() if len(row) > items.SUMMONED_CHARACTER else ""
		if named not in replaced:
			item_rows.append(row)
		elif not pet_rows.is_premium_scroll(row[items.CODENAME]):
			out = growth_scroll(row, template_scroll, named)
			if loadout:
				fellow_loadout.copy_starter_gear(out, row)
			item_rows.append(out)
	return chars, item_rows, kinds
