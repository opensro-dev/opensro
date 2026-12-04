"""
===========================================================================

alexandria_npc_services.py - optional city shop dependencies

Port-only, not native. Called only by the Alexandria variant builder.
Native rows win. Missing item packages are reported, never partly granted.
===========================================================================
"""
from collections import defaultdict

from content import alexandria_npcs as npcs
from content import alexandria_shop_d10 as d10
from content import alexandria_shop_d11 as d11
from content import honor_shops
from content import alexandria_shop_supplies as supplies
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import shop_layout
from content import variant_tables
from core import game_tree

SHOP_TABLES = (
	"refshopgroup.txt", "refmappingshopgroup.txt", "refshop.txt",
	"refmappingshopwithtab.txt", "refshoptabgroup.txt", "refshoptab.txt",
	"refshopgoods.txt", "refpackageitem.txt", "refscrapofpackageitem.txt",
	"refpricepolicyofitem.txt", "refconditiontosellpackageitem.txt", "refrewardpolicytosellpackageitem.txt"
)
IDENTITY_TABLES = {"refshopgroup.txt", "refshop.txt", "refshoptabgroup.txt", "refshoptab.txt", "refpackageitem.txt"}
RESTORED_STORE_NPCS = {"NPC_SD_M_AREA_ACCESSORY", "NPC_SD_T_AREA_ACCESSORY"}
GOODS_TAB = 2
GOODS_SLOT = 4
# Items the port has no use for yet, by code prefix, with the issue that
# brings the use: a package of nothing else waits instead of selling a
# dead item. The socket stones stay parked even though their item import
# landed (#3911): what un-parks them is the server slice that gives them
# a use (make/insert/remove rules, promotion to the shard registry), so
# no build sells an inert stone ahead of the rules.
PENDING_USE = {"ITEM_ETC_SOCKET_STONE_": "#3911 socket alchemy"}


# ================
# unique_slots
#
# The later tables place two packages in one slot of a tab (for example
# STORE_SD_ACCESSORY_EU_TAB3 slot 11). The v1.150 shop window shows one
# package per slot, so a second package would silently hide the first.
# The first row keeps its slot; a later one moves to the tab's lowest
# free slot, or is dropped and reported when the tab is full. #1745.
# ================
def unique_slots(goods):
	used = defaultdict(set)
	for row in goods:
		used[row[GOODS_TAB]].add(row[GOODS_SLOT])
	kept, seen, moved, dropped = [], defaultdict(set), [], []
	for row in goods:
		tab, slot = row[GOODS_TAB], row[GOODS_SLOT]
		if slot in seen[tab]:
			free = d10.lowest_free_slot(used[tab])
			if free is None:
				dropped.append(f"{tab}:{slot}:{row[3]}")
				continue
			moved.append(f"{tab}:{slot}->{free}:{row[3]}")
			row = [*row[:GOODS_SLOT], free, *row[GOODS_SLOT + 1:]]
			used[tab].add(free)
			slot = free
		seen[tab].add(slot)
		kept.append(row)
	return kept, {"moved": moved, "dropped": dropped}


# ================
# merge_shops
# ================
def merge_shops(native, later, item_codes, npc_codes):
	base = {name: tables.table_rows(raw) for name, raw in native.items()}
	# Every later row takes v1.150's layout first, every column accounted
	# for (shop_layout.native_row), so no rule below reads a shifted cell.
	source = {name: [shop_layout.native_row(name, r) for r in tables.table_rows(raw) if r] for name, raw in later.items()}
	# A price the v1.150 client holds no slot for (a coin or Arena Coin
	# device) is another way to pay, not the price: the package keeps its
	# client-held alternatives, and the dropped ones are reported.
	unpayable = defaultdict(list)
	for row in source["refpricepolicyofitem.txt"]:
		if row[0] == "1" and not shop_layout.client_payment_device(row):
			unpayable[row[2]].append(row[3])
	source["refpricepolicyofitem.txt"] = [r for r in source["refpricepolicyofitem.txt"] if shop_layout.client_payment_device(r)]
	selected = {name: [] for name in SHOP_TABLES}
	groups = {r[3] for r in source["refshopgroup.txt"] if len(r) >= 5 and r[0] == "1" and r[4] in npc_codes}
	selected["refshopgroup.txt"] = [r for r in source["refshopgroup.txt"] if len(r) >= 5 and r[3] in groups]
	selected["refmappingshopgroup.txt"] = [r for r in source["refmappingshopgroup.txt"] if len(r) >= 4 and r[2] in groups]
	stores = {r[3] for r in selected["refmappingshopgroup.txt"]}
	selected["refshop.txt"] = [r for r in source["refshop.txt"] if len(r) >= 4 and r[3] in stores]
	selected["refmappingshopwithtab.txt"] = [r for r in source["refmappingshopwithtab.txt"] if len(r) >= 4 and r[2] in stores]
	tab_groups = {r[3] for r in selected["refmappingshopwithtab.txt"]}
	selected["refshoptabgroup.txt"] = [r for r in source["refshoptabgroup.txt"] if len(r) >= 5 and r[3] in tab_groups]
	selected["refshoptab.txt"] = [r for r in source["refshoptab.txt"] if len(r) >= 6 and r[4] in tab_groups]
	# Existing stores keep their complete native merchandise and layout.
	native_tabs = {r[3] for r in base["refshoptab.txt"] if len(r) >= 6}
	tabs = {r[3] for r in selected["refshoptab.txt"]} - native_tabs
	goods = [r for r in source["refshopgoods.txt"] if len(r) >= 5 and r[0] == "1" and r[2] in tabs]
	scraps = defaultdict(list)
	for row in source["refscrapofpackageitem.txt"]:
		if len(row) >= 20 and row[0] == "1":
			scraps[row[2]].append(row)
	packages = {r[3] for r in goods}
	missing = {code: sorted({r[3] for r in scraps[code]} - item_codes) for code in packages}
	pending = {code: reason for code in packages for prefix, reason in PENDING_USE.items()
		if scraps[code] and all(r[3].startswith(prefix) for r in scraps[code])}
	allowed = {code for code in packages if scraps[code] and not missing[code] and code not in pending}
	native_packages = {r[3] for r in base["refpackageitem.txt"] if len(r) > 3}
	selected["refshopgoods.txt"], slots = unique_slots([r for r in goods if r[3] in allowed])
	for name in ("refpackageitem.txt", "refscrapofpackageitem.txt", "refpricepolicyofitem.txt", "refconditiontosellpackageitem.txt", "refrewardpolicytosellpackageitem.txt"):
		selected[name] = [r for r in source[name] if len(r) > 3 and r[0] == "1" and (r[3] if name == "refpackageitem.txt" else r[2]) in allowed - native_packages]
	merged, counts = {}, {}
	for name in SHOP_TABLES:
		rows = base[name]
		kind = npcs.common_value(rows, 1) if rows else "11"
		if name in IDENTITY_TABLES:
			known = {r[3] for r in rows if len(r) > 3}
			occupied = {int(r[2]) for r in rows if len(r) > 3}
			next_id = max(occupied | {int(r[2]) for r in selected[name]}, default=0) + 1
		else:
			known = {tuple(r[2:]) for r in rows}
		added = []
		for row in selected[name]:
			key = row[3] if name in IDENTITY_TABLES else tuple(row[2:])
			if key in known:
				continue
			converted = npcs.with_kind(row, kind)
			if name in IDENTITY_TABLES:
				if int(converted[2]) in occupied:
					converted[2] = str(next_id)
					next_id += 1
				occupied.add(int(converted[2]))
			known.add(key)
			added.append(converted)
		merged[name] = npcs.append_rows(native[name], added)
		counts[name] = len(added)
	return merged, {
		"added": counts, "deferredPackages": {k: v for k, v in sorted(missing.items()) if v}, "packages": len(allowed), "goodsSlots": slots,
		"pendingUse": dict(sorted(pending.items())),
		"unpayablePrices": {code: sorted(devices) for code, devices in sorted(unpayable.items()) if code in packages},
	}


# ================
# add_services
#
# port_stock (#2846; build_alexandria_variant's
# SRO_ALEXANDRIA_PORT_STOCK) asks the three shop passes for the port's
# own degree stock; without it they stock each store with the goods
# one official source had active.
#
# Every town's honor store then takes the official layout (#3548);
# honor_goods (SRO_HONOR_GOODS, port-only) adds the rest of the line
# honor_items.py derived.
# ================
def add_services(vsro_root, native, output, port_stock=False, honor_goods=False):
	with game_tree.variant_tree(native, output) as variant:
		return stage_services(vsro_root, variant, port_stock, honor_goods)


# ================
# stage_services
#
# Each pass merges into the shop tables the one before it left, read
# back through the tree.
# ================
def stage_services(vsro_root, variant, port_stock, honor_goods):
	tree = later_tables.Archive.game(variant)
	codes = {r[2] for r in tree.rows("characterdata.txt", width=6) if len(r) > 5 and r[2] in RESTORED_STORE_NPCS}
	items = {r[2] for r in tree.rows("itemdata.txt", width=3) if len(r) > 2 and r[0] == "1"}
	with later_tables.Archive.open(vsro_root) as source:
		later = {name: source.file(name) for name in SHOP_TABLES}
	merged, summary = merge_shops(shop_tables(variant, SHOP_TABLES), later, items, codes)
	write_tables(variant, merged)
	# Ordinary degree 10 goods, on stores of the city's own (a no-op without the degree 10 items).
	item_rows = {r[2]: r for r in tree.rows("itemdata.txt", width=d10.PRICE_COLUMN + 1) if len(r) > d10.PRICE_COLUMN and r[0] == "1"}
	stock, summary["degree10"] = d10.merge_d10_stock(shop_tables(variant, d10.NAMES), item_rows, port_stock=port_stock)
	write_tables(variant, stock)
	# Band consumables and degree 10/11 alchemy (#1748), on the post-degree-10 tables.
	supplied, summary["supplies"] = supplies.merge_supplies(shop_tables(variant, d10.NAMES), item_rows, port_stock=port_stock)
	write_tables(variant, supplied)
	# Degree 11 grade A gear (#1748 PR 2, owner-approved), on the same stores.
	geared, summary["degree11"] = d11.merge_d11_stock(shop_tables(variant, d10.NAMES), item_rows, port_stock=port_stock)
	write_tables(variant, geared)
	summary["portStock"] = port_stock
	# The honor stores (#3548), on the final shop tables.
	honored, summary["honorGoods"] = honor_shops.merge_honor_goods(shop_tables(variant, d10.NAMES), item_rows, honor_goods)
	write_tables(variant, honored)
	return summary


# ================
# shop_tables
#
# The named textdata tables as the variant tree holds them now.
# ================
def shop_tables(variant, names):
	return {name: variant.read(variant_tables.text_path(name)) for name in names}


# ================
# write_tables
# ================
def write_tables(variant, tables):
	for name, raw in tables.items():
		variant.write(variant_tables.text_path(name), raw)
