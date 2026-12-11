"""
===========================================================================

fellow_evolution.py - project later Fellow evolution potions onto v1.150 item types

The compact v1.150 item word has four bits for TypeID3 and two for TypeID2.
Keep the later reference codenames and authored params, but give these
items types the existing item body codecs can represent.

===========================================================================
"""
from content import alexandria_npcs as characters
from content import pet_rows
from cap110 import cap110_items as items
from content import later_tables

FLAG = "SRO_FELLOW_EVOLUTION"
# Later stable actions bypass direct item use. The v1.150 port sends
# through item use and checks the selected stable separately on the server.
CAN_USE = 24


def bases(chars):
	"""The source table names the ordinary species of each rebirth form."""
	return {row[characters.CODENAME_COLUMN]: row[4] for row in chars if len(row) > 4
		and pet_rows.is_evolution(row[characters.CODENAME_COLUMN])}

# ================
# evolution_items
#
# The two potions per tier that the later Mall offers. Their three item
# references come from the original row's descriptions. Preview copies
# and event copies are left to their own distribution rules.
# ================
def evolution_items(by_char, rows):
	# For a choice with a dedicated evolution form, preserve its look and
	# identity. The other choices keep the potion's authored destination.
	replacements = {by_char[row[items.SUMMONED_CHARACTER]]: row[items.CODENAME] for row in rows
		if len(row) > 119 and row[items.SUMMONED_CHARACTER] in by_char
		and row[items.SERVICE] == later_tables.SERVICE_ON
		and row[items.CODENAME].startswith("ITEM_PET2_SCROLL_")}
	converted = []
	for row in rows:
		if (len(row) <= 129 or row[items.SERVICE] != later_tables.SERVICE_ON
				or not row[items.CODENAME].startswith("ITEM_MALL_PET2_SYS_EVOLUTION")
				or row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] != ["3", "3", "16", "5"]):
			continue
		out = list(row)
		out[items.TYPE_FIRST:items.TYPE_FOURTH + 1] = ["3", "3", "15", "30"]
		out[CAN_USE] = str(int(out[CAN_USE]) | 1)
		for index in (119, 121, 123):
			character = out[index + 6]
			out[index] = replacements.get(character, out[index])
		converted.append(out)
	return converted
