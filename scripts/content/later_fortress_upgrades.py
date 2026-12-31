r"""
===========================================================================

later_fortress_upgrades.py - the upgrade levels of a later fortress's structures

A zone names the first level of its structure. The levels above it are
characters of their own, and siegestructupgradedata.txt names each one's
next: without those rows a holder's gate or stone stays at level 1. This
follows the source's table from the structures the area stands on, brings
the levels it reaches, and joins the rows of the structures v1.150 lacks.
The tables also name a level 5 that no version ships, Jangan's too; it
stays out as it does there.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
from content import alexandria_npcs as characters
from content import skytemple_import as sky
from content import variant_tables
from vsro import import_vsro_alexandria as tables

UPGRADE_TABLE = "siegestructupgradedata.txt"
# In service, the structure, its first level, then its targets.
CODE_COLUMN = 1
FIRST_TARGET_COLUMN = 3
# The cell that ends the targets.
NO_TARGET = "xxx"


# ================
# upgrade_levels
#
# The source's rows of every structure reached from the codes, by code.
# later: the source's characters; a target it does not ship is no level.
# ================
def upgrade_levels(read, codes, later):
	if not read.has(UPGRADE_TABLE):
		return {}
	by_code = {row[CODE_COLUMN]: row for row in tables.table_rows(read(UPGRADE_TABLE))
		if len(row) > FIRST_TARGET_COLUMN and row[0] == "1" and row[CODE_COLUMN] in later}
	reached, waiting = {}, list(codes)
	while waiting:
		code = waiting.pop()
		if code not in by_code or code in reached:
			continue
		reached[code] = by_code[code]
		waiting += [cell for cell in by_code[code][FIRST_TARGET_COLUMN:] if cell != NO_TARGET]
	return reached


# ================
# stage_upgrades
#
# The levels' rows for the structures this import brings (codes), joined
# to the table by codename. Returns how many it holds of them.
# ================
def stage_upgrades(variant, levels, codes):
	rows = [levels[code] for code in sorted(codes) if code in levels]
	if not rows:
		return 0
	game_path = variant_tables.text_path(UPGRADE_TABLE)
	raw = variant.read(game_path)
	published = {row[CODE_COLUMN] for row in tables.table_rows(raw) if len(row) > CODE_COLUMN}
	variant.write(game_path, characters.append_rows(raw, [row for row in rows if row[CODE_COLUMN] not in published]))
	return len(rows)


# ================
# remove_upgrades
#
# The off path: the rows of the structures this import brought.
# ================
def remove_upgrades(variant, codes):
	if codes:
		sky.keep_rows(variant, UPGRADE_TABLE, lambda row: len(row) <= CODE_COLUMN or row[CODE_COLUMN] not in codes)
