"""
===========================================================================

battle_arena_items_import.py - the Battle Arena coin (port-only).

Port-only, not native. Off unless SRO_BATTLE_ARENA is "1", "on" or
"true", the switch the arena maps (battle_arena_import.py) and the
server's arena engine (#3910) read.

The arena pays and its exchanger sells in ITEM_ETC_ARENA_COIN, an item
the v1.150 client never had: the v1.696 client authors it as itemdata
27465, TID 3/3/5/1 (a shop token the v1.188 server counts for payment
device 1024, CGObjPC_FindShopTokenItemSlots 4F1A30), with the honor
medal icon. This import stages that row through the shared later-items
pass (later_items_import.py): the pinned v1.696 row but its marker-kept
identity and its placeholder name cell, with the later client's English
name and its icon.

The exchanger's store (GROUP_STORE_BATTLE_ARENA) sells degree 9-11
accessories. A tree built with the cap-110 items carries every one; a
tree without them would leave the store's degree 10-11 goods without
an item, so the pass stages each item the v1.696 goods on the two
tabs package and the tree lacks, rather than the store skipping the
good (owner 2026-11-26). Which goods the store lists is the server's
one table (commerce/arenastore.go); this only makes their items exist.
The store's two tab group captions (SN_STORE_BATTLE_ARENA_CH_GROUP1 /
_EU_GROUP1, v1.696 textuisystem 2533/2534) join the tree's textuisystem
in the later client's English, so the exchanger's talk rows name them.

A switch off removes exactly what the marker records. The shard is
this import's own (itemdata_360000.txt, the Battle Arena band the
arena maps' character and skill shards open at 360000): one importer
owns one shard.

===========================================================================
"""
from content import later_items_import

FLAG = "SRO_BATTLE_ARENA"
MARKER = ".opensro-battle-arena-items.json"
# The Battle Arena band's item shard: battle_arena_import reserves the
# 360000 character and skill shards, and no other importer writes this
# file.
ITEM_SHARD = "itemdata_360000.txt"

# The coin's type: TID 3/3/5/1, the shop tokens' group.
COIN_TYPE = ["3", "3", "5", "1"]

ITEMS = (
	("ITEM_ETC_ARENA_COIN", COIN_TYPE),
)

# The store's goods tabs (v1.696 refshoptab 5848 / 5850) and the types
# their items carry: TID 3/1/5 the Chinese accessories, 3/1/12 the
# European ones.
STORE_TABS = ("STORE_BATTLE_ARENA_CH_TAB1", "STORE_BATTLE_ARENA_EU_TAB1")
STORE_KINDS = (("3", "1", "5"), ("3", "1", "12"))

# The store's tab group captions (v1.696 refshoptabgroup 2586 / 2587).
CAPTIONS = ("SN_STORE_BATTLE_ARENA_CH_GROUP1", "SN_STORE_BATTLE_ARENA_EU_GROUP1")

SPEC = later_items_import.ItemsImport(
	label="Battle Arena coin",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-battle-arena-items-v1",
	limits=(
		"The Battle Arena coin (#3910): paid by the arena's results and spent at the "
		"arena exchanger's store while SRO_BATTLE_ARENA is on; nothing drops it.",
		"Store goods' items staged here (a tree without the cap-110 items) carry their rows, "
		"names and icons only: the cap-110 import's glow and set-bonus tables are its own.",
	),
	store_tabs=STORE_TABS,
	store_kinds=STORE_KINDS,
	ui_symbols=CAPTIONS,
)


# ================
# add_battle_arena_items
#
# The item pass the Alexandria builder runs after the arena maps:
# stage the coin row, the store goods' missing items and the store's
# captions, or (switch off) reap a previous import.
# Port-only, not native.
# ================
def add_battle_arena_items(native, output, v1696_root=None):
	return later_items_import.add_items(SPEC, native, output, v1696_root)
