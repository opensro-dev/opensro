"""
===========================================================================

later_mall_goods.py - the v1.696 Item Mall goods whose items the tree holds

The v1.696 client's mall sells goods v1.150's never lists: the Immortal
and Astral stones of degrees 10 and 11 (packages 20113/20114 and their
Astral pair; v1.150 stops at degree 9 although its item table carries the
stones to 12), the Arabia avatars the Arabia layer imports, the gender
change bundles, the 11-day scroll packs and the Magic POP card. A later
native client is native (owner 2026-11-08, 2026-11-24: "we porting the
full game"), so this is no switch: the step lists every such good whose
items are in the built tree, and a good whose items are not is reported,
never half listed.

One exception: a good of degree 10 or above lists only while
SRO_ABOVE_DEGREE9_GOODS_OFF is off (its native value; the switch reads
the deployed posture, see goods_off below). The shipped
shard sets it on (owner 2026-11-30: no degree 10+ item is sold
anywhere while the level cap is 90), and the Astral and Immortal
stones of degrees 10 and 11 above are the goods it holds back today;
flipping the switch off restores them at the next build. The drop rule
keeps degree 10+ out of monster loot the same way; a good already in
a bag is untouched either way.

A good lists when:
	- the v1.696 goods row is in service, in a MALL_ tab the tree has;
	- the tree has no package of that code;
	- the package, its scraps and a price are authored in v1.696;
	- every item its scraps hold is in the tree, and a summon scroll's
	  creature (ITEM_COS_X_SCROLL summons COS_X) is in the tree too;
	- a scrap's rental term (RENT_ITEM_*, v1.696's refrentitem) resolves
	  to a period in that table and names the very item the scrap sells:
	  the server owns the rental clock and the item's expiry (issue
	  #4240), and the step writes the term's row with the good so the
	  built tree carries it, its rented item renumbered to the tree's
	  own identity of that item: the later client numbers its items
	  its own way, and a row naming the later id rents another item
	  or none in the tree. A term with no row, or a fixed window
	  instead of a period, stays unlisted; a term naming another item
	  is the native load's fatal, so the build refuses it here.

One later tab is remapped, not carried: v1.696 sells its miscellaneous
alchemy goods in MALL_ARCHEMY_ETC, a tab v1.150's mall does not have.
Per the owner's rule for the later goods (2026-11-25: every new v1.696
good goes to the normal Silk Mall, no new tab is carried for one tab's
goods), those goods are placed in MALL_ARCHEMY_ATHANASIA, the last tab
of the same alchemy group (MALL_ARCHEMY_GROUP1: Astral, Athanasia, then
ETC in the later client). A remapped good still lists only when every
item its scraps name stands in the tree; today none of the tab's four
families is served - the degree-3 Destruction Rondo (3/3/11/9, the
dissolve lane consumes the 3/3/11/6 rondo), the 12th-grade Magic Proof
Stones (3/3/10/8, no native family), the 11th-grade Special Awaken
Stones (3/3/11/15, no awakening system here) and the trade seals and
statement (3/3/9/0 and 3/3/11/12, no job-craft exchange here) - so the
tab's goods stay unlisted on the items, each family tracked by its own
issue (#4573 proof stones, #4574 awaken stones, #4575 trade seals,
#4576 the degree-3 rondo), and list here the day its item import lands.

Not listed: the PRE_MALL_ tabs, v1.696's second-currency shop of ITEM_PRE_
copies (no currency of that kind exists here). The Devil's Spirit's two
tabs the tree lacks are carried over from the later client when one of
their goods lists (their tab rows and tab labels below), so the family
sells in the ordinary mall at its later prices (#4240 part 4); the
server keeps the Spirits in Awakening Item and the extension gear in
Others on those same packages. mallnasrun.go addNasrunMallRows authors
the jewel; the category layout adds summon scrolls to Others and
nasrunGoods only badges existing Nasrun offers. Every imported good sells
at its v1.696 price, which continues v1.150's ladder (degree 9 stones are 51 silk in both clients, a
permanent outfit 130); only the payments v1.150's mall knows (silk,
gift silk, the points row) are carried, since v1.696's 2048/4096 are its
second currency and mallcatalog.go refuses any other.

It runs after every item import, so it sees all of their rows, and its
marker strips its previous rows before a rebuild lists them again.

===========================================================================
"""
import collections
from contextlib import ExitStack
import json
import re
from pathlib import Path

from vsro import import_vsro_alexandria as tables
from avatars import mall_avatar_import as avatars
from content import mall_tables as mall
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import trees_overlap
from content import alexandria_npcs as text_tables
from cap110 import cap110_items as items
from content import gears_stone_import as gears
from content import later_tables
from core import build_env

MARKER = ".opensro-later-mall.json"
FORMAT = "opensro-later-mall-v1"
SHOP_TAB_TABLE = "refshoptab.txt"
SHOP_TAB_CODE = 3
TAB_LABEL = 5
TEXT_TABLE = "textuisystem.txt"
# The Devil's Spirit's tabs (#4240 part 4): the tree has neither, so a
# good in one lists only when the step carries the tab over from the
# later client, as mall_avatar_import carries the attachment tab.
NASRUN_TABS = ("MALL_PREMIUM_NASRUN", "MALL_PREMIUM_NASRUN_ETC")
GOODS_TAB, GOODS_PACKAGE, GOODS_SLOT = 2, 3, 4
PACKAGE_ID, PACKAGE_CODE = 2, 3
SCRAP_PACKAGE, SCRAP_ITEM = 2, 3
ITEM_ID, ITEM_CODE, CHARACTER_CODE = 1, 2, 2
MALL_TAB = "MALL_"
# No degree at or above this is sold while the goods switch is on
# (owner 2026-11-30): the level cap is 90, so degree 10+ goods stay out
# of the mall as the drop rule keeps them out of monster loot. The
# server's shop switch of the same name (commerce's
# EnvAboveDegree9GoodsOff) is read there at load.
NO_SALE_DEGREE = 10
GOODS_OFF_FLAG = "SRO_ABOVE_DEGREE9_GOODS_OFF"
# Later tabs the tree lacks that are placed in an existing tab rather
# than carried over (the banner above): the miscellaneous alchemy tab
# lands in the last tab of its own alchemy group. A PRE_MALL_ tab is
# never remapped - it stays the second-currency shop.
TAB_REMAP = {"MALL_ARCHEMY_ETC": "MALL_ARCHEMY_ATHANASIA"}
SUMMON_SCROLL = re.compile(r"ITEM_(COS_[A-Z0-9_]+)_SCROLL")
SCRAP_RENT = 21
NO_RENT = "xxx"
RENT_TABLE = "refrentitem.txt"
# A refrentitem row: its code, the item it rents and its period in
# minutes (0 with a fixed begin/end window instead, which no mall good
# names; the server port takes periods only).
RENT_CODE, RENT_ITEM_ID, RENT_MINUTES = 1, 2, 9
MALL_CURRENCIES = ("2", "4", "16")


# ================
# sharded_rows
#
# The rows of one sharded table of the tree (itemdata, characterdata),
# read through the tree's later_tables.Archive (Archive.game). A tree without the
# table yields none; a listed shard the tree lacks is an error, never a
# silent loss of its rows.
# ================
def sharded_rows(read, index_name):
	return read.rows(index_name, optional=True)


# ================
# sharded_codes
#
# The codenames of one sharded table.
# ================
def sharded_codes(read, index_name, column):
	return {cells[column] for cells in sharded_rows(read, index_name) if len(cells) > column}


# ================
# sharded_ids
#
# One sharded table's identities by codename: the id the tree knows
# each row by, which the server and the wire key on.
# ================
def sharded_ids(read, index_name, code_column, id_column):
	return {cells[code_column]: cells[id_column] for cells in sharded_rows(read, index_name)
		if len(cells) > max(code_column, id_column)}


# ================
# TreeView
#
# What the selection reads of the built tree: its item identities by
# codename, its creature codenames, its mall tables and its shop tab
# codes.
# ================
class TreeView:
	def __init__(self, item_ids, creature_codes, mall_rows, shop_tabs, carry_tabs=frozenset(), item_degrees=None,
		goods_off=False):
		self.item_ids, self.creature_codes = item_ids, creature_codes
		self.mall_rows, self.shop_tabs = mall_rows, shop_tabs
		# Each tree item's degree by the server's rule (item_degree), for
		# the goods that degree keeps out; an item with no degree is absent.
		self.item_degrees = item_degrees or {}
		# The degree 10 goods switch (GOODS_OFF_FLAG): on, degree 10+
		# goods stay out; off (the native posture), they list.
		self.goods_off = goods_off
		# Tabs the tree lacks that the step may carry over from the
		# later client (add_goods names the Devil's Spirit's): a good
		# in one lists, and the step writes the tab it landed in.
		self.carry_tabs = carry_tabs


# ================
# rent_verdict
#
# What one scrap's rent term resolves to: None with its refrentitem
# row for a sellable period, or the reason the good carrying it stays
# out. The native load fatals when a rent term names another item than
# the one being granted (_RefRentItem lookup, sub_6a61b0); that is a
# build error, not a listing choice, so it raises.
# ================
def rent_verdict(term, scrap, rent_rows, item_by_id):
	rent_row = rent_rows.get(term)
	if rent_row is None:
		return "rent term without a row", None
	if len(rent_row) <= RENT_MINUTES or not rent_row[RENT_MINUTES].isdigit() or int(rent_row[RENT_MINUTES]) == 0:
		return "rental window", None
	if item_by_id.get(rent_row[RENT_ITEM_ID]) != scrap[SCRAP_ITEM]:
		raise ValueError(
			f"rent term {term} names item {rent_row[RENT_ITEM_ID]}, "
			f"not the {scrap[SCRAP_ITEM]} its scrap sells")
	return None, rent_row


# ================
# built_rent_row
#
# The term's later row as the tree ships it: its rented-item cell is the
# tree's identity of the scrap's item. The later row names the later
# client's id (28268 for the Winter attachment the tree knows as 29411),
# and the server marks the reference that cell names as a rental
# (itemrefs_rent.go): left as it was, 150 of r204l's 252 rows marked an
# absent or a different item, and a rented good's rows desynced every
# packet that carried their deadline.
# ================
def built_rent_row(rent_row, item_code, tree):
	item_id = tree.item_ids.get(item_code)
	if item_id is None:
		raise ValueError(f"rent term {rent_row[RENT_CODE]} rents {item_code}, which the tree does not hold")
	row = list(rent_row)
	row[RENT_ITEM_ID] = item_id
	return row


# ================
# unlisted_reason
#
# Why one later good stays out, or None when it lists.
# ================
def unlisted_reason(tab, package, later_index, tree):
	package_row, scraps, prices, rent_rows, item_by_id = later_index
	if not tab.startswith(MALL_TAB):
		return "second-currency shop " + tab
	if tab not in tree.shop_tabs and tab not in tree.carry_tabs:
		return "no tab " + tab
	if package not in package_row or not prices.get(package):
		return "no package or price"
	rows = scraps.get(package, [])
	if not rows:
		return "no scrap"
	for row in rows:
		if len(row) <= SCRAP_RENT or row[SCRAP_RENT] in (NO_RENT, ""):
			continue
		reason, _ = rent_verdict(row[SCRAP_RENT], row, rent_rows, item_by_id)
		if reason is not None:
			return reason
	held = [row[SCRAP_ITEM] for row in rows]
	# The owner's 2026-11-28 decision (#4836): no gears stone sells for
	# silk. v1.696 lists none today, so this pins the rule for a later
	# client that does, before the tree is even asked for the item.
	stones = [code for code in held if gears.is_gears_stone(code)]
	if stones:
		return "gears stone, never sold for silk: " + ", ".join(stones)
	absent = [code for code in held if code not in tree.item_ids]
	if absent:
		return "item not in the tree: " + ", ".join(absent)
	# The owner's 2026-11-30 switch: while it is on, no degree 10+ item
	# is sold anywhere, the Item Mall included.
	if tree.goods_off:
		above = [code for code in held if tree.item_degrees.get(code, 0) >= NO_SALE_DEGREE]
		if above:
			return "degree 10+ good withheld by the goods switch: " + ", ".join(above)
	for code in held:
		summon = SUMMON_SCROLL.fullmatch(code)
		if summon and summon.group(1) not in tree.creature_codes:
			return "creature not in the tree: " + summon.group(1)
	return None


# ================
# goods_rows
#
# The four tables' rows that list every later good the tree can sell,
# in each tab's later slot order after the tab's present slots, the
# refrentitem rows of the listed goods' rental terms, and the report
# of the goods left out. A package identity the tree already uses
# moves past every identity either client holds. rent_rows and
# item_by_id read the later refrentitem and itemdata tables; without
# them every rental stays out, as before the rental clock.
# ================
def goods_rows(later, tree, rent_rows=None, item_by_id=None):
	rent_rows = rent_rows or {}
	item_by_id = item_by_id or {}
	package_row = {row[PACKAGE_CODE]: row for row in later["refpackageitem.txt"]
		if row and row[0] == later_tables.SERVICE_ON and len(row) >= 9}
	scraps = collections.defaultdict(list)
	for row in later["refscrapofpackageitem.txt"]:
		if row and row[0] == later_tables.SERVICE_ON and len(row) >= 20:
			scraps[row[SCRAP_PACKAGE]].append(row)
	prices = collections.defaultdict(list)
	for row in later["refpricepolicyofitem.txt"]:
		if row and row[0] == later_tables.SERVICE_ON and len(row) > mall.MALL_PRICE_AMOUNT and row[3] in MALL_CURRENCIES:
			prices[row[2]].append(row)
	current = tree.mall_rows
	packaged = {row[PACKAGE_CODE] for row in current["refpackageitem.txt"] if len(row) > PACKAGE_CODE}
	have = packaged | {row[GOODS_PACKAGE] for row in current["refshopgoods.txt"] if len(row) > GOODS_PACKAGE}
	# A package a gold shop of the tree sells, but no mall tab (the
	# degree 10-11 Immortal and Astral stones, Alexandria's accessory
	# goods), joins the mall on its own package: only the goods row and
	# the mall prices it lacks are added (#4658). A package no shop
	# lists (the Kangaroo and Pegasus scrolls) is the server's mall
	# category layout's to sell (commerce/mallcategories.go), never here.
	in_mall = {row[GOODS_PACKAGE] for row in current["refshopgoods.txt"]
		if len(row) > GOODS_PACKAGE and row[GOODS_TAB].startswith(MALL_TAB)}
	in_shop = {row[GOODS_PACKAGE] for row in current["refshopgoods.txt"] if len(row) > GOODS_PACKAGE}
	joinable = (packaged & in_shop) - in_mall
	tree_currencies = collections.defaultdict(set)
	for row in current["refpricepolicyofitem.txt"]:
		if len(row) > 3:
			tree_currencies[row[2]].add(row[3])
	used_ids = {int(row[PACKAGE_ID]) for row in current["refpackageitem.txt"] if len(row) > PACKAGE_ID and row[PACKAGE_ID].isdigit()}
	next_id = max(used_ids | {int(row[PACKAGE_ID]) for row in package_row.values() if row[PACKAGE_ID].isdigit()}, default=0) + 1
	next_slot = collections.Counter()
	for row in current["refshopgoods.txt"]:
		if len(row) > GOODS_SLOT and row[GOODS_SLOT].isdigit():
			next_slot[row[GOODS_TAB]] = max(next_slot[row[GOODS_TAB]], int(row[GOODS_SLOT]) + 1)
	sold = sorted((row for row in later["refshopgoods.txt"] if row and row[0] == later_tables.SERVICE_ON and len(row) > GOODS_SLOT
		and row[GOODS_TAB].startswith(("MALL_", "PRE_MALL_")) and (row[GOODS_PACKAGE] not in have or row[GOODS_PACKAGE] in joinable)),
		key=lambda row: (row[GOODS_TAB], int(row[GOODS_SLOT]) if row[GOODS_SLOT].isdigit() else 0))
	rows = {name: [] for name, _ in mall.MALL_TABLES}
	rows[RENT_TABLE] = []
	listed, unlisted = [], collections.Counter()
	rent_terms, rentals = set(), 0
	remapped, joined = {}, {}
	for row in sold:
		package = row[GOODS_PACKAGE]
		tab = TAB_REMAP.get(row[GOODS_TAB], row[GOODS_TAB])
		if tab != row[GOODS_TAB]:
			remapped[package] = tab
		if package in listed:
			continue
		reason = unlisted_reason(tab, package, (package_row, scraps, prices, rent_rows, item_by_id), tree)
		if reason is not None:
			unlisted[reason.split(":")[0]] += 1
			continue
		if package in joinable:
			added = [price for price in prices[package] if price[3] not in tree_currencies[package]]
			if not added:
				unlisted["no mall price the package lacks"] += 1
				continue
			rows["refpricepolicyofitem.txt"].extend(mall.converted_price(price) for price in added)
			rows["refshopgoods.txt"].append(mall.goods_row(tab, package, next_slot[tab]))
			joined[package] = sorted(price[3] for price in added)
			next_slot[tab] += 1
			listed.append(package)
			continue
		package_id = None
		if int(package_row[package][PACKAGE_ID]) in used_ids:
			package_id, next_id = next_id, next_id + 1
		used_ids.add(int(package_id if package_id is not None else package_row[package][PACKAGE_ID]))
		mall.copy_later_package(rows, later, mall.LaterPackage(package_row[package], prices[package], tab,
			next_slot[tab], package_id=package_id))
		next_slot[tab] += 1
		listed.append(package)
		rented = [scrap for scrap in scraps[package]
			if len(scrap) > SCRAP_RENT and scrap[SCRAP_RENT] not in (NO_RENT, "")]
		if rented:
			rentals += 1
		for scrap in rented:
			term = scrap[SCRAP_RENT]
			if term not in rent_terms:
				rent_terms.add(term)
				rows[RENT_TABLE].append(built_rent_row(rent_rows[term], scrap[SCRAP_ITEM], tree))
	# Goods an earlier step already staged (the avatar import lists the
	# avatars it carries before this step runs) sell through the same
	# goods table, so their rent rows must ship too: a staged rental
	# without its row stops the mall load, the runtime shape of the
	# native refusal. A term the shipped table cannot sell unstages
	# the good instead (the summary names it for add_goods to strip).
	staged_rentals, unstage = 0, set()
	for package in sorted(have):
		package_scraps = scraps.get(package, [])
		terms = sorted({row[SCRAP_RENT] for row in package_scraps
			if len(row) > SCRAP_RENT and row[SCRAP_RENT] not in (NO_RENT, "")})
		if not terms:
			continue
		for term in terms:
			scrap = next(row for row in package_scraps if len(row) > SCRAP_RENT and row[SCRAP_RENT] == term)
			reason, rent_row = rent_verdict(term, scrap, rent_rows, item_by_id)
			if reason is not None:
				unlisted[reason.split(":")[0]] += 1
				unstage.add(package)
				break
			if term not in rent_terms:
				rent_terms.add(term)
				rows[RENT_TABLE].append(built_rent_row(rent_row, scrap[SCRAP_ITEM], tree))
		else:
			staged_rentals += 1
	for tab, slots in next_slot.items():
		if slots > mall.MALL_SLOTS:
			raise ValueError(f"{tab} would hold {slots} goods; the mall's one-byte slot holds {mall.MALL_SLOTS}")
	# A carried tab the step must write: one a listed good landed in
	# that the tree itself does not have.
	carried = sorted({row[GOODS_TAB] for row in rows["refshopgoods.txt"]} & set(tree.carry_tabs))
	return rows, {"packages": [package for package in listed if package not in joined], "joined": joined, "listed": len(listed), "rentals": rentals + staged_rentals,
		"rentTerms": sorted(rent_terms), "unstage": sorted(unstage), "tabs": carried,
		"remapped": {package: remapped[package] for package in listed if package in remapped},
		"unlisted": dict(sorted(unlisted.items()))}


# ================
# strip_joined
#
# Undoes a previous run's joined listings: the mall goods rows and the
# mall price rows (by currency) added to packages the tree already held.
# The package and its other rows, such as a gold shop's, stay.
# ================
def strip_joined(variant, joined):
	if not joined:
		return
	for name in ("refshopgoods.txt", "refpricepolicyofitem.txt"):
		game_path = variant_tables.text_path(name)
		if variant.laid_file(game_path) is None:
			continue
		lines = tables.records(tables.decode_table(variant.read(game_path)))
		kept = [line for line in lines if not joined_row(name, line.split("\t"), joined)]
		if len(kept) != len(lines):
			variant.write(game_path, variant_tables.UTF16_MARK + ("\r\n".join(kept) + "\r\n").encode("utf-16-le"))


# ================
# joined_row
#
# Whether a goods or price row is one a joined listing added.
# ================
def joined_row(name, cells, joined):
	if name == "refshopgoods.txt":
		return len(cells) > GOODS_PACKAGE and cells[GOODS_PACKAGE] in joined and cells[GOODS_TAB].startswith(MALL_TAB)
	return len(cells) > 3 and cells[3] in joined.get(cells[2], ())


# ================
# carried_tab_row
#
# The later client's refshoptab row for tab, as the step carries it
# over (mall_avatar_import.attach_tab_row does the same for the
# attachment tab): its group, label and identity, the identity moved
# past the tree's when it is taken. Appended last, it shifts no other
# tab's index (mallcatalog.go numbers tabs by row order within a
# shop). Refused when the later client has no such tab either.
# ================
def carried_tab_row(current, later, tab):
	authored = [row for row in later if len(row) > SHOP_TAB_CODE and row[0] == later_tables.SERVICE_ON and row[SHOP_TAB_CODE] == tab]
	if not authored:
		raise ValueError(f"the later client has no {tab} tab to carry over")
	row = list(authored[0])
	row[1] = mall.NATIVE_SOURCE
	taken = {int(cells[2]) for cells in current if len(cells) > 2 and cells[2].isdigit()}
	identity = int(row[2])
	while identity in taken:
		identity += 1
	row[2] = str(identity)
	return row


# ================
# later_label_texts
#
# The later client's own English for the given textuisystem symbols,
# read raw from its shards (the converted row stream drops a row of
# the wrong width, #4328): key at column 2, English at column 9. The
# shard owner names the files; the walk stops once every symbol is found.
# ================
def later_label_texts(source, symbols):
	found = {}
	if not symbols:
		return found
	for shard in source.files(TEXT_TABLE):
		for row in tables.table_rows(source.file(shard)):
			if len(row) > 9 and row[2] in symbols and row[2] not in found:
				found[row[2]] = row[9]
		if len(found) == len(symbols):
			break
	return found


# ================
# tab_label_row
#
# One carried tab's textuisystem row in the built layout, the later
# client's English in every text cell (mall_avatar_import's board
# labels take the same shape).
# ================
def tab_label_row(symbol, text):
	return ["1", symbol, text, "", "", text, text, text, text, text]


# ================
# item_degree
#
# One itemdata row's degree by the server's one rule (enterworld's
# ItemDegree with the drop cap's CarriesDegree): any equipment row
# (3/1) by its class, the alchemy goods families (3/3/10 and 3/3/11)
# by theirs, anything else 0 - pet collars and the like reuse the
# class cell and carry no degree. The equipment arm is the server's
# wide one (every 3/1 row), not cap110_items' narrower import gate:
# the withheld set must equal the set the drop rule calls degree 10+.
# ================
def item_degree(row):
	if len(row) <= items.CLASS:
		return 0
	klass = int(row[items.CLASS]) if row[items.CLASS].isdigit() else 0
	if klass <= 0:
		return 0
	if row[items.TYPE_FIRST:items.TYPE_SECOND + 1] == ["3", "1"]:
		return (klass - 1) // items.CLASSES_PER_DEGREE + 1
	if row[items.TYPE_FIRST:items.TYPE_THIRD + 1] in (["3", "3", "10"], ["3", "3", "11"]):
		return klass
	return 0


# ================
# goods_off
#
# Whether the goods switch withholds in this build: the deployed
# posture - the shard profile's word, else the registry default -
# unless the build env names the switch itself. Reading the bare env
# alone would list the degree 10+ goods on any build whose shell did
# not export the profile: the #2024 shape, so the step asks
# build_env.deployed_switch, the profile's one reader.
# ================
def goods_off(env=None, server_root=None):
	if server_root is None:
		return build_env.deployed_switch(GOODS_OFF_FLAG, env)
	return build_env.deployed_switch(GOODS_OFF_FLAG, env, server_root)


# ================
# read_tree
#
# The TreeView of the built tree.
# ================
def read_tree(read, goods_off=False):
	mall_rows = {name: tables.table_rows(read.file(name, missing=b"")) for name, _ in mall.MALL_TABLES}
	tabs = {row[SHOP_TAB_CODE] for row in tables.table_rows(read.file(SHOP_TAB_TABLE, missing=b"")) if len(row) > SHOP_TAB_CODE}
	degrees = {}
	for row in sharded_rows(read, "itemdata.txt"):
		degree = item_degree(row)
		if degree:
			degrees[row[items.CODENAME]] = degree
	return TreeView(sharded_ids(read, "itemdata.txt", ITEM_CODE, ITEM_ID), sharded_codes(read, "characterdata.txt", CHARACTER_CODE),
		mall_rows, tabs, item_degrees=degrees, goods_off=goods_off)


# ================
# strip_rent
#
# Drops the refrentitem rows a previous run wrote, by rent code, the
# strip_mall posture for the step's own table: the native tree has no
# refrentitem.txt, so a file the terms leave empty is removed again.
# ================
def strip_rent(variant, terms):
	game_path = variant_tables.text_path(RENT_TABLE)
	if not terms or variant.laid_file(game_path) is None:
		return
	lines = tables.records(tables.decode_table(variant.read(game_path)))
	kept = [line for line in lines if not (len(line.split("\t")) > RENT_CODE and line.split("\t")[RENT_CODE] in terms)]
	if len(kept) == len(lines):
		return
	if not any(line.strip() and not line.startswith("//") for line in kept):
		variant.remove(game_path)
		return
	variant.write(game_path, variant_tables.UTF16_MARK + ("\r\n".join(kept) + "\r\n").encode("utf-16-le"))


# ================
# add_goods
#
# The step: strips its previous rows, then lists the later goods. With no
# v1.696 client the tree keeps only what the steps before wrote.
# ================
def add_goods(later_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("later mall output must be separate from the native extraction")
	marker = output / MARKER
	with game_tree.variant_tree(native, output) as variant:
		if marker.exists():
			strip_previous(variant, json.loads(marker.read_text(encoding="utf-8")))
			marker.unlink()
		if not avatars.source_present(later_root, avatars.V1696_SOURCE):
			return {"enabled": False, "skipped": "no v1.696 client"}
		return list_goods(variant, later_root, marker)


# ================
# strip_previous
#
# Every row a previous run listed: its packages, the goods and prices it
# joined to the tree's packages, its rent terms, its tabs and their
# labels.
# ================
def strip_previous(variant, previous):
	mall.strip_mall(variant, set(previous.get("packages", [])))
	strip_joined(variant, previous.get("joined", {}))
	strip_rent(variant, set(previous.get("rentTerms", [])))
	avatars.strip_tabs(variant, set(previous.get("tabs", [])))
	variant_tables.strip_records(variant, TEXT_TABLE, set(previous.get("tabLabels", [])))


# ================
# list_goods
#
# The on path: the later goods the tree's items admit, in the variant's
# mall tables, rent table and shop tabs.
# ================
def list_goods(variant, later_root, marker):
	tables.require_vsro_pin(later_root, tuple(avatars.FOLDERS), avatars.source_pins(avatars.V1696_SOURCE))
	read = later_tables.Archive.game(variant)
	with ExitStack() as stack:
		archives, identities = avatars.open_archives(stack, later_root, avatars.V1696_SOURCE)
		source = later_tables.Archive.media(*archives["Media"])
		later = {name: source.rows(name, optional=True) for name, _ in mall.MALL_TABLES}
		rent_rows = {row[RENT_CODE]: row for row in source.rows(RENT_TABLE, optional=True)
			if row and row[0] == later_tables.SERVICE_ON and len(row) > RENT_CODE}
		item_by_id = {row[1]: row[2] for row in source.rows("itemdata.txt", optional=True, width=3) if len(row) > 2}
		later_tabs = source.rows(SHOP_TAB_TABLE, optional=True)
		label_texts = later_label_texts(source,
			{row[TAB_LABEL] for row in later_tabs if len(row) > TAB_LABEL and row[SHOP_TAB_CODE] in NASRUN_TABS})
	tree = read_tree(read, goods_off())
	# The Spirit's tabs may be carried when the later client has them
	# and the tree does not; a tab is written only if a good lands in
	# it (goods_rows reports those in the summary's tabs).
	tree.carry_tabs = {code for code in NASRUN_TABS if code not in tree.shop_tabs
		and any(len(row) > SHOP_TAB_CODE and row[0] == later_tables.SERVICE_ON and row[SHOP_TAB_CODE] == code for row in later_tabs)}
	rows, summary = goods_rows(later, tree, rent_rows, item_by_id)
	if summary.get("unstage"):
		mall.strip_mall(variant, set(summary["unstage"]))
	for name, _ in mall.MALL_TABLES:
		if not read.has(name):
			raise ValueError(f"the tree has no {name} to list the later goods in")
		variant.write(variant_tables.text_path(name), text_tables.append_rows(read.file(name), rows[name]))
	if rows[RENT_TABLE]:
		variant.write(variant_tables.text_path(RENT_TABLE),
			text_tables.append_rows(read.file(RENT_TABLE, missing=b""), rows[RENT_TABLE]))
	summary["tabLabels"] = carry_tabs(variant, read, summary.get("tabs", []), later_tabs, label_texts)
	summary.update({"enabled": True, "format": FORMAT, "laterArchiveHashes": identities})
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
	return summary


# ================
# carry_tabs
#
# The later client's tabs a good landed in, appended to the variant's
# shop tabs, and their labels to its interface texts. Returns the label
# symbols written.
# ================
def carry_tabs(variant, read, codes, later_tabs, label_texts):
	if not codes:
		return []
	current = tables.table_rows(read.file(SHOP_TAB_TABLE, missing=b""))
	carried = []
	for code in codes:
		row = carried_tab_row(current, later_tabs, code)
		carried.append(row)
		current.append(row)
	variant.write(variant_tables.text_path(SHOP_TAB_TABLE),
		text_tables.append_rows(read.file(SHOP_TAB_TABLE, missing=b""), carried))
	labels = [tab_label_row(row[TAB_LABEL], label_texts[row[TAB_LABEL]]) for row in carried
		if len(row) > TAB_LABEL and row[TAB_LABEL] in label_texts]
	if not labels:
		return []
	variant.write(variant_tables.text_path(TEXT_TABLE), text_tables.append_rows(read.file(TEXT_TABLE), labels))
	return [row[1] for row in labels]
