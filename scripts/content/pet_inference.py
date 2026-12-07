"""
===========================================================================

pet_inference.py - rows for the COS models every client ships without one

Port-only, not native. The VSRO and v1.696 clients carry five COS models
(res/cos/*.bsr, with their meshes and animations) that no characterdata
row uses: p_gorilla01 and p_gorilla02, p_frilled_lizard, c_dhorse4 and
t_dhorse4. Nothing in any source makes them summonable, so this module
infers the rows the original would have shipped and hands them to
pet_import.py as one more source; the importer's own selection,
identities, skills, name text, icons, Item Mall listing and off path then
apply unchanged (owner 2026-11-28: every COS model is in the game).

The inference, per kind (INFERRED_KINDS):

- Gorilla: v1.696's ITEM_PRE_COS_P_GORILLA_SCROLL still names
  COS_P_GORILLA_001 and is a growth-pet scroll (type 3/2/1/1), and the
  two models are a growth pet's two forms (attack, down and die
  animations). Its rows follow the bear's, the growth pet whose two
  forms split at the same level (p_bear01 to 39, p_bear02 from 40).
- Frilled lizard: ITEM_PRE_COS_P_FRILLED_LIZARD_SCROLL names
  COS_P_FRILLED_LIZARD, a pickup scroll (type 3/2/1/2, 28 days) like the
  Raccoon Dog's, whose row it follows; the model ships a pickup
  animation.
- Dragon horse tier 4: c_dhorse4 and t_dhorse4 extend the three dragon
  horse tiers (levels 75, 90, 105). Each column the tiers change is
  carried one step on: linearly when the two steps are equal, else by
  the last step's ratio (HP grows about 1.56 times a tier).

The premium scrolls are never copied (owner 2026-11-25: no Premium
Mall); a kind takes its template's plain scroll. Names are authored here
in English, the one language this port shows, because no source carries
text for the five kinds. An icon no tree holds falls back to the
template's, so a listed scroll always has a picture.

===========================================================================
"""
import re
from content import alexandria_npcs as characters

from cap110 import cap110_items as items
from content import pet_rows

# Character row columns in the later clients' 104-column layout (the rows
# this module returns are that layout; pet_import converts them).
# Item columns: the description key, and the associated character a
# summon scroll names (pet_import.items.SUMMONED_CHARACTER, itemrefs.go).
items.DESCRIPTION_KEY = 6
# Object text: key column and the English name column (VSRO layout,
# alexandria_npcs.TEXT_ENGLISH_COLUMN).
INTEGER = re.compile(r"-?\d+$")

INFERRED_KINDS = (
	{
		"family": "COS_P_GORILLA",
		"template": "COS_P_BEAR",
		"replace": (("COS_P_BEAR", "COS_P_GORILLA"), ("p_BEAR01", "p_gorilla01"), ("p_BEAR02", "p_gorilla02")),
		"names": {"Bear": "Gorilla"},
	},
	{
		"family": "COS_P_FRILLED_LIZARD",
		"template": "COS_P_RACCOONDOG",
		"replace": (("COS_P_RACCOONDOG", "COS_P_FRILLED_LIZARD"), ("p_raccoondog", "p_frilled_lizard")),
		"names": {"Raccoon Dog": "Frilled Lizard", "Raccoon": "Frilled Lizard"},
	},
	{
		"family": "COS_C_DHORSE4",
		"tiers": ("COS_C_DHORSE1", "COS_C_DHORSE2", "COS_C_DHORSE3"),
		"replace": (("DHORSE3", "DHORSE4"), ("dhorse3", "dhorse4")),
		"names": {"Goldclad": "Dragonclad"},
	},
	{
		"family": "COS_T_DHORSE4",
		"tiers": ("COS_T_DHORSE1", "COS_T_DHORSE2", "COS_T_DHORSE3"),
		"replace": (("DHORSE3", "DHORSE4"), ("dhorse3", "dhorse4")),
		"names": {"Goldclad": "Dragonclad"},
	},
)


# ================
# reskin
#
# One kind that is a template family on another model: the codenames
# take the new family code (a tag, never a bare number, which family_of
# would read as a level) and the model and icon paths the new model's
# name. names swaps words in the English; suffix is appended to it.
# ================
def reskin(template, family, model, new_model, names=None, suffix="", extra=()):
	kind = {"family": family, "template": template, "replace": ((template, family),) + tuple(extra) + ((model, new_model),)}
	if names:
		kind["names"] = names
	if suffix:
		kind["suffix"] = suffix
	return kind


# The 2011 transport skins (res/cos/t_*_2011.bsr), each its base
# transport on a new model: the same rows tagged Y2011, "(2011)" in the
# name. A scroll whose codename does not contain its family code (the
# donkey's ITEM_COS_T_DONKEY beside family COS_T46_DONKEY) names its own
# rename.
YEAR_SKINS = (
	("COS_T_BEHEMOTH", "t_behemoth", ()),
	("COS_T_BUFFALO", "t_buffalo", ()),
	("COS_T_CAMEL1", "t_camel1", ()),
	("COS_T_COW1", "t_cow1", ()),
	("COS_T_DHORSE1", "t_dhorse1", ()),
	("COS_T46_DONKEY", "t_donkey", (("COS_T_DONKEY", "COS_T_DONKEY_Y2011"),)),
	("COS_T_HORSE2", "t_horse2", ()),
	("COS_T_LIZARD", "t_lizard", ()),
	("COS_T_RHINOCEROS", "t_rhinoceros", ()),
	("COS_T_WHITEELEPHANT", "t_whiteelephant", ()),
)

# The kinds only the owner's avatar archive ships a model for (data.rar
# res/cos; pack_avatars.pack_pets runs them). No source has a row, text
# or scroll for any of them, so each follows the native kind built like
# it: the same skeleton and animation states (stand, walk, run, attack,
# die for a ride; stand, pick and emote for a pickup pet).
#
# - Hell Horse and Soul Horse use the Pegasus skeleton: Pegasus rows.
# - c_horse and c_warhorse share the dragon horse's skeleton, dark_horse
#   the red horse's: the plain, top and middle horse tiers (Red, Dragon
#   and Shadow Horse) carry them.
# - Black Pig is the Gold Pig on its own model; Nullsfav (monsown.bsr,
#   named after its nullsfav animation set, no text anywhere) has the
#   same pickup states.
# - War Elephant uses the White Elephant skeleton.
#
# The two siege machines (fortress_battering_ram, fortress_catapult) are
# not inferred: they are fortress-war weapons that strike only gates and
# guard towers, a server rule no pet row carries.
ARCHIVE_KINDS = (
	reskin("COS_C_PEGASUS", "COS_C_HELLHORSE", "c_pegasus", "c_hell_horse", {"Pegasus": "Hell Horse"}),
	reskin("COS_C_PEGASUS", "COS_C_SOULHORSE", "c_pegasus", "c_soul_horse", {"Pegasus": "Soul Horse"}),
	reskin("COS_C_HORSE1", "COS_C_PLAINHORSE", "c_horse1", "c_horse", {"Red Horse": "Horse"}),
	reskin("COS_C_HORSE3", "COS_C_WARHORSE", "c_horse3", "c_warhorse", {"Dragon Horse": "War Horse"}),
	reskin("COS_C_HORSE2", "COS_C_DARKHORSE", "c_horse2", "dark_horse", {"Shadow Horse": "Dark Horse"}),
	reskin("COS_P_GOLDPIG", "COS_P_BLACKPIG", "p_goldpig", "p_blackpig", {"Gold Pig": "Black Pig"}),
	reskin("COS_P_GOLDPIG", "COS_P_NULLSFAV", "p_goldpig", "monsown", {"Gold Pig": "Nullsfav"}),
	reskin("COS_T_WHITEELEPHANT", "COS_T_WARELEPHANT", "t_whiteelephant", "t_warelephant", {"White Elephant": "War Elephant"}),
) + tuple(
	reskin(code, code + "_Y2011", model, model + "_2011", suffix=" (2011)", extra=extra)
	for code, model, extra in YEAR_SKINS
)


# ================
# rewrite
#
# One template row with the kind's codename and path replacements
# applied to every cell (case-sensitive: codes are upper case, the model
# paths keep their own case).
# ================
def rewrite(row, replace):
	out = []
	for cell in row:
		for old, new in replace:
			cell = cell.replace(old, new)
		out.append(cell)
	return out


# ================
# extrapolate
#
# The next tier of three tier rows, column by column: a column the tiers
# share is kept; an integer column that changes takes one more step
# (linear when both steps match, else the last step's ratio); any other
# changing column keeps the last tier's value, which rewrite then renames.
# ================
def extrapolate(tiers):
	first, second, third = tiers
	out = []
	for a, b, c in zip(first, second, third):
		if a == b == c or not all(INTEGER.match(value) for value in (a, b, c)):
			out.append(c)
			continue
		x, y, z = int(a), int(b), int(c)
		if y - x == z - y or y == 0:
			out.append(str(z + (z - y)))
		else:
			out.append(str(round(z * z / y)))
	return out


# ================
# infer_kind
#
# One kind's character and scroll rows, or None when its template is not
# in the source (a source without bears infers no gorilla).
# ================
def infer_kind(kind, by_code, by_family, later_items):
	if "tiers" in kind:
		tiers = [by_code.get(code) for code in kind["tiers"]]
		if any(row is None for row in tiers):
			return None
		chars = [rewrite(extrapolate(tiers), kind["replace"])]
		tier_scrolls = [pet_rows.scroll_rows(later_items, {code}) for code in kind["tiers"]]
		if any(len(found) != 1 for found in tier_scrolls):
			return None
		scrolls = [rewrite(extrapolate([found[0] for found in tier_scrolls]), kind["replace"])]
		return chars, scrolls
	template = by_family.get(kind["template"])
	if not template:
		return None
	codes = {row[characters.CODENAME_COLUMN] for row in template} | {kind["template"]}
	scrolls = [rewrite(row, kind["replace"]) for row in pet_rows.scroll_rows(later_items, codes)]
	return [rewrite(row, kind["replace"]) for row in template], scrolls


# ================
# name_rows
#
# Object-text rows for the inferred keys: each copies its template key's
# row (the kind's replacements undone to find it) and writes the
# English, with the kind's name swaps applied, into every language cell.
# A key whose template has no text is left out; the importer reports it.
# ================
def name_rows(kind, keys, texts):
	rows = []
	undo = [(new, old) for old, new in kind["replace"]]
	for key in sorted(keys):
		source = texts.get(rewrite([key], undo)[0])
		if source is None or len(source) <= characters.TEXT_ENGLISH_COLUMN:
			continue
		english = source[characters.TEXT_ENGLISH_COLUMN]
		for old, new in kind.get("names", {}).items():
			english = english.replace(old, new)
		english += kind.get("suffix", "")
		row = list(source)
		row[characters.TEXT_KEY_COLUMN] = key
		for column in range(characters.TEXT_FIRST_LANGUAGE_COLUMN, len(row)):
			if row[column].strip() and not row[column].isdigit():
				row[column] = english
		rows.append(row)
	return rows


# ================
# icon_fallbacks / held_icon
#
# The icons an inferred portrait falls back to, best first: a tier kind
# walks its tiers down (v1.150 ships only the first dragon horse tier's
# portrait), a template kind takes its template family's first row.
# held_icon keeps the inferred name when a tree holds it, else the first
# fallback that one holds, else the inferred name (reported missing).
# ================
def icon_fallbacks(kind, by_code, column):
	if "tiers" in kind:
		return [by_code[code][column] for code in reversed(kind["tiers"]) if code in by_code]
	template = [row for code, row in sorted(by_code.items()) if pet_rows.family_of(code) == kind["template"]]
	return [template[0][column]] if template else []


def held_icon(icon, fallbacks, has_icon):
	for name in [icon] + fallbacks:
		if name and has_icon(name.replace("\\", "/").lower()):
			return name
	return icon


# ================
# infer_kinds
#
# Every inferred kind over one later source's tables: (character rows,
# scroll rows, object-text rows), all in the source's own layout, for
# pet_import.select_pets. texts maps an object-text key to its row. A
# kind the source already has rows for is its own, never inferred.
# has_icon(name) answers whether some tree holds Media icon/<name>; an
# inferred portrait none holds takes a fallback (icon_fallbacks); a
# scroll icon none holds takes its template scroll's.
# ================
def infer_kinds(later_chars, later_items, texts, has_icon=lambda name: True, kinds=INFERRED_KINDS):
	by_code = {row[characters.CODENAME_COLUMN]: row for row in later_chars if len(row) > characters.ICON_COLUMN}
	by_family = {}
	for row in later_chars:
		if len(row) > characters.ICON_COLUMN:
			by_family.setdefault(pet_rows.family_of(row[characters.CODENAME_COLUMN]), []).append(row)
	chars, scrolls, text_rows = [], [], []
	for kind in kinds:
		if kind["family"] in by_family:
			continue
		inferred = infer_kind(kind, by_code, by_family, later_items)
		if inferred is None:
			continue
		kind_chars, kind_scrolls = inferred
		undo = [(new, old) for old, new in kind["replace"]]
		for row in kind_chars:
			row[characters.ICON_COLUMN] = held_icon(row[characters.ICON_COLUMN], icon_fallbacks(kind, by_code, characters.ICON_COLUMN), has_icon)
		for row in kind_scrolls:
			row[items.ICON] = held_icon(row[items.ICON], [rewrite([row[items.ICON]], undo)[0]], has_icon)
		keys = {row[characters.NAME_KEY_COLUMN] for row in kind_chars}
		keys |= {row[column] for row in kind_scrolls for column in (items.NAME_KEY, items.DESCRIPTION_KEY)}
		chars += kind_chars
		scrolls += kind_scrolls
		text_rows += name_rows(kind, keys, texts)
	taken = {int(row[characters.ID_COLUMN]) for row in later_chars if len(row) > characters.ID_COLUMN and INTEGER.match(row[characters.ID_COLUMN])}
	taken |= {int(row[items.IDENTITY]) for row in later_items if len(row) > items.IDENTITY and INTEGER.match(row[items.IDENTITY])}
	fresh_identities(chars, characters.ID_COLUMN, taken)
	fresh_identities(scrolls, items.IDENTITY, taken)
	return chars, scrolls, text_rows


# ================
# fresh_identities
#
# An inferred row starts as a copy of its template, identity included,
# and two kinds can share one template (Hell and Soul Horse both take the
# Pegasus rows). Every inferred row whose identity the source, or an
# earlier inferred row, already holds takes the next free one above all
# of them, so the rows are unique wherever they are read together (an
# archive's itemdata is read whole). Character and item rows share one
# identity space, so taken spans both. The importer still maps each to
# its built identity.
# ================
def fresh_identities(rows, column, taken):
	for row in rows:
		value = row[column]
		if INTEGER.match(value) and int(value) not in taken:
			taken.add(int(value))
			continue
		identity = max(taken, default=0) + 1
		row[column] = str(identity)
		taken.add(identity)
