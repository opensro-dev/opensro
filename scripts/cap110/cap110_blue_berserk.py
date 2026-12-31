"""
===========================================================================

cap110_blue_berserk.py - the Blue Berserk system's items, shop rows and texts

Port-only, not native. The Blue Berserk line (levels 95 to 110) adds nine items
the v1.150 tables lack: the Energy of Life scrolls (ITEM_ETC_SECOND_HWAN_SCROLL_01
to 04), the buff item of their 100% gauge charge (ITEM_ETC_SECOND_HWAN) and the
four time-extension parameter items (ITEM_ETC_INCREASE_HWAN_TIME_01 to 04). This
tool imports their rows from the later (VSRO) client into an item shard of their
own, with:

	- the four scroll packages, their scrap and price rows, and the shop goods that
	  put them in the potion stores of Samarkand/Constantinople/Jangan/Khotan/
	  Donwhang (STORE_{CA,CH,EU,KT,WC}_POTION_TAB1), in the next free slots;
	- the Blue Berserk level table (hwanleveldata.txt: the title symbol of each
	  level and race);
	- the texts: names, tooltips, the Blue titles, the level refusal and the time
	  parameter line.

The v1.150 text table holds some of these symbols with a blank English column
(the content never shipped); a blank English row is replaced by the later
client's row, a row that has English keeps it: native text never changes.

They are plain game data of the cap-110 expansion, so they follow the item
switch and the max level, not the quest switch: SRO_CAP110_ITEMS with the
max level at the first Blue Berserk chain. Potion shops list only tiers
within the cap. Off, the tool removes what a previous on build left and
restores the replaced text lines, so a reused variant cannot retain it.

The animation records of these items, and the icons and models, are native
already. item_grouping.txt (tooltip grouping) is not read by the port and is not
imported. The numeric level parameters (speed and damage absorption) are not a
client table; they belong to the server step. No retail table is committed to Git.

===========================================================================
"""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path

from content import alexandria_map_tables as map_tables
from content import alexandria_npcs as characters
from cap110 import cap110_item_import as item_import
from cap110 import cap110_items as items
from cap110 import cap110_monsters as monsters
from cap110 import cap110_quest_monsters as quest_monsters
from variant import variant_gates
from cap110 import cap110_rewards as rewards
from vsro import import_vsro_alexandria as tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically

MARKER = ".opensro-cap110-blue-berserk.json"
OUTPUT_SHARD = "itemdata_110003.txt"
LEVEL_TABLE = "hwanleveldata.txt"
ITEM_INDEX = "itemdata.txt"
FORMAT = "opensro-cap110-blue-berserk-v1"
VARIANT_VERSION = "11"
KOREAN_COLUMN = 2
SCROLL_COUNT = 4
# The nine items and the kind each must be (type 3/3/x/y).
ITEM_KINDS = {"ITEM_ETC_SECOND_HWAN": ("3", "3", "1", "8")}
ITEM_KINDS.update({f"ITEM_ETC_INCREASE_HWAN_TIME_0{tier}": ("3", "3", "3", "10") for tier in range(1, SCROLL_COUNT + 1)})
ITEM_KINDS.update({f"ITEM_ETC_SECOND_HWAN_SCROLL_0{tier}": ("3", "3", "13", "14") for tier in range(1, SCROLL_COUNT + 1)})
PACKAGE_PREFIX = "PACKAGE_"
PACKAGES = tuple(f"{PACKAGE_PREFIX}ITEM_ETC_SECOND_HWAN_SCROLL_0{tier}" for tier in range(1, SCROLL_COUNT + 1))
POTION_TABS = tuple(f"STORE_{region}_POTION_TAB1" for region in ("CA", "CH", "EU", "KT", "WC"))
SHOP_TABLES = ("refshopgoods.txt", "refpackageitem.txt", "refscrapofpackageitem.txt", "refpricepolicyofitem.txt")
# Item name and tooltip symbols (tiers 5 and 6 have texts only), then the interface symbols.
ITEM_SYMBOLS = (("SN_ITEM_ETC_SECOND_HWAN", "SN_ITEM_ETC_SECOND_HWAN_TT_DESC")
	+ tuple(f"SN_ITEM_ETC_INCREASE_HWAN_TIME_0{tier}{tail}" for tier in range(1, SCROLL_COUNT + 1) for tail in ("", "_TT_DESC"))
	+ tuple(f"SN_ITEM_ETC_SECOND_HWAN_SCROLL_0{tier}{tail}" for tier in range(1, 7) for tail in ("", "_TT_DESC")))
UI_SYMBOLS = (tuple(f"UIO_SECOND_HWAN_{race}_NAME_LEVEL_{level}" for race in ("CH", "EU") for level in range(1, 7))
	+ ("UIIT_MSG_HWANITEM_CANNOT_USE", "PARAM_HWAN_TIME_INCREASE"))
TEXT_FILES = (("textdataname.txt", "textdata_object.txt", ITEM_SYMBOLS), ("textuisystem.txt", "textuisystem.txt", UI_SYMBOLS))


# ================
# enabled
#
# The first Blue Berserk title is available before the Alexandria quests.
# ================
def enabled(env=None):
	return item_import.enabled(env) and variant_gates.max_level(env) >= quest_monsters.FIRST_CHAIN_LEVEL


# ================
# shop_packages
#
# Keep all item identities stable but list only usable tiers in potion shops.
# ================
def shop_packages(later, level_cap):
	return tuple(package for package in PACKAGES
		if int(later[package.removeprefix(PACKAGE_PREFIX)][items.REQUIRED_LEVEL]) <= level_cap)


# ================
# select_items
#
# The later client's rows of the nine items, in codename order. A native row
# wins (an item native already is skipped); an item the later client lacks, a
# row of another kind, or a link to an item the native table lacks refuses.
# ================
def select_items(later, native):
	selected = []
	for code in sorted(ITEM_KINDS):
		if code in native:
			continue
		row = later.get(code)
		if row is None or row[items.SERVICE] != "1":
			raise ValueError("Blue Berserk item is not in the later client: " + code)
		if tuple(row[items.TYPE_FIRST:items.TYPE_FOURTH + 1]) != ITEM_KINDS[code]:
			raise ValueError("Blue Berserk item has an unexpected kind: " + code)
		for column in range(items.PARAM_FIRST, items.PARAM_LAST, items.PARAM_STRIDE):
			link = row[column + 1]
			if link.startswith("ITEM_") and link not in native:
				raise ValueError(f"Blue Berserk item links an item the native table lacks: {code} -> {link}")
		selected.append(row)
	return selected


# ================
# fill_text
#
# The text table with the later client's rows for the given symbols: a symbol
# the table lacks is appended, a symbol whose English column is blank is
# replaced in place (the table's own Korean column stays: it is the source text
# the English completion catalog is keyed on), and a symbol with English keeps
# its line. Returns the new
# bytes, the appended keys and {key: original line} of the replaced ones, so
# the off path can restore the table exactly.
# ================
def fill_text(raw, later_by_key, symbols):
	lines = tables.decode_table(raw).split("\r\n")
	present = {}
	for at, line in enumerate(lines):
		fields = line.split("\t")
		if len(fields) > characters.TEXT_KEY_COLUMN and fields[characters.TEXT_KEY_COLUMN] in symbols:
			present[fields[characters.TEXT_KEY_COLUMN]] = at
	appended, replaced, additions = [], {}, []
	for key in symbols:
		if key not in later_by_key:
			continue
		new = map_tables.native_text_row(later_by_key[key])
		if key not in present:
			appended.append(key)
			additions.append("\t".join(new))
			continue
		fields = lines[present[key]].split("\t")
		if len(fields) > characters.TEXT_ENGLISH_COLUMN and characters.is_placeholder_text(fields[characters.TEXT_ENGLISH_COLUMN]):
			replaced[key] = lines[present[key]]
			if len(fields) > KOREAN_COLUMN and fields[KOREAN_COLUMN].strip():
				new[KOREAN_COLUMN] = fields[KOREAN_COLUMN]
			lines[present[key]] = "\t".join(new)
	if additions:
		while lines and lines[-1] == "":
			lines.pop()
		lines += additions + [""]
	return b"\xff\xfe" + "\r\n".join(lines).encode("utf-16-le"), appended, replaced


# ================
# restore_text
#
# The inverse of fill_text for the recorded keys.
# ================
def restore_text(raw, appended, replaced):
	lines = tables.decode_table(raw).split("\r\n")
	kept = []
	for line in lines:
		fields = line.split("\t")
		key = fields[characters.TEXT_KEY_COLUMN] if len(fields) > characters.TEXT_KEY_COLUMN else None
		if key in appended:
			continue
		kept.append(replaced.get(key, line))
	return b"\xff\xfe" + "\r\n".join(kept).encode("utf-16-le")


# ================
# shop_rows
#
# The rows to append to the four shop tables, in the variant's own layout
# (version 11, a thirteen column price row): goods that put each eligible scroll
# package in the next free slot of every potion store tab, and the package,
# scrap and price rows from the later client.
# ================
def shop_rows(later, variant, offered):
	goods, packages, scraps, prices = [], [], [], []
	for row in later["refpackageitem.txt"]:
		if row[3] in PACKAGES:
			packages.append([row[0], VARIANT_VERSION] + row[2:])
	for row in later["refscrapofpackageitem.txt"]:
		if row[2] in PACKAGES:
			scraps.append([row[0], VARIANT_VERSION] + row[2:])
	for row in later["refpricepolicyofitem.txt"]:
		if row[2] in PACKAGES:
			prices.append([row[0], VARIANT_VERSION, row[2], row[3], row[5]] + row[6:])
	found = {kind: sorted(row[2] if kind != "package" else row[3] for row in rows)
		for kind, rows in (("package", packages), ("scrap", scraps), ("price", prices))}
	if any(names != sorted(PACKAGES) for names in found.values()):
		raise ValueError("the later client lacks a scroll package, scrap or price row")
	slots = {}
	for row in variant["refshopgoods.txt"]:
		if row[2] in POTION_TABS:
			slots[row[2]] = max(slots.get(row[2], -1), int(row[4]))
	if sorted(slots) != sorted(POTION_TABS):
		raise ValueError("the variant lacks a potion store tab: " + ", ".join(sorted(set(POTION_TABS) - set(slots))))
	for tab in POTION_TABS:
		for step, package in enumerate(offered, 1):
			goods.append(["1", VARIANT_VERSION, tab, package, str(slots[tab] + step), "-1", "xxx", "-1", "xxx", "-1", "xxx", "-1", "xxx"])
	return {"refshopgoods.txt": goods, "refpackageitem.txt": packages, "refscrapofpackageitem.txt": scraps,
		"refpricepolicyofitem.txt": prices}


# ================
# shop_key
#
# Which column names the package in each shop table.
# ================
SHOP_KEY = {"refshopgoods.txt": 3, "refpackageitem.txt": 3, "refscrapofpackageitem.txt": 2, "refpricepolicyofitem.txt": 2}


# ================
# remove_owned
#
# What a previous on build left: the shard and its manifest line, the shop
# rows of the four packages, the level table, and the text (appended lines
# leave, replaced lines come back).
# ================
def remove_owned(variant, prior):
	variant_tables.remove_shard(variant, ITEM_INDEX, OUTPUT_SHARD)
	variant_tables.remove_file(variant, LEVEL_TABLE)
	for name in SHOP_TABLES:
		strip_shop_rows(variant, name)
	for name, record in prior.get("texts", {}).items():
		game_path = variant_tables.text_path(name)
		if variant.laid_file(game_path) is not None:
			variant.write(game_path, restore_text(variant.read(game_path), set(record["appended"]), record["replaced"]))


# ================
# strip_shop_rows
#
# One shop table without the rows of the four packages.
# ================
def strip_shop_rows(variant, name):
	game_path = variant_tables.text_path(name)
	if variant.laid_file(game_path) is None:
		return
	key = SHOP_KEY[name]
	kept = [row for row in tables.table_rows(variant.read(game_path)) if len(row) <= key or row[key] not in PACKAGES]
	variant.write(game_path, monsters.encode_rows(kept))


# ================
# add_blue_berserk
# ================
def add_blue_berserk(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("Blue Berserk overlay must be separate from native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		variant_tables.refuse_changed_shard(variant, OUTPUT_SHARD, marker, prior.get("shardSha256"))
		if marker.exists():
			remove_owned(variant, prior)
			marker.unlink()
		if not enabled():
			return {"enabled": False}
		return stage_blue_berserk(variant, vsro_root, marker, prior)


# ================
# filled_texts
#
# Each text file's bytes with the later client's rows for its symbols:
# item symbols from textdata_object, interface symbols from
# textuisystem. Returns {name: {"appended", "replaced", "raw"}}.
# ================
def filled_texts(variant, read_later):
	texts = {}
	for name, source, symbols in TEXT_FILES:
		by_key = {row[characters.TEXT_KEY_COLUMN]: row for row in read_later.rows(source, width=characters.TEXT_ENGLISH_COLUMN + 2)
			if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
		raw, appended, replaced = fill_text(variant.read(variant_tables.text_path(name)), by_key, symbols)
		texts[name] = {"appended": appended, "replaced": replaced, "raw": raw}
	return texts


# ================
# stage_blue_berserk
#
# The on path; see add_blue_berserk.
# ================
def stage_blue_berserk(variant, vsro_root, marker, prior):
	with ExitStack() as stack:
		archives, identities = rewards.open_later_archives(stack, vsro_root)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		later_rows = item_import.read_item_tables(read_later)
		later = items.index_items(later_rows)
		native_items = items.index_items(item_import.read_item_tables(later_tables.Archive.game(variant.native)))
		selected = select_items(later, native_items)
		converted = rewards.convert_rows(selected, rewards.occupied_identities(variant, later_rows, OUTPUT_SHARD),
			{code: entry["target"] for code, entry in prior.get("idMap", {}).items()})
		assets = item_import.copy_asset_closure(converted, variant, archives, worn=False)
		texts = filled_texts(variant, read_later)
		later_shop = {name: read_later.rows(name) for name in SHOP_TABLES if name != "refshopgoods.txt"}
		later_shop["refshopgoods.txt"] = []
		level_table = read_later(LEVEL_TABLE)
	raw_shard = variant_tables.UTF16_MARK + characters.table_text(converted).encode("utf-16-le")
	variant_shop = {name: tables.table_rows(variant.read(variant_tables.text_path(name))) for name in SHOP_TABLES}
	new_shop = shop_rows(later_shop, variant_shop, shop_packages(later, variant_gates.max_level()))
	variant.write(variant_tables.text_path(OUTPUT_SHARD), raw_shard)
	variant_tables.list_shard(variant, ITEM_INDEX, OUTPUT_SHARD)
	for name, record in texts.items():
		variant.write(variant_tables.text_path(name), record.pop("raw"))
	for name, rows in new_shop.items():
		game_path = variant_tables.text_path(name)
		variant.write(game_path, characters.append_rows(variant.read(game_path), rows))
	variant.write(variant_tables.text_path(LEVEL_TABLE), level_table)
	summary = {"enabled": True, "format": FORMAT, "portOnly": True,
		"imported": len(converted), "codenames": [row[items.CODENAME] for row in converted],
		"idMap": {row[items.CODENAME]: {"source": int(later[row[items.CODENAME]][items.IDENTITY]),
			"target": int(row[items.IDENTITY])} for row in converted},
		"shopRows": {name: len(rows) for name, rows in new_shop.items()}, "texts": texts,
		"levelTableSha256": sro_pk2.digest(level_table), "assets": assets,
		"laterArchiveHashes": identities, "shardSha256": sro_pk2.digest(raw_shard)}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", required=True)
	parser.add_argument("--native-root", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args()
	# Off, add_blue_berserk only removes its owned outputs and reads no archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, tuple(item_import.FOLDERS))
	summary = add_blue_berserk(args.vsro_root, args.native_root, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("assets", "idMap", "texts")}, indent=2))
