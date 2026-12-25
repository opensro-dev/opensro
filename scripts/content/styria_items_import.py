"""
===========================================================================

styria_items_import.py - the Styria Clash reward items (port-only).

Port-only, not native. Off unless SRO_STYRIA_CLASH is "1", "on" or
"true", the switch the arena map (styria_import.py) and the server's
match rules (#3648) already read.

The match rewards name four items the v1.150 client never had (the
win's two rune seals, and the blue and black stones every result
paid), so with the switch on the server's grant lookup found no row
and skipped the item half (#4375). The v1.696 client authors all
four (itemdata_35050/35150), and this import stages them through the
shared later-items pass (later_items_import.py): each row is its
pinned v1.696 row but its marker-kept identity and its placeholder
name cell, with the later client's own English names and its icons.
The later client's ITEM_PRE_* and ITEM_EVENT_* copies of the seals
name the same texts but are other codenames nothing grants, so they
stay out.

The server no longer pays any of the four (owner 2026-12-25: nothing in
the port uses them), but players own some, so their rows stay.

A switch off removes exactly what the marker records. The shard is
this import's own (itemdata_230001.txt, the Styria band the arena
map's character and skill shards open at 230000): one importer owns
one shard.

===========================================================================
"""
from content import later_items_import

FLAG = "SRO_STYRIA_CLASH"
MARKER = ".opensro-styria-items.json"
NAME_TABLE = later_items_import.NAME_TABLE
# The Styria band's item shard: styria_import owns the 230000
# character and skill shards, and no other importer writes this file.
ITEM_SHARD = "itemdata_230001.txt"
LATER_TEXT_TABLES = later_items_import.LATER_TEXT_TABLES

SEAL_TYPE = ["3", "3", "9", "0"]
STONE_TYPE = ["3", "3", "11", "12"]

# The reward items and the type each must carry, in the reward
# table's order (world/styria): the win's seals first, then the two
# stones every result pays. The v1.696 client's ids are 35135/35141
# (seals) and 35025/35026 (stones).
ITEMS = (
	("ITEM_MALL_TRADE_MAGICRUNE_SEAL", SEAL_TYPE),
	("ITEM_MALL_TRADE_STRENTHRUNE_SEAL", SEAL_TYPE),
	("ITEM_TRADE_BLUESTONE", STONE_TYPE),
	("ITEM_TRADE_BLACKSTONE", STONE_TYPE),
)

SPEC = later_items_import.ItemsImport(
	label="Styria reward",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-styria-items-v1",
	limits=(
		"The Styria Clash reward items (#3648): granted by the match reward while "
		"SRO_STYRIA_CLASH is on; no shop lists them and nothing drops them.",
	),
)


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""True only when SRO_STYRIA_CLASH names an on value; unset is native."""
	if env is None:
		return later_items_import.flag_enabled(SPEC)
	return later_items_import.flag_enabled(SPEC, env)


# ================
# select_rows
# ================
def select_rows(later_rows):
	return later_items_import.select_rows(SPEC, later_rows)


# ================
# add_styria_items
#
# The item pass the Alexandria builder runs after the arena map: stage
# the four reward rows, or (switch off) reap a previous import.
# Port-only, not native.
# ================
def add_styria_items(native, output, v1696_root=None):
	return later_items_import.add_items(SPEC, native, output, v1696_root)
