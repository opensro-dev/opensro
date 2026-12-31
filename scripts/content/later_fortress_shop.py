r"""
===========================================================================

later_fortress_shop.py - what a later fortress's staff sells

Two of a fortress's people keep a store: the clerk in its town (hammers,
repair kits, building manuals, bombs) and the combat assistant a holder hires
(the scrolls that call fortress guards). v1.150 ships a store for every
fortress (refshop.txt) and every item with its package, price and texts, but
opens and stocks Jangan's stores alone: the others showed an empty window.

The rows that open a store are Jangan's with the other store's name. Their
ids keep the distance the two stores have, which are the ids v1.150 left
free and v1.696 filled (846 for Hotan's assistant, 849 for the Bandits').

An assistant sells what the source lists: each fortress has its own guards.
v1.188 lists the Bandits' goods too, though it forgot the rows that open
their store. A clerk sells what Jangan's does: v1.188's clerks all sell the
same, but it no longer sells the hammers v1.150 does.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
from dataclasses import dataclass

from content import alexandria_npcs as characters
from content import shop_layout
from content import skytemple_import as sky
from content import variant_tables
from vsro import import_vsro_alexandria as tables

STORE_TABLE = "refshop.txt"
GOODS_TABLE = "refshopgoods.txt"
PACKAGE_TABLE = "refpackageitem.txt"
# The rows that open a store. The keeper's codename is in the first.
GROUP_TABLE = "refshopgroup.txt"
OPENING_TABLES = (GROUP_TABLE, "refmappingshopgroup.txt", "refmappingshopwithtab.txt", "refshoptabgroup.txt", "refshoptab.txt")
NUMBERED_TABLES = {GROUP_TABLE, "refshoptabgroup.txt", "refshoptab.txt"}
ID_COLUMN = 2
CODE_COLUMN = 3
GROUP_NPC_COLUMN = 4
GOODS_TAB_COLUMN = 2
GOODS_PACKAGE_COLUMN = 3

ASSISTANT = "_FORTRESS_BATTLEAIDE"
CLERK = "_FORTRESS_OFFICIAL"
MODEL_ASSISTANT_STORE = "STORE_JA_BATTLEAIDE"
MODEL_CLERK_STORE = "STORE_CH_OFFICIAL"


# ================
# Store
#
# One store to open: who keeps it, the shipped store it is modelled on, and
# whether its goods are the source's or the model's.
# ================
@dataclass(frozen=True)
class Store:
	keeper: str
	code: str
	model: str
	source_goods: bool


# ================
# fortress_stores
#
# The stores of the staff the spec stands. The tables name an assistant's
# store by its fortress (INS_FORT_HT: HT), a clerk's by its people
# (NPC_KT_FORTRESS_OFFICIAL: KT). A clerk who keeps the model is Jangan's.
# ================
def fortress_stores(spec):
	stores = []
	for code in spec.staff_codes:
		if ASSISTANT in code:
			stores.append(Store(code, f"STORE_{spec.world.rsplit('_', 1)[1]}_BATTLEAIDE", MODEL_ASSISTANT_STORE, True))
		if code.endswith(CLERK):
			stores.append(Store(code, f"STORE_{code.split('_')[1]}_OFFICIAL", MODEL_CLERK_STORE, False))
	return [store for store in stores if store.code != store.model]


# ================
# opening_rows
#
# One table's rows for the store, after its model's in the same table.
# distance: how far the store's id is from the model's.
# ================
def opening_rows(name, rows, store, distance):
	made = []
	for row in rows:
		if not any(store.model in cell for cell in row):
			continue
		row = [cell.replace(store.model, store.code) for cell in row]
		if name in NUMBERED_TABLES:
			row[ID_COLUMN] = str(int(row[ID_COLUMN]) + distance)
		if name == GROUP_TABLE:
			row[GROUP_NPC_COLUMN] = store.keeper
		made.append(row)
	return made


# ================
# source_goods
#
# What the source sells on the store's tab. A package v1.150 lacks is
# refused by name: every guard scroll is one of its own.
# ================
def source_goods(spec, read, store, packages):
	if not read.has(GOODS_TABLE):
		return []
	rows = [shop_layout.native_row(GOODS_TABLE, row) for row in read.rows(GOODS_TABLE)
		if len(row) > GOODS_PACKAGE_COLUMN and row[0] == "1" and row[GOODS_TAB_COLUMN] == f"{store.code}_TAB1"]
	for row in rows:
		if row[GOODS_PACKAGE_COLUMN] not in packages:
			raise ValueError(f"{spec.source_label} {GOODS_TABLE} sells {row[GOODS_PACKAGE_COLUMN]}, which has no shipped package")
	return rows


# ================
# stage_shop
#
# Opens and stocks the staff's stores. Returns how many goods they sell.
# ================
def stage_shop(spec, variant, read):
	remove_shop(spec, variant, True)
	return sum(stage_store(spec, variant, read, store) for store in fortress_stores(spec))


# ================
# stage_store
#
# One store; a store without goods stays closed.
# ================
def stage_store(spec, variant, read, store):
	shipped = {name: tables.table_rows(variant.read(variant_tables.text_path(name)))
		for name in (STORE_TABLE, PACKAGE_TABLE, GOODS_TABLE, *OPENING_TABLES)}
	stores = {row[CODE_COLUMN]: int(row[ID_COLUMN]) for row in shipped[STORE_TABLE] if len(row) > CODE_COLUMN}
	distance = stores[store.code] - stores[store.model]
	if store.source_goods:
		goods = source_goods(spec, read, store, {row[CODE_COLUMN] for row in shipped[PACKAGE_TABLE] if len(row) > CODE_COLUMN})
	else:
		goods = opening_rows(GOODS_TABLE, shipped[GOODS_TABLE], store, distance)
	if not goods:
		return 0
	added = {name: opening_rows(name, shipped[name], store, distance) for name in OPENING_TABLES}
	kind = characters.common_value(shipped[GOODS_TABLE], 1)
	added[GOODS_TABLE] = [characters.with_kind(row, kind) for row in goods]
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
# The off path: every row that opens or stocks the staff's stores. The
# stores themselves are v1.150's own rows and stay.
# ================
def remove_shop(spec, variant, owned):
	if not owned:
		return
	codes = [store.code for store in fortress_stores(spec)]
	for name in (*OPENING_TABLES, GOODS_TABLE):
		sky.keep_rows(variant, name, lambda row: not any(code in cell for code in codes for cell in row))
