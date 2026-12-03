"""
===========================================================================

mall_avatar_import.py - stage the later client's mall avatars (outfits, hats, attachments)

Port-only, not native. On unless SRO_MALL_AVATARS is 0/off/false/no: the
owner approved these cosmetics behind a flag that defaults on (2026-11-04).
Called by the Alexandria builder after the cap-110 item import. The v1.150
client lacks about 150 mall avatar rows the later (VSRO) client has, among
them the Ottoman ("Turkey") set.

Selection is by item type and codename: a service-enabled avatar row
(type 3/1/13) named ITEM_MALL_AVATAR_*, not in the native tables, not a
test row. Event copies (ITEM_EVENT_*) share the models but belong to events
this port does not have, so they stay out. A row whose model or icon is
absent from both the later archives and the native tree, or whose name text
is missing, is skipped and reported, never half imported (the Nasrun mounts
are the known case).

A third source (owner ask #3254) reads the v2.355 export's avatars from
one optional pinned archive named by SRO_AVATARS_ZIP, packed by
pack_avatars.py and never committed: the game builds byte-identically
without it. Its rows take any codename (that client brands its sets), are
listed on authored mall boards instead of that client's own tabs, and the
archive's sha256 is pinned in avatars_archive_pins.json.

Rows keep their later-client identity when it is free in the native tables
and the character data; the few that clash take a fresh one above every
known identity, remembered in the marker so a rebuild never moves an item.
Native files win in resource lookup; resources the native tree lacks are
copied from the later archives, pinned by hash by the caller. Each avatar
the later client's Item Mall sold is listed in the matching mall tab at its
authored silk price; the rest are carried by GM grant only. Nothing here
adds a drop or an event reward. No retail table is committed to Git.
The later client's worn auras (avatar_effects.py) are listed in the
marker's "effects" for the equipment-particle build.

===========================================================================
"""
import argparse
import collections
from contextlib import ExitStack
import json
import mmap
from pathlib import Path
import re

from content import alexandria_npcs as text_tables
from avatars import avatar_archive
from avatars import avatar_effects
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from vsro import import_vsro_alexandria as tables
from core import pin_file
from core import published_ids
from core import sro_pk2
from content import later_tables
from content.mall_tables import (  # noqa: F401  (re-exported: the tests and callers read them here)
	MALL_PRICE_AMOUNT, MALL_SLOTS, MALL_TABLES, NATIVE_SOURCE, PACKAGE_FLAG_COLUMN, SILK_CURRENCY,
	LaterPackage, copy_later_package, in_packages, strip_mall, without_packages,
)
from content.mall_tables import (
	GOODS_PACKAGE, GOODS_SLOT, GOODS_TAB, GOODS_WIDTH, PACKAGE_CODE, PACKAGE_ID, PACKAGE_WIDTH, PARAM_PAIRS,
	PRICE_PACKAGE, SCRAP_ITEM, SCRAP_PACKAGE, SCRAP_WIDTH, TAB_CODE, TAB_GROUP, TAB_ID,
	carried_tab_row, goods_row, in_service, package_ids,
)
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import AVATARS_ARCHIVE_PINS, EXTRACTED_ROOT, REPO_ROOT, V1696_ARCHIVE_PINS, checkout_state_path, trees_overlap
from core import build_env

FLAG = "SRO_MALL_AVATARS"
REPORT_NAME = ".opensro-mall-avatars.json"
# The markers' JSON indent, for a reader comparing two runs.
MARKER_INDENT = 2
OUTPUT_SHARD = "itemdata_100000.txt"

# The later clients the avatars come from, in import order. Each owns one
# shard and one marker, so a source's off path removes only its own rows.
# The v1.696 client (owner, 2026-11-11: "we need all of them") adds the
# 264 avatars the VSRO client lacks; its pass runs second and treats every
# row already imported as existing, so a codename is imported once, from
# the earliest client that has it.
VSRO_SOURCE = {"name": "vsro", "shard": OUTPUT_SHARD, "report": REPORT_NAME, "pins": None}
V1696_PIN_FILE = V1696_ARCHIVE_PINS
V1696_SOURCE = {"name": "v1696", "shard": "itemdata_100001.txt", "report": ".opensro-mall-avatars-v1696.json",
	"pins": V1696_PIN_FILE}
# The v2.355 export's avatars (owner ask #3254): one pinned archive the
# packer wrote outside the repository, named by SRO_AVATARS_ZIP. Unset or
# absent removes this source's import and changes nothing else. Its rows
# are listed on authored boards (below), not on a later client's tabs.
AVATARS_PIN_FILE = AVATARS_ARCHIVE_PINS
AVATARS_PIN_FORMAT = avatar_archive.PIN_FORMAT
AVATARS_SOURCE = {"name": "avatars", "shard": "itemdata_100002.txt", "report": ".opensro-mall-avatars-archive.json",
	"pins": AVATARS_PIN_FILE, "zip": True, "boards": True}
SOURCES = (VSRO_SOURCE, V1696_SOURCE, AVATARS_SOURCE)
PIN_FORMAT = "opensro-vsro-archive-pins-v1"
FOLDERS = shared.FOLDERS
ITEM_MANIFEST = "itemdata.txt"
UI_TABLE = "textuisystem.txt"
CODE_PREFIX = "ITEM_MALL_AVATAR_"
EXCLUDED_WORDS = ("_TEST",)
AVATAR_TYPES = ["3", "1", "13"]
FRESH_ID_BASE = 50000
HAT_SUFFIX = "_HAT"
# Attachments take the later clients' own attachment tab (owner 2026-11-12,
# replacing the 2026-10-13 hat-tab rule once the hats and attachments
# together passed a tab's 256 slots). v1.150 ships the tab's label
# (UIIT_STT_SILKMALL_ATTACH) but not its refshoptab row, so the import
# carries the row over from the later client.
ATTACH_TAB = "MALL_AVATAR_ATTACH"
SHOP_TAB_TABLE = "refshoptab.txt"
MALL_TAB_FOR = {"MALL_AVATAR_DRESS": "MALL_AVATAR_DRESS", "MALL_AVATAR_HAT": "MALL_AVATAR_HAT", ATTACH_TAB: ATTACH_TAB}
# The silk price of every listed avatar is the v1.150 mall's own tier, not the
# later client's authored amount (owner, 2026-11-04: "same as the others"):
# the European wedding dress sells at 130 and its hat at 30, and the native
# Halloween attachment is priced 15 (mallextra.go carries the same figures).
SILK_PRICE = {"dress": "130", "hat": "30", "attach": "15"}
HAT_CODE = re.compile(r"_HAT(_|$)")
ATTACH_CODE = re.compile(r"_ATTACH(_|$)")
# Port-only, not native (owner 2026-11-12: "we need it all"): an imported
# avatar the later client never packaged or sold is listed anyway, with
# the rows the server's authored mall goods carry (mallextra.go
# authorMallPackage): a package drawn as the item, one plain scrap, the
# native silk tier. Off lists only what the later mall sold.
LIST_ALL_FLAG = "SRO_MALL_AVATARS_LIST_ALL"
KIND_TAB = {"dress": "MALL_AVATAR_DRESS", "hat": "MALL_AVATAR_HAT", "attach": ATTACH_TAB}
PACKAGE_PREFIX = "PACKAGE_"
SCRAP_ZERO_COLUMNS = 16
SCRAP_SERIAL = 28
# Port-only, not native (design comment on #3254): the archive source's
# avatars list on two authored boards in the avatar shop's group - custom
# sets, and event sets under their own board - one generated refshoptab
# row per page of MALL_SLOTS goods, page two and onward suffixed _2, _3.
# The client groups the pages by board code; without the archive neither
# board exists and the mall is exactly the native one.
BOARD_GROUP = "MALL_AVATAR_GROUP1"
BOARD_TABS = {"cu": "MALL_AVATAR_BOARD_CU", "ev": "MALL_AVATAR_BOARD_EV"}
BOARD_LABELS = {"cu": "UIIT_STT_SILKMALL_AVATAR_BOARD_CU", "ev": "UIIT_STT_SILKMALL_AVATAR_BOARD_EV"}
BOARD_LABEL_TEXT = {"cu": "Custom avatars", "ev": "Event avatars"}
EVENT_WORD = "EVENT"


# ================
# enabled
#
# Unlike the cap-110 switches this one defaults on: an unset or empty value
# is on, and only an explicit off value turns it off. An unreadable value is
# refused rather than guessed.
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# list_all_enabled
# ================
def list_all_enabled(env=None):
	return build_env.switch(LIST_ALL_FLAG, env)


# ================
# candidate
#
# A later client's avatar row. The board source takes any codename: the
# v2.355 export brands its sets instead of using ITEM_MALL_AVATAR_*.
# ================
def candidate(row, any_prefix=False):
	code = row[items.CODENAME]
	return (
		row[items.SERVICE] == later_tables.SERVICE_ON and row[items.TYPE_FIRST:items.TYPE_THIRD + 1] == AVATAR_TYPES
		and (any_prefix or code.startswith(CODE_PREFIX)) and not any(word in code for word in EXCLUDED_WORDS)
	)


# ================
# previous_targets
#
# Reads a marker's identity map. The first (Turkey-only) marker stored a
# bare number per code, which was the later identity; both forms are read.
# ================
def previous_targets(prior):
	result = {}
	for code, entry in prior.get("idMap", {}).items():
		result[code] = int(entry["target"]) if isinstance(entry, dict) else int(entry)
	return result


# ================
# select_avatars
#
# missing(row) returns the names of a row's absent resources. Identities:
# a released one first (pinned, published_ids.overlay), else a retained
# one, else the later one when free, else a fresh one.
# ================
def select_avatars(native_rows, later_rows, reserved_ids=(), previous=None, missing=lambda row: [], texts=None,
		any_prefix=False, pinned=None):
	native, later = items.index_items(native_rows), items.index_items(later_rows)
	taken = {int(row[items.IDENTITY]) for row in native_rows} | set(reserved_ids)
	previous = previous or {}
	chosen, skipped, existing = [], [], []
	for code, row in sorted(later.items()):
		if not candidate(row, any_prefix):
			continue
		if code in native:
			existing.append(code)
			continue
		absent = missing(row)
		if texts is not None and row[items.NAME_KEY] not in texts:
			absent = absent + ["name text"]
		if absent:
			skipped.append({"code": code, "missing": absent})
			continue
		chosen.append(row)
	if not chosen:
		raise ValueError("no mall avatar rows to import")
	if pinned:
		held, previous = published_ids.overlay(pinned, [row[items.CODENAME] for row in chosen], taken, previous)
		taken = published_ids.Taken(taken, held)
	targets = {}
	for row in chosen:
		code = row[items.CODENAME]
		retained = previous.get(code)
		if retained is not None and retained not in taken:
			targets[code] = retained
			taken.add(retained)
	for row in chosen:
		code, source = row[items.CODENAME], int(row[items.IDENTITY])
		if code not in targets and source not in taken:
			targets[code] = source
			taken.add(source)
	# Asked only when a code takes a fresh id (published_ids.allocate_identities).
	fresh = None
	for row in chosen:
		code = row[items.CODENAME]
		if code in targets:
			continue
		fresh = fresh_identity(fresh, taken)
		targets[code] = fresh
		taken.add(fresh)
	added = []
	for row in chosen:
		converted = list(row)
		converted[items.IDENTITY] = str(targets[row[items.CODENAME]])
		converted[items.PLACEHOLDER_NAME] = items.UNUSED
		added.append(converted)
	if len({int(row[items.IDENTITY]) for row in added}) != len(added) or any(not 0 < int(row[items.IDENTITY]) <= items.MAX_ID for row in added):
		raise ValueError("avatar identities collide or exceed the wire width")
	return added, {
		"added": len(added), "existingNative": existing, "skipped": skipped,
		"hats": sum(row[items.CODENAME].endswith(HAT_SUFFIX) for row in added),
		"idMap": {
			row[items.CODENAME]: {"source": int(later[row[items.CODENAME]][items.IDENTITY]), "target": int(row[items.IDENTITY])}
			for row in added
		},
		"preservedNativeRows": len(native_rows),
	}


# ================
# fresh_identity
#
# The next fresh identity past previous, or past FRESH_ID_BASE and every
# taken one when none was handed out yet.
# ================
def fresh_identity(previous, taken):
	fresh = max(FRESH_ID_BASE, published_ids.top(taken) + 1) if previous is None else previous
	while fresh in taken:
		fresh += 1
	return fresh


# ================
# avatar_kind
# ================
def avatar_kind(code):
	if ATTACH_CODE.search(code):
		return "attach"
	return "hat" if HAT_CODE.search(code) else "dress"


# ================
# mall_rows
#
# The rows that list the imported avatars in the Item Mall, for the avatars
# the later client's mall sold. The later price table carries one extra
# column before the amount, dropped to the native layout. The v1.150 mall
# has no attachment tab, so attachments take the hat tab (the owner's
# 2026-10-13 mall-extra rule). Silk amounts follow the native tier. Slots follow the later order, after the
# tab's present slots. Avatars with no package, no sale or no price stay
# unlisted and are reported.
# ================
def mall_rows(later, avatars, current, native_package_ids, list_all=False):
	scrap_of = {row[SCRAP_ITEM]: row[SCRAP_PACKAGE] for row in later["refscrapofpackageitem.txt"]
		if in_service(row, SCRAP_WIDTH)}
	package_row = {row[PACKAGE_CODE]: row for row in later["refpackageitem.txt"] if in_service(row, PACKAGE_WIDTH)}
	sale = {row[GOODS_PACKAGE]: (row[GOODS_TAB], int(row[GOODS_SLOT])) for row in later["refshopgoods.txt"]
		if in_service(row, GOODS_WIDTH)}
	prices = collections.defaultdict(list)
	for row in later["refpricepolicyofitem.txt"]:
		if in_service(row, MALL_PRICE_AMOUNT + 1):
			prices[row[PRICE_PACKAGE]].append(row)
	# Slots follow the present goods. The caller has already dropped a
	# later source's stale goods (without_packages): counting them walked
	# the tab upward a rebuild at a time until the one-byte slot overflowed.
	next_slot = collections.Counter()
	for row in current["refshopgoods.txt"]:
		if len(row) >= GOODS_WIDTH and row[GOODS_TAB] in MALL_TAB_FOR.values():
			next_slot[row[GOODS_TAB]] = max(next_slot[row[GOODS_TAB]], int(row[GOODS_SLOT]) + 1)
	rows = {name: [] for name, _ in MALL_TABLES}
	packages, unlisted, authored = [], [], []
	ids = AuthoredIds(later, current, native_package_ids)
	order = sorted(avatars, key=lambda row: (
		unlisted_reason(row[items.CODENAME], scrap_of, package_row, sale, prices) is not None,
		sale.get(scrap_of.get(row[items.CODENAME]), ("", 0))[1], row[items.CODENAME],
	))
	for row in order:
		code = row[items.CODENAME]
		reason = unlisted_reason(code, scrap_of, package_row, sale, prices)
		if reason is not None and list_all:
			package = author_package(rows, row, ids)
			tab = KIND_TAB[avatar_kind(code)]
			rows["refshopgoods.txt"].append(goods_row(tab, package, next_slot[tab]))
			next_slot[tab] += 1
			packages.append(package)
			authored.append(code)
			continue
		if reason is not None:
			unlisted.append({"code": code, "reason": reason})
			continue
		package = scrap_of[code]
		tab = MALL_TAB_FOR[sale[package][0]]
		if int(package_row[package][PACKAGE_ID]) in native_package_ids:
			raise ValueError(f"package identity clash: {package}")
		copy_later_package(rows, later, LaterPackage(package_row[package], prices[package], tab, next_slot[tab],
			SILK_PRICE[avatar_kind(code)]))
		next_slot[tab] += 1
		packages.append(package)
	for tab, slots in next_slot.items():
		if slots > MALL_SLOTS:
			raise ValueError(f"{tab} would hold {slots} goods; the mall's one-byte slot holds {MALL_SLOTS}")
	return rows, {"packages": packages, "listed": len(packages), "authored": authored, "unlisted": unlisted}


# ================
# attach_tab_row
#
# The attachment tab's refshoptab row as the later client authors it (its
# group, label and identity), or None when the tree already has the tab.
# The later identity is kept unless the tree uses it, then the next free
# one. Appended last, it is the avatar shop's fourth tab, as in the later
# clients, and shifts no other tab's index (mallcatalog.go numbers tabs
# by row order within a shop).
# ================
def attach_tab_row(current, later):
	if any(len(row) > TAB_CODE and row[TAB_CODE] == ATTACH_TAB for row in current):
		return None
	return carried_tab_row(current, later, ATTACH_TAB)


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
# unlisted_reason
#
# Why the later client's own mall rows cannot list an avatar, or None when
# they can: no package, a package it never sold, a tab the v1.150 mall
# lacks, or no price.
# ================
def unlisted_reason(code, scrap_of, package_row, sale, prices):
	package = scrap_of.get(code)
	if package is None or package not in package_row:
		return "no package"
	if package not in sale:
		return "not sold in the later mall"
	if MALL_TAB_FOR.get(sale[package][0]) is None:
		return "tab " + sale[package][0]
	if not prices[package]:
		return "no price"
	return None


# ================
# AuthoredIds
#
# The package identities and scrap serials an authored listing takes: past
# every one the native tree and the later client hold, so no authored row
# can collide with a shipped one or with a later package imported beside it.
# ================
class AuthoredIds:
	def __init__(self, later, current, native_package_ids):
		package_ids = set(native_package_ids)
		serials = set()
		for tables_ in (later, current):
			package_ids |= {int(row[PACKAGE_ID]) for row in tables_["refpackageitem.txt"]
				if len(row) > PACKAGE_CODE and row[PACKAGE_ID].isdigit()}
			serials |= {int(row[SCRAP_SERIAL]) for row in tables_["refscrapofpackageitem.txt"]
				if len(row) > SCRAP_SERIAL and row[SCRAP_SERIAL].isdigit()}
		# Only the built tree's names can clash: a later package this import
		# does not carry over (one it never sold) never reaches the output.
		names = {row[PACKAGE_CODE] for row in current["refpackageitem.txt"] if len(row) > PACKAGE_CODE}
		self.package_names = names
		self.next_package = max(package_ids, default=0) + 1
		self.next_serial = max(serials, default=0) + 1


# ================
# author_package
#
# The package, scrap and silk price v1.150 would carry for a one-avatar
# package it never shipped, in the later client's column layout: named,
# described and drawn as the item itself (mallextra.go authorMallPackage
# writes the same rows for an operator-listed item). price defaults to
# the avatar kind's tier; the pet import passes its tab's.
# ================
def author_package(rows, row, ids, price=None):
	code = row[items.CODENAME]
	package = PACKAGE_PREFIX + code
	if package in ids.package_names:
		raise ValueError(f"authored package {package} already exists")
	ids.package_names.add(package)
	none = ["-1", items.UNUSED] * PARAM_PAIRS
	rows["refpackageitem.txt"].append(
		["1", NATIVE_SOURCE, str(ids.next_package), package, "0", "EXPAND_TERM_ALL",
		row[items.NAME_KEY], row[items.DESCRIPTION_KEY], row[items.ICON]] + none
	)
	rows["refscrapofpackageitem.txt"].append(
		["1", NATIVE_SOURCE, package, code] + ["0"] * SCRAP_ZERO_COLUMNS + none + [str(ids.next_serial)]
	)
	silk = price if price is not None else SILK_PRICE[avatar_kind(code)]
	rows["refpricepolicyofitem.txt"].append(["1", NATIVE_SOURCE, package, SILK_CURRENCY, silk] + none)
	ids.next_package += 1
	ids.next_serial += 1
	return package


# ================
# board_of
#
# The board an archive avatar lists on: event sets keep a board of their
# own, every other set is a custom set (design comment on #3254).
# ================
def board_of(code):
	parts = code.split("_")
	return "ev" if len(parts) > 1 and parts[1] == EVENT_WORD else "cu"


# ================
# board_rows
#
# The mall rows listing the archive avatars on their boards: every avatar
# gets an authored package at the native silk tier for its kind, and the
# goods fill one board page of MALL_SLOTS at a time in codename order, so
# no tab ever passes the wire's one-byte slot. Returns the rows, the
# marker summary and the (board, tab code) pages in listing order.
# ================
def board_rows(avatars, current, native_package_ids):
	rows = {name: [] for name, _ in MALL_TABLES}
	ids = AuthoredIds({name: [] for name, _ in MALL_TABLES}, current, native_package_ids)
	per_board = collections.defaultdict(list)
	for row in sorted(avatars, key=lambda row: row[items.CODENAME]):
		per_board[board_of(row[items.CODENAME])].append(row)
	packages, pages = [], []
	for board in sorted(per_board):
		pages.extend(list_board(rows, ids, board, per_board[board], packages))
	summary = {
		"packages": packages, "listed": len(packages),
		"authored": [row[items.CODENAME] for row in avatars], "unlisted": [],
		"tabs": [tab for _, tab in pages],
	}
	return rows, summary, pages


# ================
# list_board
#
# One board's avatars, MALL_SLOTS to a page, the first page under the
# board's code and the next ones suffixed _2, _3; its (board, tab code)
# pages. Each authored package is appended to packages.
# ================
def list_board(rows, ids, board, members, packages):
	pages = []
	for page, start in enumerate(range(0, len(members), MALL_SLOTS)):
		tab = BOARD_TABS[board] if page == 0 else f"{BOARD_TABS[board]}_{page + 1}"
		pages.append((board, tab))
		packages.extend(list_page(rows, ids, tab, members[start:start + MALL_SLOTS]))
	return pages


# ================
# list_page
#
# One board page: an authored package per avatar, listed in slot order.
# ================
def list_page(rows, ids, tab, members):
	packages = [author_package(rows, row, ids) for row in members]
	rows["refshopgoods.txt"].extend(goods_row(tab, package, slot) for slot, package in enumerate(packages))
	return packages


# ================
# board_tab_rows
#
# One refshoptab row per board page, in the avatar shop's group (the
# dress tab's own group), identities past every taken one. Appended
# last, the pages shift no other tab's index.
# ================
def board_tab_rows(current, pages):
	group = next((row[TAB_GROUP] for row in current if len(row) > TAB_GROUP and row[TAB_CODE] == "MALL_AVATAR_DRESS"), BOARD_GROUP)
	taken = {int(cells[TAB_ID]) for cells in current if len(cells) > TAB_ID and cells[TAB_ID].isdigit()}
	identity = max(taken, default=0) + 1
	rows = []
	for board, code in pages:
		rows.append(["1", NATIVE_SOURCE, str(identity), code, group, BOARD_LABELS[board]])
		identity += 1
	return rows


# ================
# board_label_rows
#
# The textuisystem rows naming the board tabs, one per board (its pages
# share the label). Cells without a translation take the English text,
# as the VSRO client authors its own rows.
# ================
def board_label_rows(boards):
	return [
		["1", BOARD_LABELS[board], BOARD_LABEL_TEXT[board], "", "", BOARD_LABEL_TEXT[board], BOARD_LABEL_TEXT[board],
			BOARD_LABEL_TEXT[board], BOARD_LABEL_TEXT[board], BOARD_LABEL_TEXT[board]]
		for board in boards
	]


# ================
# strip_listing
#
# The mall rows, shop tabs and tab labels a previous build listed (its
# marker's "mall" record).
# ================
def strip_listing(variant, mall):
	strip_mall(variant, set(mall.get("packages", [])))
	strip_tabs(variant, set(mall.get("tabs", [])))
	variant_tables.strip_records(variant, UI_TABLE, set(mall.get("tabLabels", [])))


# ================
# remove_import
#
# Off (or a rebuild) drops the shard, its manifest line and its mall rows,
# so a reused variant cannot keep a previous on build.
# ================
def remove_import(variant, marker, shard):
	if marker.exists():
		strip_listing(variant, json.loads(marker.read_text(encoding="utf-8")).get("mall", {}))
	variant_tables.remove_shard(variant, ITEM_MANIFEST, shard)
	marker.unlink(missing_ok=True)


# ================
# resource_check
#
# The row's worn model, drop model and icon must exist in the later archives
# or the native tree. Deeper dependencies (meshes, textures) are verified by
# copy_asset_closure afterwards, which fails the build if one is absent.
# ================
def resource_check(archives, native_paths):
	def has(archive, path):
		return path in archives[archive][1] or path in native_paths[archive]
	def missing(row):
		absent = []
		model = row[items.MODEL].split(",")[0].strip()
		if model in ("", items.UNUSED) or not has("Data", "res/" + shared.normalized_path(model)):
			absent.append("model")
		if row[items.DROP_MODEL] in ("", items.UNUSED) or not has("Data", "res/" + shared.normalized_path(row[items.DROP_MODEL])):
			absent.append("drop model")
		if row[items.ICON] in ("", items.UNUSED) or not has("Media", "icon/" + shared.normalized_path(row[items.ICON])):
			absent.append("icon")
		return absent
	return missing


# ================
# later_text_rows
#
# The rows of one later text table. The VSRO client keeps each table in
# one file; the v1.696 client keeps a short index of shard names
# (textdata_equip&skill_150.txt, ...) under the table's own name, as
# itemdata.txt indexes its shards. A table the client does not ship
# contributes no rows (v1.696 has no textdata_new.txt).
# ================
def later_text_rows(source, name):
	return [vsro_text_row(row) for row in source.rows(name, optional=True)]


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
# vsro_text_row
#
# One text row in the VSRO layout. A v1.696 row carries a numeric text id
# after the service cell, one more language cell at the end, and "0" in
# every cell it has no translation for (read 2026-11-11 off
# SN_ITEM_MALL_AVATAR_M_TURKEY in both clients: v1.696 cell i+1 is VSRO
# cell i). The id goes, the cells shift back, and an absent translation
# takes the English name, as the VSRO client authors it. VSRO rows pass
# through unchanged.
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


# ================
# add_avatars
#
# A successful marker owns exactly one generated shard. The manifest is the
# variant's (the cap-110 import's, when it ran) and gains one line.
# ================
def add_avatars(vsro_root, native, output, source=VSRO_SOURCE):
	native, output = native.resolve(), output.resolve()
	if trees_overlap(native, output):
		raise ValueError("avatar output must be separate from the native extraction")
	marker = output / source["report"]
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		variant_tables.refuse_changed_shard(variant, source["shard"], marker, prior.get("shardSha256"))
		if not enabled():
			remove_import(variant, marker, source["shard"])
			return {"enabled": False, "added": 0}
		if not source_present(vsro_root, source):
			remove_import(variant, marker, source["shard"])
			return {"enabled": False, "added": 0, "skipped": "no later client found"}
		return import_avatars(variant, vsro_root, source, marker, prior)


# ================
# earlier_imports
#
# The rows an earlier source's shard holds, in source order: those
# avatars are already in the game, so this source skips their codenames
# as it skips native ones and keeps clear of their identities.
# ================
def earlier_imports(variant, source):
	rows = []
	for earlier in SOURCES[:source_index(source)]:
		game_path = variant_tables.text_path(earlier["shard"])
		if variant.exists(game_path):
			rows += tables.table_rows(variant.read(game_path))
	return rows


# ================
# reserved_identities
#
# The identities this source keeps clear of: every character row of the
# variant, the cap-110 shard's (above every later row and below
# FRESH_ID_BASE, reserved anyway so a clash cannot happen) and an earlier
# source's.
# ================
def reserved_identities(variant, imported_before):
	reserved = {
		int(row[1]) for name, row in published_ids.object_rows(published_ids.tree_tables(variant))
		if name.startswith("characterdata_")
	}
	other_shard = variant_tables.text_path(items.OUTPUT_SHARD)
	if variant.exists(other_shard):
		reserved |= {int(row[items.IDENTITY]) for row in tables.table_rows(variant.read(other_shard))}
	return reserved | {int(row[items.IDENTITY]) for row in imported_before}


# ================
# native_resource_paths
#
# The native archives' files, per archive, as the resource check names
# them (the normalized path inside the archive).
# ================
def native_resource_paths(variant):
	return {
		name: {shared.normalized_path(path.partition("/")[-1]) for path in variant.native.files(name)}
		for name in FOLDERS
	}


# ================
# import_avatars
#
# The on path: the source's avatars under marker-kept identities, their
# texts, resources and auras, their mall listing, the shard and its
# manifest line.
# ================
def import_avatars(variant, vsro_root, source, marker, prior):
	with ExitStack() as stack:
		archives, identities = open_archives(stack, vsro_root, source)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		imported_before = earlier_imports(variant, source)
		native_rows = shared.read_item_tables(later_tables.Archive.game(variant.native)) + imported_before
		later_rows = shared.read_item_tables(read_later)
		reserved = reserved_identities(variant, imported_before)
		native_paths = native_resource_paths(variant)
		later_texts = [
			row for name in ("textdata_equip&skill.txt", "textdata_object.txt", "textdata_new.txt")
			for row in later_text_rows(read_later, name)
		]
		base_text = variant.read(variant_tables.text_path("textdataname.txt"))
		known_text = {row[1] for row in tables.table_rows(base_text) if len(row) > 1} | {row[1] for row in later_texts if len(row) > 1}
		avatars, summary = select_avatars(
			native_rows, later_rows, reserved, previous_targets(prior),
			resource_check(archives, native_paths), known_text,
			any_prefix=bool(source.get("boards")), pinned=published_ids.published(published_ids.OBJECTS),
		)
		merged_text, missing_descriptions = items.merge_texts(base_text, later_texts, avatars)
		assets = shared.copy_asset_closure(avatars, variant, archives)
		# An earlier source's avatars take this client's auras too; native ones never do.
		effects, refused_effects, effect_assets = avatar_effects.import_effects(
			read_later.rows(avatar_effects.EFFECT_TABLE, optional=True), imported_before + avatars,
			variant, archives, native_paths["Particles"],
		)
		assets += effect_assets
		strip_listing(variant, prior.get("mall", {}))
		mall_summary = list_avatars(variant, source, read_later, avatars)
	raw_shard = variant_tables.UTF16_MARK + text_tables.table_text(avatars).encode("utf-16-le")
	variant.write(variant_tables.text_path(source["shard"]), raw_shard)
	variant.write(variant_tables.text_path("textdataname.txt"), merged_text)
	variant_tables.list_shard_last(variant, ITEM_MANIFEST, source["shard"])
	summary.update({
		"enabled": True, "format": "opensro-mall-avatars-v1", "portOnly": True, "source": source["name"],
		"laterArchiveHashes": identities, "shardSha256": sro_pk2.digest(raw_shard),
		"absentAuthoredDescriptions": missing_descriptions,
		"assets": assets, "mall": mall_summary,
		"effects": effects, "refusedEffects": refused_effects,
		"limits": [
			"Listed in the Item Mall only where the later client's mall sold them; the rest are granted by GM. No drop or event reward is added.",
			"Event copies and rows with absent resources (the Nasrun mounts) are not imported.",
			"Rendered appearance in each slot requires playtesting."
		]
	})
	write_atomically(marker, (json.dumps(summary, indent=MARKER_INDENT) + "\n").encode("utf-8"))
	return summary


# ================
# mall_tables_of
#
# The variant's four mall tables, as rows.
# ================
def mall_tables_of(variant):
	return {name: tables.table_rows(variant.read(variant_tables.text_path(name))) for name, _ in MALL_TABLES}


# ================
# append_table
#
# Appends rows to one of the variant's tables, keeping every byte before.
# ================
def append_table(variant, name, rows):
	game_path = variant_tables.text_path(name)
	variant.write(game_path, text_tables.append_rows(variant.read(game_path), rows))


# ================
# list_avatars
#
# Lists the source's avatars in the Item Mall: on the source's own boards,
# or (the later client's mall tables, when it and the native tree ship
# all four) where the later client's mall sold them. Returns the mall
# summary.
# ================
def list_avatars(variant, source, read_later, avatars):
	if source.get("boards"):
		return list_on_boards(variant, avatars)
	if all(variant.native.exists(variant_tables.text_path(name)) and read_later.has(name) for name, _ in MALL_TABLES):
		return list_as_sold(variant, source, read_later, avatars)
	return {"packages": [], "listed": 0, "unlisted": [], "note": "no mall tables in the later client or native tree"}


# ================
# list_on_boards
#
# The source's boards: its packages, a shop tab per board page and the
# boards' tab labels.
# ================
def list_on_boards(variant, avatars):
	current = mall_tables_of(variant)
	mall, mall_summary, pages = board_rows(
		avatars, current, package_ids(current),
	)
	for name, _ in MALL_TABLES:
		append_table(variant, name, mall[name])
	tabs = tables.table_rows(variant.read(variant_tables.text_path(SHOP_TAB_TABLE)))
	append_table(variant, SHOP_TAB_TABLE, board_tab_rows(tabs, pages))
	boards = sorted({board for board, _ in pages})
	mall_summary["tabLabels"] = [BOARD_LABELS[board] for board in boards]
	append_table(variant, "textuisystem.txt", board_label_rows(boards))
	return mall_summary


# ================
# list_as_sold
#
# The later client's own listing of the avatars, carried into the
# variant's mall tables, and the attachment tab when a goods row needs it.
# ================
def list_as_sold(variant, source, read_later, avatars):
	# Goods a later source listed in a previous build are stale: that
	# source strips and re-lists them after this pass. They leave the
	# tables this pass reads, so neither the slots nor the authored
	# identities walk upward a rebuild at a time.
	current = without_packages(mall_tables_of(variant), later_source_packages(variant, source))
	later_mall = {name: read_later.rows(name) for name, _ in MALL_TABLES}
	mall, mall_summary = mall_rows(
		later_mall, avatars, current, package_ids(current),
		list_all_enabled(),
	)
	for name, _ in MALL_TABLES:
		append_table(variant, name, mall[name])
	if not any(row[GOODS_TAB] == ATTACH_TAB for row in mall["refshopgoods.txt"]):
		return mall_summary
	tabs = tables.table_rows(variant.read(variant_tables.text_path(SHOP_TAB_TABLE)))
	row = attach_tab_row(tabs, read_later.rows(SHOP_TAB_TABLE, optional=True))
	if row is not None:
		append_table(variant, SHOP_TAB_TABLE, [row])
		mall_summary["tabs"] = [ATTACH_TAB]
	return mall_summary


# ================
# later_source_packages
#
# The packages every source after this one listed in its last build (its
# marker, in the variant's folder).
# ================
def later_source_packages(variant, source):
	packages = set()
	for later_source in SOURCES[source_index(source) + 1:]:
		later_marker = variant.root / later_source["report"]
		if later_marker.exists():
			packages |= set(json.loads(later_marker.read_text(encoding="utf-8")).get("mall", {}).get("packages", []))
	return packages


# ================
# source_pins
#
# The pinned archive hashes of one source: None keeps the VSRO pin file
# import_vsro_alexandria reads; another source names its own file, in the
# same format, so its archives are checked before any of them is read.
# ================
def source_pins(source):
	if source["pins"] is None:
		return None
	return pin_file.archive_pins(source["pins"])


# ================
# source_index
#
# A source's place in import order, found by its shard: each source owns
# exactly one shard, so a caller may pass an adjusted copy of a source.
# ================
def source_index(source):
	for index, known in enumerate(SOURCES):
		if known["shard"] == source["shard"]:
			return index
	raise ValueError(f"unknown avatar source shard: {source['shard']}")


# ================
# source_present
#
# A pk2 source is present when its client folder holds every archive;
# the pinned-archive source when the archive file itself is there.
# ================
def source_present(root, source):
	if root is None:
		return False
	if source.get("zip"):
		return Path(root).is_file()
	return all((Path(root) / f"{name}.pk2").is_file() for name in FOLDERS)


# ================
# open_archives
#
# One source's archives as (data, index) pairs plus the identities the
# marker records: pk2 sources mmap their client archives, the pinned
# archive comes from avatar_archive.
# ================
def open_archives(stack, root, source):
	if source.get("zip"):
		return avatar_archive.open_archive(root, source["pins"])
	archives, identities = {}, {}
	for name in FOLDERS:
		handle = stack.enter_context(open(Path(root) / f"{name}.pk2", "rb"))
		data = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
		archives[name] = (data, {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)})
		identities[name] = tables.sha256_of(data)
	return archives, identities


# ================
# add_source
#
# One source's pass: its archives are verified against its pins when the
# import is on and the client is present, then imported; an absent
# client removes the source's previous import. The pinned archive is
# verified as it is opened (avatar_archive), before any entry is read.
# ================
def add_source(root, native, output, source):
	if root is not None and enabled() and source_present(root, source) and not source.get("zip"):
		tables.require_vsro_pin(root, tuple(FOLDERS), source_pins(source))
	return add_avatars(root, native, output, source)


# ================
# v1696_root
#
# The v1.696 client folder from SRO_V1696_ROOT, or None when unset.
# ================
def v1696_root(env=None):
	value = build_env.setting(build_env.V1696_ROOT_ENV, env)
	return Path(value) if value else None


# ================
# avatars_zip
#
# The pinned avatar archive from SRO_AVATARS_ZIP, or None when unset.
# The game builds without it; the archive is never committed.
# ================
def avatars_zip(env=None):
	value = build_env.setting(build_env.AVATARS_ZIP_ENV, env)
	return Path(value) if value else None


# ================
# print_summary
#
# One enabled source's import, as main reports it.
# ================
def print_summary(summary, report):
	print(f"  Hats: {summary['hats']}; skipped: {len(summary['skipped'])}; verified resources: {len(summary['assets'])}")
	print(f"  Item Mall: {summary['mall']['listed']} listed; {len(summary['mall']['unlisted'])} unlisted")
	for entry in summary["skipped"]:
		print(f"  skipped {entry['code']}: {', '.join(entry['missing'])}")
	print(f"  Report: {report}")


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", type=Path, required=True)
	parser.add_argument("--v1696-root", type=Path, default=v1696_root(), help=f"the v1.696 client (else {build_env.V1696_ROOT_ENV})")
	parser.add_argument("--avatars-zip", type=Path, default=avatars_zip(), help=f"the pinned avatar archive (else {build_env.AVATARS_ZIP_ENV})")
	parser.add_argument("--native-extracted", type=Path, default=EXTRACTED_ROOT)
	parser.add_argument("--output-extracted", type=Path, default=checkout_state_path(REPO_ROOT, "mall-avatars", "extracted"))
	args = parser.parse_args()
	for source, root in ((VSRO_SOURCE, args.vsro_root), (V1696_SOURCE, args.v1696_root), (AVATARS_SOURCE, args.avatars_zip)):
		summary = add_source(root, args.native_extracted, args.output_extracted, source)
		print(f"[{source['name']}] Avatars: {summary['added']}; enabled: {summary['enabled']}")
		if summary["enabled"]:
			print_summary(summary, args.output_extracted / source["report"])
		elif "skipped" in summary:
			print(f"  {summary['skipped']}")
