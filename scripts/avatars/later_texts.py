"""
===========================================================================

later_texts.py - the later clients' text-table row layouts

One owner for how a later client's text row is shaped: the VSRO client
keeps each table in one file of 15 cells; the v1.696 client keeps a
short index of shard names under the table's own name and 17 cells,
with a numeric text id after the service cell and "0" in every cell it
has no translation for. Importers read later text through here and get
VSRO-layout rows back (read 2026-11-11 off SN_ITEM_MALL_AVATAR_M_TURKEY
in both clients: v1.696 cell i+1 is VSRO cell i).

===========================================================================
"""
from content import alexandria_npcs as text_tables

# The VSRO text layout: service, key, then 13 language cells; 8 is the
# English one the port reads, and the VSRO client repeats English in 6,
# 10, 12, 13 and 14 where it has no translation.
VSRO_TEXT_COLUMNS = 15
V1696_TEXT_COLUMNS = 17
V1696_ABSENT = "0"
# A v1.696 text row's first cell after its numeric text id: VSRO cell i
# is v1.696 cell i+1 from the service cell on.
V1696_AFTER_ID = 2
# The VSRO cell an absent translation leaves empty; every later one takes
# the English, as the VSRO client authors its own rows.
VSRO_EMPTY_CELL = 3


# ================
# later_text_rows
#
# The rows of one later text table, in the VSRO layout. A table the
# client does not ship contributes no rows (v1.696 has no
# textdata_new.txt).
# ================
def later_text_rows(source, name):
	return [vsro_text_row(row) for row in source.rows(name, optional=True)]


# ================
# vsro_text_row
#
# One text row in the VSRO layout. The id goes, the cells shift back,
# and an absent translation takes the English name, as the VSRO client
# authors its own rows. VSRO rows pass through unchanged.
# ================
def vsro_text_row(row):
	if len(row) != V1696_TEXT_COLUMNS or not row[1].strip().isdigit():
		return row
	cells = [row[0]] + row[V1696_AFTER_ID:V1696_AFTER_ID + VSRO_TEXT_COLUMNS - 1]
	english = cells[text_tables.TEXT_ENGLISH_COLUMN]
	for column in range(VSRO_EMPTY_CELL, VSRO_TEXT_COLUMNS):
		if cells[column] == V1696_ABSENT:
			cells[column] = "" if column == VSRO_EMPTY_CELL else english
	return cells
