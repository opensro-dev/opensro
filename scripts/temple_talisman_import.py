"""
===========================================================================

temple_talisman_import.py - the Forgotten World's talismans (#4898)

Native rows, not port-only: the v1.188 server's Forgotten World drops its
bosses' and treasure boxes' ITEM_TALISMAN_* members, so the items must
exist for the GOD rewards join (god_rewards.py) to name them. Off unless
SRO_CAP110_TEMPLE is "1", "on" or "true", the switch that already stages
the temple's population and joins its rewards.

The talismans are TypeID 3/3/12/5, a kind the v1.150 client never had,
so this stages their rows through the shared later-items pass
(later_items_import.py): each row is its pinned v1.696 row but its
marker-kept identity and its placeholder name cell, with the later
client's own English names, its shared description and its icon. The
v1.696 client's 32 rows are the VSRO 1.188 client's own rows (same
columns, same names, same texts); only the numeric id and the Korean name
cell differ, and neither is read here.

The layer runs before god_import: the rewards join reads the installed
items, so the talismans must stand in the tree when it runs, or their
four drop groups keep no member and every talisman rule waits. The
temple switch's cap-110 pairing is refused first, with god_import's own
error, before any archive is opened.

A switch off removes exactly what the marker records. The shard is this
import's own (itemdata_190005.txt, beside the mall's other port shards);
one importer owns one shard.

===========================================================================
"""
import god_import
import later_items_import

FLAG = "SRO_CAP110_TEMPLE"
MARKER = ".opensro-temple-talismans.json"
# The talisman band: no other importer writes this file.
ITEM_SHARD = "itemdata_190005.txt"

# The talisman type: TID 3/3/12/5, the kind the Forgotten World drops.
TALISMAN_TYPE = ["3", "3", "12", "5"]

# The 32 raw talismans, in the four themed sets of eight the drop groups
# keep (Togui, Flame, the two Shipwrecks). The v1.696 client's ids are
# 32944-32975.
ITEMS = (
	("ITEM_TALISMAN_TOGUI_RED_TEARS", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_WESTERN_SCRIPTURES", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_TOGUI_MASK", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_RED_TALISMAN", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_PUPPETS", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_KITCHEN_KNIFE", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_SPELL_PAPERS", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_ELDER_STAFF", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FIRE_FLOWER", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_HORNED_CATTLE", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FLAME_OF_OBLIVION", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FLAME_PAPERS", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_HEARTHSTONE_FLAME", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_ENCHANTRESS_NECKLACE", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_HONGHAEAH_ARMOR", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FIRE_DRAGON_SWORD", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_SILVER_PENDANT", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_COBALT_EMERALD", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_LOGBOOK", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_LOVE_LETTER", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_PORTRAIT_WOMAN", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_JEWELRY_BOX", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_DIAMOND_WATCHES", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_MERMAID_TEARS", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_BROKEN_KEY", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_LARGE_TONGS", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_PHANTOM_HALF", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_EVIL_HEART", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_REVENGEFUL_SPIRIT_BEADS", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_HOOK_HAND", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_COMMANDER_PATCH", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_SERENITY_TEARS", TALISMAN_TYPE),
)

SPEC = later_items_import.ItemsImport(
	label="Forgotten World talisman",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-temple-talismans-v1",
	limits=(
		"The Forgotten World's 32 talismans (#4898): dropped by the temple's bosses "
		"and treasure boxes through the GOD rewards join while SRO_CAP110_TEMPLE is on.",
		"Registering one in the Collection Book is not built yet (#4898 slice 2), so "
		"using a talisman is refused: the items exist to be dropped, not used.",
	),
)


# ================
# add_temple_talismans
#
# The item pass the Alexandria builder runs before the GOD layer: stage
# the 32 talisman rows, or (switch off) reap a previous import. On, it
# refuses the temple switch without its cap-110 pairing the way the GOD
# layer does, before any archive is read.
# ================
def add_temple_talismans(native, output, v1696_root=None):
	if later_items_import.flag_enabled(SPEC):
		god_import.require_temple_pairing()
	return later_items_import.add_items(SPEC, native, output, v1696_root)
