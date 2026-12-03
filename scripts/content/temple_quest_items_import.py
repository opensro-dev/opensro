"""
===========================================================================

temple_quest_items_import.py - the Forgotten World quests' items (#4933)

The 98 QNO_FW_* quests of the v1.188 server's Forgotten World collect
and deliver 47 quest items (ITEM_QNO_FW_*) that the v1.150 item table
never had: the gather missions' drops (LuaSetCollectionItemMissionData)
and the delivery missions' parcels (LuaSetDeliverMissionData). These
are exactly the 47 items the decoded Quest.sct (sha256 bf8d6f31...)
names, and exactly the shard's 47 ITEM_QNO_FW_* rows.

They are native rows, staged before their quests so the quest slice
finds them. Off unless SRO_FORGOTTEN_WORLD_ENTRY is "1", "on" or
"true", the switch the quests ride; it requires SRO_CAP110_TEMPLE
(god_import.require_entry_pairing), refused before any archive opens.

Each is a type 3/3/9/0 row staged through the shared later-items pass
(later_items_import.py): the pinned v1.696 row but its marker-kept
identity and its placeholder name cell, with the later client's
English name and its icon. The v1.696 client's 47 rows equal the VSRO
1.188 client's apart from those same two cells (the numeric id and the
Korean name), so what stages is the v1.188 row. 28 of their 39 icons
are v1.150 files; the other 11 ride the shared asset closure.

Nothing here adds a drop or a quest: the quests and their gather drops
are the next slice of #4933. A switch off removes exactly what the
marker records. The shard is this import's own (itemdata_380001.txt,
beside the entry layer's 380000 in the Forgotten World band): one
importer owns one shard.

===========================================================================
"""
from content import god_import
from content import later_items_import

FLAG = god_import.ENTRY_FLAG
MARKER = ".opensro-temple-quest-items.json"
# The Forgotten World band: temple_entry_import owns itemdata_380000.txt,
# and no other importer writes this file.
ITEM_SHARD = "itemdata_380001.txt"

# The quest item type: TID 3/3/9/0, as every QNO item.
QUEST_ITEM_TYPE = ["3", "3", "9", "0"]

# The 47 items the Forgotten World quests collect or deliver, in
# codename order.
CODENAMES = (
	"ITEM_QNO_FW_BA1_003_1", "ITEM_QNO_FW_BA1_004_1", "ITEM_QNO_FW_BA1_005_1",
	"ITEM_QNO_FW_BA1_006_1", "ITEM_QNO_FW_BA1_007_1", "ITEM_QNO_FW_BA1_008_1",
	"ITEM_QNO_FW_BA1_011_1", "ITEM_QNO_FW_BA1_012_1", "ITEM_QNO_FW_BA2_002_1",
	"ITEM_QNO_FW_BA2_011_1", "ITEM_QNO_FW_BA2_012_1", "ITEM_QNO_FW_BA2_013_1",
	"ITEM_QNO_FW_BA2_014_1", "ITEM_QNO_FW_GS1_003_1", "ITEM_QNO_FW_GS1_004_1",
	"ITEM_QNO_FW_GS1_005_1", "ITEM_QNO_FW_GS2_009_1", "ITEM_QNO_FW_GS2_010_1",
	"ITEM_QNO_FW_RB1_003_1", "ITEM_QNO_FW_RB1_004_1", "ITEM_QNO_FW_RB1_006_1",
	"ITEM_QNO_FW_RB1_007_1", "ITEM_QNO_FW_RB1_008_1", "ITEM_QNO_FW_RB1_009_1",
	"ITEM_QNO_FW_RB1_011_1", "ITEM_QNO_FW_RB1_012_1", "ITEM_QNO_FW_RB1_013_1",
	"ITEM_QNO_FW_RB1_014_1", "ITEM_QNO_FW_RB1_015_1", "ITEM_QNO_FW_RB2_002_1",
	"ITEM_QNO_FW_RB2_012_1", "ITEM_QNO_FW_RB2_013_1", "ITEM_QNO_FW_RB2_014_1",
	"ITEM_QNO_FW_RB2_015_1", "ITEM_QNO_FW_RB2_016_1", "ITEM_QNO_FW_RB2_017_1",
	"ITEM_QNO_FW_RB2_018_1", "ITEM_QNO_FW_RS1_003_1", "ITEM_QNO_FW_RS1_004_1",
	"ITEM_QNO_FW_RS1_005_1", "ITEM_QNO_FW_RS2_001_1", "ITEM_QNO_FW_RS2_005_1",
	"ITEM_QNO_FW_RS2_006_1", "ITEM_QNO_FW_RS2_007_1", "ITEM_QNO_FW_RS2_008_1",
	"ITEM_QNO_FW_RS2_009_1", "ITEM_QNO_FW_RS2_010_1",
)

ITEMS = tuple((code, QUEST_ITEM_TYPE) for code in CODENAMES)

SPEC = later_items_import.ItemsImport(
	label="Forgotten World quest item",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-temple-quest-items-v1",
	limits=(
		"The Forgotten World quests' 47 items (#4933): staged while SRO_FORGOTTEN_WORLD_ENTRY is on.",
		"No quest hands them out or drops them yet: the quests and their gather drops are #4933's next slice.",
	),
)


# ================
# add_temple_quest_items
#
# The item pass the Alexandria builder runs after the Forgotten World's
# entry content: stage the 47 rows, or (switch off) reap a previous
# import. The switch's pairing is refused first.
# ================
def add_temple_quest_items(native, output, v1696_root=None):
	if later_items_import.flag_enabled(SPEC):
		god_import.require_entry_pairing()
	return later_items_import.add_items(SPEC, native, output, v1696_root)
