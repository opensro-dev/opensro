"""
===========================================================================

tomb_reward_items_import.py - the Qin-Shi tomb quests' reward rings (#6011)

Step 17 of the Baekryoung chain (QNO_TQ_BAEKRYOUNG_17) pays the hunter's
pick of the two 10th-degree class C rings, ITEM_CH_RING_10_C and
ITEM_EU_RING_10_C, country-checked: the later server's reward row names
both with a one-of selection the completer's own country gates. The
v1.150 item table never carried degree 10: its accessory rows stop at
ITEM_CH_RING_09_C, so the quest spec's reward choices cannot resolve
until the two rows stand in the tree.

They are later rows, staged behind the tomb switch (SRO_QINSHI_TOMB,
the switch the quests' own rows ride, default on) through the shared
later-items pass (later_items_import.py): each row is its pinned
v1.696 row byte for byte but its identity, which published_ids
allocates above every object row of the tree and the marker keeps, and
its placeholder name cell, which reads xxx. The English names are the
later client's own, merged into the name table by
cap110_items.merge_texts; the icons (item\\china\\acc\\ring_10.ddj,
item\\europe\\acc\\ring_10.ddj) ride the cap110 asset closure. A switch
off removes exactly what the marker records. The shard is this import's
own (itemdata_350000.txt, the tomb family's 350000 band beside
tomb_box_import's character and skill shards): one importer owns one
shard.

Nothing here pays a ring: the quest spec (baekryoung.go) names the
choices and the completion door grants the pick.

===========================================================================
"""
from content import later_items_import
from core.shard_switch import QINSHI_TOMB_FLAG

FLAG = QINSHI_TOMB_FLAG
MARKER = ".opensro-tomb-reward-items.json"
# The tomb family's item band: tomb_box_import owns the 350000
# character and skill shards, no other importer writes this file.
ITEM_SHARD = "itemdata_350000.txt"

# The two rings' type words, as the v1.696 rows author them (type
# columns 9..12): equipment, its accessory kind (5 Chinese, 12
# European, cap110_items.ACCESSORY_TYPES), the ring slot (3).
CH_RING_TYPE = ["3", "1", "5", "3"]
EU_RING_TYPE = ["3", "1", "12", "3"]

ITEMS = (
	("ITEM_CH_RING_10_C", CH_RING_TYPE),
	("ITEM_EU_RING_10_C", EU_RING_TYPE),
)

SPEC = later_items_import.ItemsImport(
	label="Qin-Shi tomb reward ring",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-tomb-reward-items-v1",
	limits=(
		"Baekryoung step 17's two reward rings (#6011): staged while SRO_QINSHI_TOMB is on.",
		"The quest spec names them as country-checked reward choices; no other feature pays them.",
	),
)


# ================
# add_tomb_reward_items
#
# The item pass the Alexandria builder runs with the later layers: stage
# the two rings, or (switch off) reap a previous import.
# ================
def add_tomb_reward_items(native, output, v1696_root=None):
	return later_items_import.add_items(SPEC, native, output, v1696_root)
