"""
===========================================================================

cap110_quest_layers.py - the Blue Berserk and temple quest imports, in order

Port-only, not native. build_alexandria_variant calls add_quest_layers once,
after the later sources' layers and before the city services. Each import
below follows its own switch (SRO_CAP110_ITEMS, SRO_CAP110_QUESTS and the
max level at its own band, #5013; the Collection Book quests follow
SRO_CAP110_TEMPLE) and does nothing when that switch is off; this file
only owns the order and the manifest keys.

The temple layer's prior ownership is reaped first, before the four Blue
Berserk imports, and the temple import itself still runs last: both layers
import the Alexandria governor's conversation opener
(SN_NPC_SD_M_AREA_SENMUTE_QS), and a table merge owns a symbol only while
the tree lacks its English. A temple line still standing when
cap110_quest_tables runs would be left unowned there, and the temple layer's
own reap would then remove the line the tables now need; reaping first lets
whichever layer is on take the line.

===========================================================================
"""


# ================
# add_quest_layers
#
# The quest items come first (the scrolls and the quest tables name them),
# then the scrolls, the monsters the quests spawn, the quests' own rows and,
# last, the four Collection Book theme-reward quests: their givers are the
# Alexandria NPCs and their rewards the cap-110 weapons the earlier layers
# stage.
# Returns the manifest entries, one per import.
# ================
def add_quest_layers(vsro_root, native, out):
	from cap110.cap110_quest_items import add_quest_items
	from cap110.cap110_blue_berserk import add_blue_berserk
	from cap110.cap110_quest_monsters import add_quest_monsters
	from cap110.cap110_quest_tables import add_quest_tables
	from content.temple_quest_tables import add_temple_quest_tables, remove_temple_quest_tables
	from content.tomb_quest_tables import add_tomb_quest_tables
	from content.pharaoh_temple_quest_items_import import add_pharaoh_temple_quest_items
	from content.pharaoh_temple_quest_tables import add_pharaoh_quest_tables

	# Before the tables below, never after: see this file's banner.
	remove_temple_quest_tables(native, out)
	return {
		"questItems": add_quest_items(vsro_root, native, out),
		"blueBerserk": add_blue_berserk(vsro_root, native, out),
		"questMonsters": add_quest_monsters(vsro_root, native, out),
		"questTables": add_quest_tables(vsro_root, native, out),
		"templeQuests": add_temple_quest_tables(vsro_root, native, out),
		# The Egypt temple repeatables (#5994): the collect quests' nine
		# proof items first, then their client rows and strings.
		"pharaohQuestItems": add_pharaoh_temple_quest_items(native, out),
		"pharaohQuests": add_pharaoh_quest_tables(vsro_root, native, out),
		# Last: the tomb instance quests share no text symbol with the
		# layers above, and their rows stand or fall with the tomb switch
		# alone (#5734).
		"tombQuests": add_tomb_quest_tables(vsro_root, native, out),
	}
