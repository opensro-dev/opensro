"""
===========================================================================

awaken_stones_import.py - the Awaken Stones and their upgrades (v1.696, #4574).

Port-only, not native. Off unless SRO_AWAKEN_STONES is "1", "on" or
"true", the switch the server's upgrade rules read too
(game/item/alchemy/awakenrules.go). The client's Alchemy window has an
Upgrade page on a shard that runs them.

The later client ships the upgrades as data: refupgradeequipitem names
each piece of gear by its id, what it becomes and the lowest plus it
needs, and refitemupgradenreinforceratio the chances. Its rows run to the
17th degree; staged are those whose both pieces this build holds, under
this build's ids. A build that holds none refuses: the stones would do
nothing. Only the stones of the degrees that have an upgrade come along,
the ordinary and the special one of each gear type.

===========================================================================
"""
from contextlib import ExitStack
from dataclasses import replace
from pathlib import Path

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_items_import
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env
from core import game_tree
from core import pin_file

FLAG = "SRO_AWAKEN_STONES"
MARKER = ".opensro-awaken-stones.json"
LABEL = "Awaken Stone"
# The stones' item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_410000.txt"

GEAR = "refupgradeequipitem.txt"
CHANCES = "refitemupgradenreinforceratio.txt"
# refupgradeequipitem: service, gear, an unused cell, result, lowest plus.
GEAR_SOURCE, GEAR_RESULT, GEAR_COLUMNS = 1, 3, 5
# The chance table's first groups are the upgrades, one for each grade of a
# degree; the others belong to strengthening.
CHANCE_GROUP = 0
UPGRADE_GROUPS = ("1", "2", "3")

# A stone's codename ends in its gear type and degree: weapon, armour,
# accessory, shield. From the 15th degree on the ordinary stone has a type
# of its own, and there is no special one.
GEAR_TYPES = ("WE", "AR", "AC", "SH")
ORDINARY, SPECIAL = "ITEM_ETC_AWAKEN", "ITEM_MALL_SPECIAL_AWAKEN"
STONE_TYPE = ["3", "3", "11"]
ORDINARY_KIND, SPECIAL_KIND = "14", "15"
HIGH_KINDS = {15: "19", 16: "20"}

# The later client's words on the Upgrade page and its answers.
CAPTIONS = (
	"UIIT_STT_UPGRADE_UPGRADE",
	"UIIT_STT_UPGRADE_UPGRADE_DESC",
	"UIIT_STT_UPGRADE_AWAKEN_UPGRADE_DESC",
	"UIIT_MSG_UPGRADE_CANCEL",
	"UIIT_MSG_UPGRADE_CONDITION_TYPE_ERROR",
	"UIIT_MSG_UPGRADE_FAIL_BREAKDOWN",
	"UIIT_MSG_UPGRADE_SUCCESS",
)

SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=(),
	ui_symbols=CAPTIONS,
	summary_format="opensro-awaken-stones-v1",
	limits=(),
)


# ================
# stones
#
# The stones that upgrade gear of the given degrees, as SPEC rows.
# ================
def stones(degrees):
	kinds = [(ORDINARY, degree, HIGH_KINDS.get(degree, ORDINARY_KIND)) for degree in degrees]
	kinds += [(SPECIAL, degree, SPECIAL_KIND) for degree in degrees if degree not in HIGH_KINDS]
	return tuple((f"{stem}_{gear}_{degree}", STONE_TYPE + [kind]) for stem, degree, kind in kinds for gear in GEAR_TYPES)


# ================
# read_upgrades
#
# The later client's rows in service, each piece by its codename in place
# of its id, and the chances. An id its item tables lack stays as it is, and
# so names nothing in this build.
# ================
def read_upgrades(v1696_root):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		source = later_tables.Archive.media(*archives["Media"])
		codes = {row[items.IDENTITY]: row[items.CODENAME] for row in shared.read_item_tables(source)
			if len(row) > items.CODENAME}
		gear = [list(row) for row in source.rows(GEAR)
			if len(row) >= GEAR_COLUMNS and row[items.SERVICE] == later_tables.SERVICE_ON]
		for row in gear:
			for column in (GEAR_SOURCE, GEAR_RESULT):
				row[column] = codes.get(row[column], row[column])
		return gear, [row for row in source.rows(CHANCES) if row[CHANCE_GROUP] in UPGRADE_GROUPS]


# ================
# standing_upgrades
#
# The rows whose both pieces the build holds, under its ids, and the
# degrees of the gear they start from.
# ================
def standing_upgrades(variant, gear):
	held = {row[items.CODENAME]: row for row in later_tables.Archive.game(variant).rows(later_items_import.ITEM_MANIFEST)
		if len(row) == items.ITEM_COLUMNS and row[items.SERVICE] == later_tables.SERVICE_ON}
	rows, degrees = [], set()
	for row in gear:
		source, result = held.get(row[GEAR_SOURCE]), held.get(row[GEAR_RESULT])
		if source is None or result is None:
			continue
		staged = list(row)
		staged[GEAR_SOURCE], staged[GEAR_RESULT] = source[items.IDENTITY], result[items.IDENTITY]
		rows.append(staged)
		degrees.add((int(source[items.CLASS]) - 1) // items.CLASSES_PER_DEGREE + 1)
	if not rows:
		raise ValueError(f"{FLAG} has no gear to upgrade to: this build stops at the "
			f"{max(items.staged_degrees())}th degree ({items.MAX_DEGREE_ENV})")
	return rows, sorted(degrees)


# ================
# add_awaken_stones
#
# The pass the variant builder runs after the later gear: stage the stones,
# the page's words and both tables, or (switch off) reap a previous import.
# Port-only, not native.
# ================
def add_awaken_stones(native, output, v1696_root=None):
	native, output = Path(native).resolve(), Path(output).resolve()
	spec, staged = SPEC, {}
	if later_items_import.flag_enabled(SPEC):
		gear, chances = read_upgrades(v1696_root)
		with game_tree.variant_tree(native, output) as variant:
			rows, degrees = standing_upgrades(variant, gear)
		spec, staged = replace(SPEC, rows=stones(degrees)), {GEAR: rows, CHANCES: chances}
	summary = later_items_import.add_items(spec, native, output, v1696_root)
	with game_tree.variant_tree(native, output) as variant:
		for name in (GEAR, CHANCES):
			variant_tables.remove_file(variant, name)
		for name, table in staged.items():
			variant.write(variant_tables.text_path(name), variant_tables.encode_rows(table))
	return {**summary, "upgrades": len(staged[GEAR])} if staged else summary
