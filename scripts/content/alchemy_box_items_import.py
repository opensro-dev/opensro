"""
===========================================================================

alchemy_box_items_import.py - the Alchemy box's later item and captions (port-only).

Port-only, not native. Off unless SRO_ALCHEMY_BOX is "1", "on" or
"true", the switch the server's dismantle tier and the client's
tabbed Alchemy box (#3915) read.

The v1.696 Alchemy box dismantles degree-12 equipment with an
Advanced Destroyer Rondo the v1.150 client never had:
ITEM_ETC_ARCHEMY_RONDO_04 (v1.696 itemdata 44094, TID 3/3/11/6, the
rondo family the Destroyer Rondo belongs to). Its help rows say the
rule: degree 11 and lower take the Destroyer Rondo, degree 12 and
higher take the advanced one (UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_
NEW_1/2, _RARE_RONDO). This import stages that one row through the
shared later-items pass (later_items_import.py): the pinned v1.696
row but its marker-kept identity and its placeholder name cell, with
the later client's own English name and its icon.

The box's words ride with it: the four tab labels, its buttons, slot
tips, help pages and the three refusal rows the window shows join
the tree's textuisystem in the later client's English (v1.696
textuisystem 4225-4266 and the rows it names), so a tree without the
box keeps none of them.

A switch off removes exactly what the marker records. The shard is
this import's own (itemdata_390000.txt): one importer owns one shard.

===========================================================================
"""
from content import later_items_import

FLAG = "SRO_ALCHEMY_BOX"
MARKER = ".opensro-alchemy-box-items.json"
# This import's own item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_390000.txt"

# The Advanced Destroyer Rondo's type: TID 3/3/11/6, the rondos.
RONDO_TYPE = ["3", "3", "11", "6"]

ITEMS = (
	("ITEM_ETC_ARCHEMY_RONDO_04", RONDO_TYPE),
)

# The box's captions in the later client's textuisystem: the tab
# labels, the action buttons and the dismantle alert's own buttons.
CAPTIONS = (
	"UIIT_CTL_ALCHEMYBOX_TAP_DISJOINTING",
	"UIIT_CTL_ALCHEMYBOX_TAP_DISMANTLING",
	"UIIT_CTL_ALCHEMYBOX_TAP_MANUFACTURING",
	"UIIT_CTL_ALCHEMYBOX_TAP_STRENGTHENING",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_DISJOINTING_SLOT",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_DISJOINTING_ALLSLOT",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_DISMANTLING",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_MANUFACTURING",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_STRENGTHENING",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_DISMANTLING_OK",
	"UIIT_CTL_ALCHEMYBOX_BUTTON_DISMANTLING_CANCEL",
	"UIIT_STT_ALCHEMYBOX_NOTICE_DISMANTLING",
	"UIIT_PAG_ALCHEMYBOX_TITLE_DISMANTLING",
	# The four help pages and each tab's state helps.
	"UIIT_STT_ALCHEMYBOX_HELP_DISJOINTING",
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING",
	"UIIT_STT_ALCHEMYBOX_HELP_MANUFACTURING",
	"UIIT_STT_ALCHEMYBOX_HELP_STRENGTHENING",
	"UIIT_STT_ALCHEMYBOX_HELP_DISJOINTING_1",
	"UIIT_STT_ALCHEMYBOX_HELP_DISJOINTING_2",
	"UIIT_STT_ALCHEMYBOX_HELP_DISJOINTING_3",
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_1",
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_2",
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_3",
	"UIIT_STT_ALCHEMYBOX_HELP_MANUFACTURING_1",
	"UIIT_STT_ALCHEMYBOX_HELP_MANUFACTURING_2",
	"UIIT_STT_ALCHEMYBOX_HELP_STRENGTHENING4",
	# The degree-12 dismantle helps and its Advanced Rondo count.
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_NEW_1",
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_NEW_2",
	"UIIT_STT_ALCHEMYBOX_HELP_DISMANTLING_RARE_RONDO",
	"UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_EQUIPMENT_SLOT_NEW",
	# The slot and button tips of the four tabs.
	"UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_MAIN_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_BYPRODUCT_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_SLOT_BUTTON",
	"UIIT_STT_ALCHEMYBOX_TIP_DISJOINTING_ALLSLOT_BUTTON",
	"UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_MAIN_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_EQUIPMENT_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_DISMANTLING_BUTTON",
	"UIIT_STT_ALCHEMYBOX_TIP_MANUFACTURING_MAIN_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_MANUFACTURING_ELEMENT_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_MANUFACTURING_BUTTON",
	"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_EQUIPMENT_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT",
	"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_BUTTON",
	"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT2",
	"UIIT_STT_ALCHEMYBOX_TIP_STRENGTHENING_ITEM_SLOT3",
	# The refusals the box's answers and slots show.
	"UIIT_MSG_ENCHANT_NOT_LOAD_INGREDIENT3",
	"UIIT_MSG_ENCHANT_LOAD_HIGH_RONDO_FIRST",
	"UIIT_MSG_ENCHANT_NOT_LOAD_MATERIAL",
	"UIIT_MSG_TC_ERROR_NOT_RONDO_HONOR_ITEM",
)

SPEC = later_items_import.ItemsImport(
	label="Alchemy box",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-alchemy-box-items-v1",
	limits=(
		"The Advanced Destroyer Rondo (#3915): dismantling degree-12 equipment "
		"consumes it while SRO_ALCHEMY_BOX is on; no shop lists it and nothing drops it.",
		"The box's captions carry the later client's English; other languages "
		"fall back the way every staged caption does.",
	),
	ui_symbols=CAPTIONS,
)


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""True only when SRO_ALCHEMY_BOX names an on value; unset is native."""
	if env is None:
		return later_items_import.flag_enabled(SPEC)
	return later_items_import.flag_enabled(SPEC, env)


# ================
# add_alchemy_box_items
#
# The item pass the Alexandria builder runs with the item layers:
# stage the Advanced Destroyer Rondo and the box's captions, or
# (switch off) reap a previous import.
# Port-only, not native.
# ================
def add_alchemy_box_items(native, output, v1696_root=None):
	return later_items_import.add_items(SPEC, native, output, v1696_root)
