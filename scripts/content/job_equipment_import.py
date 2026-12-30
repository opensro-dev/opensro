"""
===========================================================================

job_equipment_import.py - the hunters' and thieves' own gear (v1.696, #4575).

Port-only, not native. Off unless SRO_JOB_EQUIPMENT is "1", "on" or
"true", the switch the server reads too.

The later client gives hunters and thieves ten more pieces to wear in a bag
of their own: a weapon, six pieces of armour, an earring, a necklace and two
rings, in five grades. They have an icon and no model on the body. A piece is crafted from
Shining Stones, and a Stone of Dismantling turns one back into some.

This pass stages those items. craft_recipes_import stages the recipes,
which job_recipes picks here: a piece of each grade, and the three that
dismantle one. The other dismantling recipes give stones for a token of
shops this game does not have, or are the same recipe at a higher job rank.

The gear's item class, 3/4, does not fit the type word this game packs, which
keeps two bits for the second number. It is staged as 3/1/8, a type neither
client uses (staged_type), so it is read and saved as the equipment it is.

One port choice changes the recipes. The later client's also ask for a plain
piece that its target trading paid. This game has no target trading, so a
piece costs its Shining Stones alone (without_plain_pieces).

===========================================================================
"""
import re
from contextlib import ExitStack
from dataclasses import replace

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_items_import
from content import later_tables
from content import later_world_import
from core import build_env
from core import pin_file

FLAG = "SRO_JOB_EQUIPMENT"
MARKER = ".opensro-job-equipment.json"
LABEL = "job equipment"
# This gear's item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_440000.txt"

# The gear by its codename: job, place, grade, what it strengthens and its
# quality. Without the last two it is the plain piece no recipe takes here.
GEAR = re.compile(r"ITEM_TRADE_(?:HUNTER|THIEF)_[A-Z]+_[A-E]_(?:PA|MA|DA)(?:_MAGIC|_RARE)?")
PLAIN_PIECE = re.compile(r"ITEM_TRADE_(?:HUNTER|THIEF)_[A-Z]+_[A-E]")
GEAR_CLASS = ["3", "4"]
# Its third number is 1 to 3 for a hunter's armour, weapon and jewellery, 4 to
# 6 for a thief's; the fourth is the place. What each family's places start
# after in the staged type's fourth number, and a job's share of it.
STAGED_CLASS = ("3", "1", "8")
FAMILY_PLACES = (0, 6, 7)
JOB_PLACES = 10
MATERIAL_TYPE = ["3", "3", "11", "12"]
GRADES = "ABCDE"
SHINING_STONES = tuple(f"ITEM_TRADE_MATERIAL_LIGHTSTONE_{grade}" for grade in GRADES)
DISMANTLER = "ITEM_ETC_TRADE_MATERIAL_DESTROYSTONE"
MATERIALS = SHINING_STONES + (DISMANTLER,)

# The recipes by their codename.
KINDS = ("WEAPON", "ARMOR", "ACCESSARY")
PIECE_RECIPE = re.compile(r"MK_RC_TRADE_(?:HUNTER|THIEF)_[A-Z]+_[A-E]")
DISMANTLE_RECIPES = tuple(f"MK_RC_TRADE_MATERIAL_{kind}_BROKEN" for kind in KINDS)

# The Craft window's words for them: the pages of recipes, and what a
# dismantling recipe calls the pieces it takes.
CAPTIONS = (
	"UIIT_STT_MK_RC_MATERIAL",
	"UIIT_STT_CONFLICT_JOB_SLOT_VIEW",
	*(f"UIIT_STT_TRADE_{job}_{kind}" for job in ("HUNTER", "THIEF") for kind in KINDS),
	*(f"UIIT_STT_MK_MATERIAL_TRADE_{kind}" for kind in KINDS),
)


# ================
# staged_type
#
# The type the build gives a row of the later client's.
# ================
def staged_type(kind):
	if kind[:len(GEAR_CLASS)] != GEAR_CLASS:
		return kind
	job, family = divmod(int(kind[2]) - 1, len(FAMILY_PLACES))
	return [*STAGED_CLASS, str(job * JOB_PLACES + FAMILY_PLACES[family] + int(kind[3]))]


SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=(),
	summary_format="opensro-job-equipment-v1",
	limits=("no plain pieces, runes or exchange tickets",),
	retype=staged_type,
)


# ================
# job_recipes
#
# The recipes of recipes whose codename, in column code, belongs to the job
# equipment.
# ================
def job_recipes(recipes, code):
	return [row for row in recipes if PIECE_RECIPE.fullmatch(row[code]) or row[code] in DISMANTLE_RECIPES]


# ================
# without_plain_pieces
#
# The material rows without the plain pieces, which nothing here gives.
# item is the column that names a row's item.
# ================
def without_plain_pieces(rows, item):
	return [row for row in rows if not PLAIN_PIECE.fullmatch(row[item])]


# ================
# gear_rows
#
# The gear and its materials in the later client's item tables, as SPEC rows.
# ================
def gear_rows(v1696_root):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		rows = shared.read_item_tables(later_tables.Archive.media(*archives["Media"]))
	found = {row[items.CODENAME]: row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] for row in rows
		if len(row) == items.ITEM_COLUMNS and GEAR.fullmatch(row[items.CODENAME])}
	stray = sorted(code for code, kind in found.items() if kind[:len(GEAR_CLASS)] != GEAR_CLASS)
	if stray or not found:
		raise ValueError(f"the later client's {LABEL} is not of type {'/'.join(GEAR_CLASS)}: {stray[:3] or 'no row'}")
	return tuple(sorted(found.items())) + tuple((code, MATERIAL_TYPE) for code in MATERIALS)


# ================
# add_job_equipment
#
# The pass the variant builder runs before the craft recipes, whose job
# recipes need every piece in the tree.
# ================
def add_job_equipment(native, output, v1696_root=None):
	spec = replace(SPEC, rows=gear_rows(v1696_root)) if build_env.switch(FLAG) else SPEC
	return later_items_import.add_items(spec, native, output, v1696_root)
