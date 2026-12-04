"""
===========================================================================

socket_stone_items_import.py - the socket stones (v1.696, #3911).

Port-only, not native. Off unless SRO_SOCKET_ALCHEMY is "1", "on" or
"true", the switch the socket alchemy slices read: this item import
first, the server socket rules and the client socket window after it.
Today it is a build-only switch (scripts/data/build-settings.json);
the server slice promotes it to the shard registry with its job-file
entries when the server starts reading it.

Socket alchemy (stones set into degree 11+ gear) is v1.696 content the
v1.150 client never had. The later client authors 54 socket stones,
ITEM_ETC_SOCKET_STONE_<kind>_<grade>, every one TID 3/3/11/8, each
carrying its kind label (SOCKET_STONE_<kind>_<grade>), its equipment
class (weapon or armor) and its 3-5 granted skills
(SKILL_ITEM_ETC_SOCKET_STONE_<kind>_<grade>_0N) as item params (the
pinned v1.696 Media.pk2 itemdata, ids 26593..40690, read on
2026-12-04). This import stages those rows through the shared
later-items pass (later_items_import.py): each row verbatim but its
marker-kept identity and its placeholder name cell, with the later
client's English name and its icon.

The granted skills are dormant codename strings here: nothing reads
them until the skill import and the server socket rules land. The
Alexandria accessory packages stay parked (PENDING_USE) until the
server slice gives the stones a use, so no build sells an inert stone
ahead of the rules. Their name keys (SN_ITEM_ETC_SOCKET_STONE_*) sit
in none of the later Media text tables, so an on-build against a tree
that lacks them in its own text tables stops at the shared pass's
name refusal rather than staging a nameless item. A switch off
removes exactly what the marker records.
The shard is this import's own (itemdata_370000.txt, free between the
Battle Arena 360000 band and the temple 380000 band): one importer
owns one shard.

===========================================================================
"""
from content import later_items_import

FLAG = "SRO_SOCKET_ALCHEMY"
MARKER = ".opensro-socket-stones.json"
# The socket band's item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_370000.txt"

# The stones' type: TID 3/3/11/8, the socket stones' group in the
# later client's itemdata.
STONE_TYPE = ["3", "3", "11", "8"]

# Every socket-stone row of the pinned v1.696 itemdata, in its order:
# the grade-E set (ids 26593..26606), the A-D ladders (36219..36246),
# grade F (38363..38368) and grade G (40670..40690).
STONES = (
	("ITEM_ETC_SOCKET_STONE_SP_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HWAN_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_DMRETURN_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_AR_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_CRITICAL_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ACTIONON_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_KB_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ACTIONON_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_CS_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HD_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_FW_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_CM_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_BL_G", STONE_TYPE),
)

SPEC = later_items_import.ItemsImport(
	label="socket stone",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=STONES,
	summary_format="opensro-socket-stones-v1",
	limits=(
		"The socket stones (#3911): inert items until the server socket rules and the client "
		"socket window land; their granted-skill params are dormant codenames.",
		"The Alexandria accessory packages stay parked (PENDING_USE) until the server slice "
		"gives the stones a use, so no build sells an inert stone ahead of the rules.",
	),
)


# ================
# add_socket_stone_items
#
# The item pass the variant builder runs with the item layers: stage
# the 54 stone rows, or (switch off) reap a previous import.
# Port-only, not native.
# ================
def add_socket_stone_items(native, output, v1696_root=None):
	return later_items_import.add_items(SPEC, native, output, v1696_root)
