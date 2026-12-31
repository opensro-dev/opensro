r"""
===========================================================================

later_fortress_shop.py - what a later fortress's combat assistant sells

A holder buys the scrolls that call fortress guards from the assistant it
hired. v1.150 ships a store for every fortress (refshop.txt,
STORE_<letters>_BATTLEAIDE) and every guard item with its package, price
and texts, but opens and stocks Jangan's store alone: the others showed an
empty window.

The rows that open a store are Jangan's with the fortress's letters. Their
ids keep the distance the two stores have, which are the ids v1.150 left
free and v1.696 filled (846 for Hotan's group, 849 for the Bandits'). What
the store sells comes from the source: v1.188 lists the Bandits' goods too,
though it forgot the rows that open their store.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
from content import alexandria_npcs as characters
from content import shop_layout
from content import skytemple_import as sky
from content import variant_tables
from vsro import import_vsro_alexandria as tables

STORE_TABLE = "refshop.txt"
GOODS_TABLE = "refshopgoods.txt"
PACKAGE_TABLE = "refpackageitem.txt"
# The rows that open a store. The assistant's codename is in the first.
GROUP_TABLE = "refshopgroup.txt"
OPENING_TABLES = (GROUP_TABLE, "refmappingshopgroup.txt", "refmappingshopwithtab.txt", "refshoptabgroup.txt", "refshoptab.txt")
NUMBERED_TABLES = {GROUP_TABLE, "refshoptabgroup.txt", "refshoptab.txt"}
ID_COLUMN = 2
CODE_COLUMN = 3
GROUP_NPC_COLUMN = 4
GOODS_TAB_COLUMN = 2
GOODS_PACKAGE_COLUMN = 3

ASSISTANT = "_FORTRESS_BATTLEAIDE"
MODEL_LETTERS = "JA"


# ================
# store_code
# ================
def store_code(letters):
	return f"STORE_{letters}_BATTLEAIDE"


# ================
# fortress_letters
#
# The two letters the tables name the fortress by (INS_FORT_HT: HT).
# ================
def fortress_letters(spec):
	return spec.world.rsplit("_", 1)[1]


# ================
# opening_rows
#
# One table's rows for the fortress, after Jangan's in the same table.
# distance: how far the fortress's store id is from Jangan's.
# ================
def opening_rows(name, rows, letters, assistant, distance):
	model, wanted = store_code(MODEL_LETTERS), store_code(letters)
	made = []
	for row in rows:
		if not any(model in cell for cell in row):
			continue
		row = [cell.replace(model, wanted) for cell in row]
		if name in NUMBERED_TABLES:
			row[ID_COLUMN] = str(int(row[ID_COLUMN]) + distance)
		if name == GROUP_TABLE:
			row[GROUP_NPC_COLUMN] = assistant
		made.append(row)
	return made


# ================
# goods_rows
#
# What the source sells on the store's tab. A package v1.150 lacks is
# refused by name: every guard scroll is one of its own.
# ================
def goods_rows(spec, read, letters, packages):
	tab = f"{store_code(letters)}_TAB1"
	rows = [shop_layout.native_row(GOODS_TABLE, row) for row in read.rows(GOODS_TABLE)
		if len(row) > GOODS_PACKAGE_COLUMN and row[0] == "1" and row[GOODS_TAB_COLUMN] == tab]
	for row in rows:
		if row[GOODS_PACKAGE_COLUMN] not in packages:
			raise ValueError(f"{spec.source_label} {GOODS_TABLE} sells {row[GOODS_PACKAGE_COLUMN]}, which has no shipped package")
	return rows


# ================
# stage_shop
#
# Opens and stocks the assistant's store. Returns how many goods it sells,
# 0 for a fortress without an assistant or a source that sells nothing.
# ================
def stage_shop(spec, variant, read):
	assistant = next((code for code in spec.staff_codes if ASSISTANT in code), None)
	if assistant is None or not read.has(GOODS_TABLE):
		return 0
	shipped = {name: tables.table_rows(variant.read(variant_tables.text_path(name)))
		for name in (STORE_TABLE, PACKAGE_TABLE, GOODS_TABLE, *OPENING_TABLES)}
	letters = fortress_letters(spec)
	goods = goods_rows(spec, read, letters, {row[CODE_COLUMN] for row in shipped[PACKAGE_TABLE] if len(row) > CODE_COLUMN})
	if not goods:
		return 0
	stores = {row[CODE_COLUMN]: int(row[ID_COLUMN]) for row in shipped[STORE_TABLE] if len(row) > CODE_COLUMN}
	distance = stores[store_code(letters)] - stores[store_code(MODEL_LETTERS)]
	added = {name: opening_rows(name, shipped[name], letters, assistant, distance) for name in OPENING_TABLES}
	kind = characters.common_value(shipped[GOODS_TABLE], 1)
	added[GOODS_TABLE] = [characters.with_kind(row, kind) for row in goods]
	remove_shop(spec, variant, True)
	for name, rows in added.items():
		append_free(variant, name, rows)
	return len(goods)


# ================
# append_free
#
# Rows whose id another row already holds are refused.
# ================
def append_free(variant, name, rows):
	game_path = variant_tables.text_path(name)
	raw = variant.read(game_path)
	if name in NUMBERED_TABLES:
		taken = {row[ID_COLUMN] for row in tables.table_rows(raw) if len(row) > ID_COLUMN}
		clash = sorted(row[ID_COLUMN] for row in rows if row[ID_COLUMN] in taken)
		if clash:
			raise ValueError(f"{name} already holds the ids {clash} of the fortress's store")
	variant.write(game_path, characters.append_rows(raw, rows))


# ================
# remove_shop
#
# The off path: every row that opens or stocks the fortress's store. The
# store itself is v1.150's own row and stays.
# ================
def remove_shop(spec, variant, owned):
	if not owned:
		return
	store = store_code(fortress_letters(spec))
	for name in (*OPENING_TABLES, GOODS_TABLE):
		sky.keep_rows(variant, name, lambda row: not any(store in cell for cell in row))
