"""
===========================================================================

pharaoh_temple_quest_items_import.py - the Egypt temple collect quests' items (#5994)

Port-only, not native. Nine of the 30 Egypt temple repeatable quests
collect a temple proof item (ITEM_QNO_SD_GU_*), which the v1.150 item
table never had. They stage from the pinned v1.696 client through the
shared later-items pass (later_items_import.py): the v1.696 row with its
marker-kept identity, placeholder name cell, English name and its icon.

The nine are the three Anubis collects' items and the three Haroeris
collects' items, one per job line (Trader, Hunter and Thief): the same
chain repeats the proof item for each guild suit. They ride the temple's
own switch (SRO_PHARAOH_TEMPLE), and the quests that drop and collect
them follow in the quest table import. Off, the pass removes exactly
what the marker records.

The shard is this import's own (itemdata_270001.txt, beside the
temple's monster character shard 270000): one importer owns one shard.

===========================================================================
"""
from content import later_items_import

FLAG = "SRO_PHARAOH_TEMPLE"
MARKER = ".opensro-pharaoh-temple-quest-items.json"
ITEM_SHARD = "itemdata_270001.txt"

# The quest item type: TID 3/3/9/0, as every QNO item.
QUEST_ITEM_TYPE = ["3", "3", "9", "0"]

# The nine items the temple collect quests gather, in quest code order.
CODENAMES = (
	"ITEM_QNO_SD_GU_006_1", "ITEM_QNO_SD_GU_007_1",
	"ITEM_QNO_SD_GU_012_1", "ITEM_QNO_SD_GU_013_1",
	"ITEM_QNO_SD_GU_018_1", "ITEM_QNO_SD_GU_019_1",
	"ITEM_QNO_SD_GU_026_1", "ITEM_QNO_SD_GU_032_1", "ITEM_QNO_SD_GU_038_1",
)

ITEMS = tuple((code, QUEST_ITEM_TYPE) for code in CODENAMES)

SPEC = later_items_import.ItemsImport(
	label="Pharaoh Temple quest item",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-pharaoh-temple-quest-items-v1",
	limits=(
		"The Egypt temple collect quests' nine proof items (#5994): staged while SRO_PHARAOH_TEMPLE is on.",
		"The three Anubis and three Haroeris collect lines (one per job suit) drop them.",
	),
)


# ================
# add_pharaoh_temple_quest_items
#
# The item pass the quest-layers step runs before the temple quest
# tables: stage the nine rows, or (switch off) reap a previous import.
# ================
def add_pharaoh_temple_quest_items(native, output, v1696_root=None):
	return later_items_import.add_items(SPEC, native, output, v1696_root)
