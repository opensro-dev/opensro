"""
===========================================================================

mall_tables.py - the four Item Mall tables, as the mall imports write them

refpackageitem, refscrapofpackageitem, refpricepolicyofitem and
refshopgoods name a package in one column each; a mall import appends
rows to all four and a rebuild strips them again by package code. The
avatar import (mall_avatar_import.py) and the later mall goods
(later_mall_goods.py) both list a later-client package through
copy_later_package, so the layout conversion lives in one place.

===========================================================================
"""
from cap110 import cap110_items as items
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import shop_layout
from content import variant_tables

# Package, scrap, price and goods tables with the column holding the package code.
MALL_TABLES = (
	("refpackageitem.txt", 3), ("refscrapofpackageitem.txt", 2),
	("refpricepolicyofitem.txt", 2), ("refshopgoods.txt", 3),
)
# The source cell native mall rows carry.
NATIVE_SOURCE = "11"
# refpricepolicyofitem's payment cell for silk.
SILK_CURRENCY = "2"
PACKAGE_FLAG_COLUMN = 4
# The later price table's amount column; v1.150's sits one to the left.
MALL_PRICE_AMOUNT = 5
# A goods row's slot is one byte on the wire (mallcatalog.go MallAddress.Slot).
MALL_SLOTS = 256
# Every mall row's source cell, after its service cell.
ROW_SOURCE = 1
# The four tables' columns the imports read: a goods row's tab, package
# and slot; a package row's identity and code; a scrap row's package
# and item; a price row's package and currency (one layout in both
# clients), and the native price row's amount, one left of the later.
GOODS_TAB, GOODS_PACKAGE, GOODS_SLOT = 2, 3, 4
PACKAGE_ID, PACKAGE_CODE = 2, 3
SCRAP_PACKAGE, SCRAP_ITEM = 2, 3
PRICE_PACKAGE, PRICE_CURRENCY = 2, 3
NATIVE_PRICE_AMOUNT = MALL_PRICE_AMOUNT - 1
# The narrowest later package, scrap and goods rows a listing reads.
PACKAGE_WIDTH, SCRAP_WIDTH, GOODS_WIDTH = 9, 20, 5
# A row's closing (param, description) pairs, every one unused here.
PARAM_PAIRS = 4
# A refshoptab row's identity, code and group columns.
TAB_ID, TAB_CODE, TAB_GROUP = 2, 3, 4
# The shop-tab table a listing adds rows to and a rebuild strips again.
SHOP_TAB_TABLE = "refshoptab.txt"


# ================
# in_packages
#
# Whether one mall table row belongs to these packages, by the table's
# package-code column (MALL_TABLES).
# ================
def in_packages(fields, column, packages):
	return len(fields) > column and fields[column] in packages


# ================
# strip_mall
#
# Drops the rows a previous run added to the four mall tables, by package
# code, leaving every other line (including comments) untouched.
# ================
def strip_mall(variant, packages):
	if not packages:
		return
	for name, column in MALL_TABLES:
		game_path = variant_tables.text_path(name)
		# A table the variant never wrote is the native one: it holds no import's rows.
		if variant.laid_file(game_path) is None:
			continue
		lines = tables.decode_table(variant.read(game_path)).splitlines()
		kept = [line for line in lines if not in_packages(line.split(variant_tables.CELL), column, packages)]
		if len(kept) != len(lines):
			variant.write(game_path, variant_tables.UTF16_MARK + ("\r\n".join(kept) + "\r\n").encode("utf-16-le"))


# ================
# strip_tabs
#
# Drops the refshoptab rows a previous run added, by tab code.
# ================
def strip_tabs(variant, codes):
	game_path = variant_tables.text_path(SHOP_TAB_TABLE)
	if not codes or variant.laid_file(game_path) is None:
		return
	lines = tables.records(tables.decode_table(variant.read(game_path)))
	kept = [line for line in lines if not (len(line.split("\t")) > TAB_CODE and line.split("\t")[TAB_CODE] in codes)]
	if len(kept) != len(lines):
		variant.write(game_path, variant_tables.UTF16_MARK + ("\r\n".join(kept) + "\r\n").encode("utf-16-le"))


# ================
# strip_listing
#
# The mall rows, shop tabs and tab labels a previous build listed (its
# marker's "mall" record).
# ================
def strip_listing(variant, mall, ui_table):
	strip_mall(variant, set(mall.get("packages", [])))
	strip_tabs(variant, set(mall.get("tabs", [])))
	variant_tables.strip_records(variant, ui_table, set(mall.get("tabLabels", [])))


# ================
# without_packages
#
# The mall tables without the rows of these packages, by each table's
# package-code column. A later source's rows from a previous build are
# read through this before an earlier source allocates past them.
# ================
def without_packages(current, packages):
	if not packages:
		return current
	return {
		name: [row for row in current[name] if not in_packages(row, column, packages)]
		for name, column in MALL_TABLES
	}


# ================
# LaterPackage / copy_later_package
#
# One later-client mall package carried into the native layout: its
# package row (source cell native, the later flag cleared), its scraps,
# its prices (the later price table carries one extra column before the
# amount, dropped; silk, when given, replaces the silk amount) and one
# goods row at the given tab and slot. The avatar import and the later
# mall goods (later_mall_goods.py) both list a package through here.
# ================
class LaterPackage:
	def __init__(self, package_row, prices, tab, slot, silk=None, package_id=None):
		self.package_row, self.prices, self.tab, self.slot = package_row, prices, tab, slot
		self.silk, self.package_id = silk, package_id


# ================
# goods_row
#
# A refshopgoods row listing package in tab at slot.
# ================
def goods_row(tab, package, slot):
	return ["1", NATIVE_SOURCE, tab, package, str(slot)] + ["-1", items.UNUSED] * PARAM_PAIRS


# ================
# in_service
#
# Whether a later table row is in service and at least width cells wide.
# ================
def in_service(row, width):
	return bool(row) and row[0] == later_tables.SERVICE_ON and len(row) >= width


# ================
# package_ids
#
# The package identities a set of mall tables holds.
# ================
def package_ids(current):
	return {int(row[PACKAGE_ID]) for row in current["refpackageitem.txt"]
		if len(row) > PACKAGE_ID and row[PACKAGE_ID].isdigit()}


# ================
# carried_tab_row
#
# The later client's refshoptab row for tab, as an import carries it
# over (the avatar import's attachment tab, the later goods' Devil's
# Spirit tabs): its group, label and identity, the identity moved past
# the tree's when it is taken. Appended last, it shifts no other tab's
# index (mallcatalog.go numbers tabs by row order within a shop).
# Refused when the later client has no such tab either.
# ================
def carried_tab_row(current, later, tab):
	authored = [row for row in later if in_service(row, TAB_CODE + 1) and row[TAB_CODE] == tab]
	if not authored:
		raise ValueError(f"the later client has no {tab} tab to carry over")
	row = list(authored[0])
	row[ROW_SOURCE] = NATIVE_SOURCE
	taken = {int(cells[TAB_ID]) for cells in current if len(cells) > TAB_ID and cells[TAB_ID].isdigit()}
	identity = int(row[TAB_ID])
	while identity in taken:
		identity += 1
	row[TAB_ID] = str(identity)
	return row


# ================
# converted_price
#
# A later refpricepolicyofitem row in v1.150's layout (shop_layout's
# column map, PreviousCost dropped) with the native source id. silk,
# when given, replaces a silk row's amount.
# ================
def converted_price(price, silk=None):
	converted = shop_layout.native_row("refpricepolicyofitem.txt", price)
	converted[ROW_SOURCE] = NATIVE_SOURCE
	if silk is not None and converted[PRICE_CURRENCY] == SILK_CURRENCY:
		converted[NATIVE_PRICE_AMOUNT] = silk
	return converted


def copy_later_package(rows, later, listing):
	package = listing.package_row[PACKAGE_CODE]
	package_cells = list(listing.package_row)
	package_cells[ROW_SOURCE], package_cells[PACKAGE_FLAG_COLUMN] = NATIVE_SOURCE, "0"
	if listing.package_id is not None:
		package_cells[PACKAGE_ID] = str(listing.package_id)
	rows["refpackageitem.txt"].append(package_cells)
	for scrap in later["refscrapofpackageitem.txt"]:
		if in_service(scrap, SCRAP_WIDTH) and scrap[SCRAP_PACKAGE] == package:
			rows["refscrapofpackageitem.txt"].append(scrap[:ROW_SOURCE] + [NATIVE_SOURCE] + scrap[ROW_SOURCE + 1:])
	for price in listing.prices:
		rows["refpricepolicyofitem.txt"].append(converted_price(price, listing.silk))
	rows["refshopgoods.txt"].append(goods_row(listing.tab, package, listing.slot))
