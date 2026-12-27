"""
===========================================================================

winter_event_import.py - the Christmas event's later monsters

Port-only, not native. The rows are game data, built in whenever the
pinned v1.696 client is there (SRO_V1696_ROOT), whatever the event
switch says (#4925): SRO_CHRISTMAS_EVENT and its mode decide at boot
what the server spawns and hands out (action/christmas_waves.go, the
So-ok exchange), never what the build stages. With the switch off
nothing spawns these kinds or creates these items, so the native game
is unchanged; the rows only let items a character still holds after
the event resolve, where a rebuild with the switch off used to reap
them and lock every holder out of the world.

The v1.150 client has a Christmas event (the stolen socks, event group
1) but no winter monsters. The later clients' winter event brings
three kinds, all in the pinned v1.696 client (SRO_V1696_ROOT,
hash-pinned before anything is read):

	MOB_EV_WINTER_SNOWMAN        "Snow Slave", level 1: the hunted
	                             crowd of the "Snow Slave Hunting Event"
	MOB_EV_WINTER_WHITEKNIGHT_N  "White Knight", one champion row per
	                             level band N (20 ... 130)
	MOB_EV_WINTER_PRINCESS_N     "Princess Miyene", the same bands

The same switch serves So-Ok's Christmas Gift, whose Pandora's Box
(action/pandorabox.go) opens on the box monster the v1.150 tables lack:

	MOB_EVENT_PANDORA            "Pandora's Box", level 1, 1000 HP,
	                             casting MSKILL_EVENT_PANDORA_ATTACK01
	                             as each wave lands (#4540)

Their models, materials and animations are already in the variant: the
Alexandria stage copies every VSRO Data file the native tree lacks, and
the VSRO client ships the same .bsr closures (etc/event_pandora.bsr
too). What this import adds is their character rows (converted to the
v1.150 layout in a shard of their own), the skills they name (the
native basic attack, and the box's own cast), their names and their
characterinfo rows. Rows above the server's level cap
(cap110.MAX_LEVEL) stay out. No placement: the client authors no nest
for any of them: the server lands the Snow Slaves while it snows and
the White Knight and Princess on their timetable.

The event's token rides the same switch (add_winter_items): the Snow
flake (ITEM_ETC_E091216_SNOWFLAKE, a plain 3/3/9 row the v1.150 table
takes byte for byte but its identity) with its icon and drop model, its
name and description, and So-ok's winter talk
(SN_TALK_QEV_SERVER_EVENT_QUEST_A..E, textevent). Four gifts of the
native WINTER_EVENT_2009 table ride with it: the Edenp balloons
(ITEM_EVENT_BALLOON_A_EDENP_DMG_UP / _DMG_ABS, _B_EDENP_STR / _INT),
3/3/13/1 rows whose Desc1 names a 30-minute buff skill
(SKILL_MALL_BALLOON_*_01: dru, odar, stri, inti), so the item-owned
skill lane (action/skillitemuse.go) serves them; their skills are staged
with the kinds' (stage_kinds' extra_skills). The later client gives them
the names of the Item Mall's worn balloons; here they and their skills
have texts of their own (event_text), because the worn balloons' texts
say "grants no buff" while SRO_BALLOON_BUFF_OFF is on, and a gift does
grant one. The Devil's Spirit magic stone, the second week's gift (progression/christmas_weekly.go), rides with them.

The third week's gift is authored here (port-only: no client has it):
the Alchemy Lucky Potion (ITEM_ETC_E261225_REINFORCE_LUCK_POTION), the
Hit Scroll's 3/3/13/1 row and timed skill with a 30-minute "luck 5" in
place of the accuracy (the Alchemy reinforce bonus the premium ticket's
buff carries), sealed (the SoX shine on its icon, "Sealed" in its
tooltip), English text of its own, and the v1.696 Unknown Liquid's icon
under a path of its own (author_luck_potion, copy_luck_icon).

The kind merge is later_world_import's (stage_kinds); a build without
the later client removes exactly the rows and files the marker records
(reap_monsters, reap_items).

===========================================================================
"""
from contextlib import ExitStack
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_item_import as item_import
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from core import published_ids
from vsro import import_vsro_alexandria as tables
from content import later_world_import
from core import skilldata_enc as skill_tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core.atomic_write import write_atomically
from core import build_env
from core.sro_paths import V1696_ARCHIVE_PINS

# The server's switch for the event these rows serve; it gates spawns and
# gifts at boot, never the build.
FLAG = "SRO_CHRISTMAS_EVENT"
MARKER = ".opensro-winter-event.json"
# The 240000 identity band: 210000 is the Constantinople fortress's,
# 220000 Muhan's and 230000 Styria's. One importer owns one shard file in
# a build: a layer's off reap unlinks its shard, so a shared band would
# delete the other layer's rows (test_later_shard_bands.py).
CHARACTER_SHARD = "characterdata_240000.txt"
SKILL_SHARD = "skilldata_240000.txt"
PREFIX = "MOB_EV_WINTER_"
# So-Ok's Christmas Gift's box monster: no winter prefix, the same switch.
PANDORA_BOX = "MOB_EVENT_PANDORA"
# The winter event's token and its So-ok talk (the server's
# action/christmas.go), staged beside the monsters: the snow flake's item
# row in a shard of its own, its icon and drop model, its name and
# description, and So-ok's five talk rows.
ITEM_SHARD = "itemdata_240000.txt"
# The flake, then the four balloons the winter gift table hands out
# (progression/christmas_loot.go), each with the buff skill its Desc1
# names: v1.150 has none of them.
BALLOON_SKILLS = {
	"ITEM_EVENT_BALLOON_A_EDENP_DMG_UP": "SKILL_MALL_BALLOON_A_EDENP_DMG_UP_01",
	"ITEM_EVENT_BALLOON_A_EDENP_DMG_ABS": "SKILL_MALL_BALLOON_A_EDENP_DMG_ABS_01",
	"ITEM_EVENT_BALLOON_B_EDENP_STR": "SKILL_MALL_BALLOON_B_EDENP_STR_01",
	"ITEM_EVENT_BALLOON_B_EDENP_INT": "SKILL_MALL_BALLOON_B_EDENP_INT_01",
}
# The texts the gifts share with the mall's worn balloons in the later
# client (balloon_import.BALLOON_TEXT_PREFIX), and the gifts' own here.
MALL_BALLOON_TEXT = "SN_ITEM_MALL_BALLOON_"
EVENT_BALLOON_TEXT = "SN_ITEM_EVENT_BALLOON_"
# The second week's gift: the Devil's Spirit magic stone (3/3/11/7,
# MATTR_NASRUN_UMDU), whose option the server's catalog adds.
SPIRIT_STONE = "ITEM_MALL_NASRUN_ARCHEMY_MAGICSTONE_UMDU"
ITEMS = ("ITEM_ETC_E091216_SNOWFLAKE", *BALLOON_SKILLS, SPIRIT_STONE)
ITEM_RARITY = 15
# The item class: zero, so a sealed potion names no Star/Moon/Sun tier
# (the client's tooltip says "Sealed" for a sealed item without a class).
ITEM_CLASS = 61
ITEM_CLASS_NONE = "0"
ITEM_ICON = 54
# The sealed (SoX) rarity: the client lays the rare shine over the icon
# and writes the name in gold (CSOItemData_IsRare, item-slot-effects.ts).
# Native consumables carry it too (the pet collars, harnesses and charms).
ITEM_RARITY_SEALED = "2"
ITEM_PARAM_DESCRIPTION = 119
# The third week's gift, authored from the Hit Scroll (author_luck_potion).
LUCK_POTION = "ITEM_ETC_E261225_REINFORCE_LUCK_POTION"
LUCK_SKILL = "SKILL_ETC_E261225_REINFORCE_LUCK_POTION_01"
LUCK_SKILL_BASIC_CODE = "SKILL_ETC_E261225_REINFORCE_LUCK_POTION"
LUCK_TEMPLATE_ITEM = "ITEM_ETC_E051123_HIT_SCROLL"
LUCK_TEMPLATE_SKILL = "SKILL_ETC_E051123_HIT_SCROLL_01"
LUCK_NAME = "SN_ITEM_ETC_E261225_REINFORCE_LUCK_POTION"
LUCK_DESCRIPTION = LUCK_NAME + "_TT_DESC"
# Its icon: the v1.696 Unknown Liquid's (the Devil's Spirit alchemy
# stone 04), copied under the potion's own path so this import owns its
# copy (its off path deletes it) and never the Spirit import's file.
LUCK_ICON = "item\\etc\\e261225_alchemy_lucky_potion.ddj"
LUCK_ICON_SOURCE = "icon/item/etc/etc_nasrun_archemy_stone_04.ddj"
LUCK_ENGLISH = "Alchemy Lucky Potion"
LUCK_ENGLISH_DESCRIPTION = "When the potion is used, the success rate of item reinforcement increases by 5% for 30 minutes."
LUCK_KOREAN = "\uc5f0\uae08 \ud589\uc6b4\uc758 \ubb3c\uc57d"
LUCK_DURATION_MS = 30 * 60 * 1000
LUCK_PERCENT = 5
# Skill row columns: the replacement group, the codename, the Korean name,
# the basic code, the overlap word, the icon, name and description, and
# the parameter words (the cbuf program from column 69).
SKILL_GROUP, SKILL_CODENAME, SKILL_KOREAN, SKILL_BASIC_CODE = 2, 3, 4, 5
SKILL_OVERLAP, SKILL_ICON, SKILL_NAME, SKILL_DESCRIPTION = 18, 61, 62, 64
SKILL_PARAMS_FIRST, SKILL_COLUMNS = 69, 118
# An item row's name and description symbols; a text row's own symbol.
ITEM_NAME, ITEM_DESCRIPTION = 5, 6
TEXT_SYMBOL = 1
ITEM_COLUMNS = 160
TALK_SYMBOLS = tuple(f"SN_TALK_QEV_SERVER_EVENT_QUEST_{part}" for part in "ABCDE")
ARCHIVES = ("Data", "Media", "Particles")
# The winter kinds' sound profiles: their effectsound objects (the base
# codenames their characterinfo rows name), cp949 like the native table.
SOUND_OBJECTS = ("MOB_EV_SNOWMAN", "MOB_EV_WHITEKNIGHT", "MOB_EV_PRINCESS", PANDORA_BOX)
# The tables the import lays rows in, and the archive its icon lands in.
ITEM_INDEX = "itemdata.txt"
NAME_TABLE = "textdataname.txt"
EVENT_TABLE = "textevent.txt"
MEDIA = "Media"
PIN_FILE = V1696_ARCHIVE_PINS
# Character row columns (cap110_monsters.py's layout).

SPEC = later_world_import.WorldImport(
	label="winter event",
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=PIN_FILE,
	pin_sentence="The winter monsters are built from one pinned v1.696 client; its archives are never committed.",
	region_label="winter event",
	population_files=(),
)


# ================
# admits
#
# One later character row against the import: a winter event monster,
# or the Pandora's Box monster, at or below the server's level cap.
# ================
def admits(row):
	code = row[characters.CODENAME_COLUMN]
	return (code.startswith(PREFIX) or code == PANDORA_BOX) and int(row[characters.LEVEL_COLUMN]) <= cap110.MAX_LEVEL


# ================
# add_winter_monsters
#
# The variant layer's entry point (variant_later_layers.py). Without the
# v1.696 client a previous import is reaped and no archive is read; with
# it the rows are staged whatever the event switch says (#4925).
# ================
def add_winter_monsters(native, out, env=None):
	with later_world_import.open_variant(SPEC.label, native, out) as variant:
		return stage_winter(variant, env)


# ================
# stage_winter
# ================
def stage_winter(variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	root = build_env.setting(build_env.V1696_ROOT_ENV, env)
	if not root:
		reap_items(variant, prior)
		later_world_import.reap_monsters(SPEC, variant, prior)
		return {"enabled": False, "reason": f"{build_env.V1696_ROOT_ENV} is not set"}
	later_world_import.require_pin(SPEC, root, ARCHIVES)
	with ExitStack() as stack:
		archives = {name: item_archive(stack, root, name) for name in ARCHIVES}
		read = later_tables.Archive.media(archives["Media"][0], tables.archive_index(archives["Media"][0]))
		later = later_tables.characters(read)
		refs = {code: characters.convert_character(row) for code, row in sorted(later.items()) if admits(row)}
		if not refs:
			raise ValueError(f"the v1.696 client carries no {PREFIX}* character rows")
		later_items = {row[2]: row for row in read.rows(ITEM_INDEX, width=3) if len(row) > 2 and row[0] == "1"}
		luck_item, luck_skill, luck_texts = author_luck_potion(later_items, skill_tables.client_skill_rows(read))
		kinds = later_world_import.stage_kinds(SPEC.label, read, refs, variant, prior, CHARACTER_SHARD, SKILL_SHARD,
			lambda code: code in refs, extra_skills=tuple(BALLOON_SKILLS.values()), authored_skills=(luck_skill,))
		name_balloon_skills_apart(variant)
		staged = add_winter_items(variant, (read, archives), prior, later_items, ((luck_item,), luck_texts))
		presentation = add_winter_presentation(variant, read, set(refs))
	kinds["characterInfo"] = sorted(set(kinds["characterInfo"]) | set(presentation.pop("characterInfo")))
	summary = {"enabled": True, **kinds, **staged, **presentation, "levels": {code: int(later[code][characters.LEVEL_COLUMN]) for code in refs}}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# item_archive
#
# One v1.696 archive and its normalized index, open until stack closes:
# an entry of the asset closure's archive map (rigid_import's too).
# ================
def item_archive(stack, root, name):
	handle = stack.enter_context(open(Path(root) / f"{name}.pk2", "rb"))
	data = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
	return data, {item_import.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}


# ================
# later_text_table
#
# One later text table's rows, through its shard manifest when the
# later client splits it (textdata_object.txt, textevent.txt). The
# shard owner joins wrapped rows per file, never across two shards.
# ================
def later_text_table(read, name):
	return [later_world_import.later_text_row(row) for row in read.rows(name, joined_rows)]


# ================
# joined_rows
#
# The later tables' rows with multi-line cells joined: a physical line
# that does not open with a service cell continues the previous row's
# last cell (So-ok's QUEST_A and QUEST_C), joined with the literal "\n"
# the v1.150 talk text uses.
# ================
def joined_rows(raw):
	rows = []
	for row in tables.table_rows(raw):
		if rows and not (len(row) > 2 and row[0] in ("0", "1")):
			rows[-1][-1] += "\\n" + row[0]
			rows[-1].extend(row[1:])
		else:
			rows.append(list(row))
	return rows


# ================
# native_text_layout
#
# A later text row in the v1.150 name and event tables' layout, English
# in column 8 (stage_kinds' mapping).
# ================
def native_text_layout(row):
	return [row[0], row[1], row[2], "", "", row[5], row[4], row[7], row[8], row[9], ""]


# ================
# drop_text_rows
#
# The table's bytes without the symbols' rows, every other line exactly
# as it was: a row's continuation lines (a multi-line cell) leave with it,
# and no other row is parsed or re-encoded, so their text stays byte for
# byte (the English completion catalog pins the Korean it translated).
# ================
def drop_text_rows(raw, symbols):
	text = tables.decode_table(raw)
	kept, dropping = [], False
	for line in text.splitlines(keepends=True):
		cells = line.split("\t")
		if len(cells) > 2 and cells[0].lstrip("﻿") in ("0", "1"):
			dropping = cells[1] in symbols
		if not dropping:
			kept.append(line)
	return b"\xff\xfe" + "".join(kept).lstrip("﻿").encode("utf-16-le")


# ================
# replace_text_rows
#
# The table with the symbols' previous rows dropped and the new ones
# appended, so a rebuild never doubles a row.
# ================
def replace_text_rows(raw, symbols, rows):
	return characters.append_rows(drop_text_rows(raw, set(symbols)), rows)


# ================
# event_text
#
# A gift balloon's own symbol for a text it shares with the mall's worn
# balloon; any other symbol as it is.
# ================
def event_text(symbol):
	return symbol.replace(MALL_BALLOON_TEXT, EVENT_BALLOON_TEXT, 1)


# ================
# with_event_texts
#
# The later texts by symbol, with each worn balloon's text a second time
# under the gift's own symbol.
# ================
def with_event_texts(texts):
	own = {}
	for symbol, row in texts.items():
		if symbol.startswith(MALL_BALLOON_TEXT):
			own[event_text(symbol)] = [*row[:TEXT_SYMBOL], event_text(symbol), *row[TEXT_SYMBOL + 1:]]
	return {**texts, **own}


# ================
# name_balloon_skills_apart
#
# The staged buff skills name the gifts' own texts, as the gifts do.
# ================
def name_balloon_skills_apart(variant):
	path = variant_tables.text_path(SKILL_SHARD)
	text = tables.decode_table(variant.read(path)).lstrip("\ufeff")
	named = text.replace(MALL_BALLOON_TEXT, EVENT_BALLOON_TEXT)
	variant.write(path, variant_tables.UTF16_MARK + named.encode("utf-16-le"))


# ================
# stale_symbols
#
# A previous build's symbols whose rows may leave. An older build recorded
# the worn balloons' symbols too: those rows are the avatar import's.
# ================
def stale_symbols(prior):
	return [symbol for symbol in prior.get("itemSymbols", []) if not symbol.startswith(MALL_BALLOON_TEXT)]


# ================
# select_item_rows
#
# The ITEMS rows of the later item table (codename to row), in ITEMS
# order, as copies. A missing or short row refuses, and so does a
# balloon naming another skill than the one staged for it: either would
# hand out an item the client cannot name or whose use finds no skill.
# ================
def select_item_rows(later_items):
	rows = []
	for code in ITEMS:
		row = later_items.get(code)
		if row is None or len(row) != ITEM_COLUMNS:
			raise ValueError(f"the v1.696 client has no item row {code}")
		if code in BALLOON_SKILLS and row[ITEM_PARAM_DESCRIPTION] != BALLOON_SKILLS[code]:
			raise ValueError(f"item row {code} names skill {row[ITEM_PARAM_DESCRIPTION]!r}, want {BALLOON_SKILLS[code]}")
		own = list(row)
		own[ITEM_NAME], own[ITEM_DESCRIPTION] = event_text(row[ITEM_NAME]), event_text(row[ITEM_DESCRIPTION])
		rows.append(own)
	return rows


# ================
# author_luck_potion
#
# The Alchemy Lucky Potion (port-only, no client has it), built from the
# later client's Hit Scroll: its 3/3/13/1 item row with the potion's own
# codename, name symbols, icon, sealed rarity (the SoX shine on its icon)
# without an item class (its tooltip says "Sealed", no tier) and skill,
# and its timed
# skill (the cbuf/dura program the item-owned skill lane admits) with one
# "luck 5" in place of the accuracy words, a replacement group of its own
# (one above every later group, so no other buff replaces it) and no
# overlap word (it blocks no casting state). Returns the item row, the
# skill row (stage_kinds gives it its identity) and the two text rows in
# the later layout. A missing template refuses.
# ================
def author_luck_potion(later_items, client_skills):
	template = later_items.get(LUCK_TEMPLATE_ITEM)
	if template is None or len(template) != ITEM_COLUMNS:
		raise ValueError(f"the v1.696 client has no item row {LUCK_TEMPLATE_ITEM}")
	skills = [row for row in client_skills if len(row) == SKILL_COLUMNS and row[0] == "1"]
	skill_template = next((row for row in skills if row[SKILL_CODENAME] == LUCK_TEMPLATE_SKILL), None)
	if skill_template is None:
		raise ValueError(f"the v1.696 client has no skill row {LUCK_TEMPLATE_SKILL}")
	item = list(template)
	item[2], item[3], item[5], item[6] = LUCK_POTION, LUCK_KOREAN, LUCK_NAME, LUCK_DESCRIPTION
	item[ITEM_ICON], item[ITEM_PARAM_DESCRIPTION] = LUCK_ICON, LUCK_SKILL
	item[ITEM_RARITY], item[ITEM_CLASS] = ITEM_RARITY_SEALED, ITEM_CLASS_NONE
	skill = list(skill_template)
	skill[SKILL_GROUP] = str(max(int(row[SKILL_GROUP]) for row in skills) + 1)
	skill[SKILL_CODENAME], skill[SKILL_KOREAN], skill[SKILL_BASIC_CODE] = LUCK_SKILL, LUCK_KOREAN, LUCK_SKILL_BASIC_CODE
	skill[SKILL_OVERLAP] = "0"
	skill[SKILL_ICON], skill[SKILL_NAME], skill[SKILL_DESCRIPTION] = LUCK_ICON, LUCK_NAME, LUCK_DESCRIPTION
	program = [param_word("cbuf"), param_word("dura"), LUCK_DURATION_MS, param_word("luck"), LUCK_PERCENT]
	skill[SKILL_PARAMS_FIRST:SKILL_COLUMNS] = [str(word) for word in program] + ["0"] * (SKILL_COLUMNS - SKILL_PARAMS_FIRST - len(program))
	texts = [
		["1", LUCK_NAME, LUCK_KOREAN, "", *([LUCK_ENGLISH] * 11)],
		["1", LUCK_DESCRIPTION, LUCK_KOREAN, "", *([LUCK_ENGLISH_DESCRIPTION] * 11)],
	]
	return item, skill, texts


# ================
# copy_luck_icon
#
# The potion's icon: the v1.696 Unknown Liquid's bytes written under the
# potion's own path, recorded as a later resource so the off path deletes
# this copy alone. A missing source refuses.
# ================
def copy_luck_icon(variant, archives):
	data, index = archives["Media"]
	entry = index.get(item_import.normalized_path(LUCK_ICON_SOURCE))
	if entry is None:
		raise ValueError(f"the v1.696 client has no icon {LUCK_ICON_SOURCE}")
	raw = sro_pk2.payload(data, entry)
	path = item_import.normalized_path("icon/" + LUCK_ICON.replace("\\", "/"))
	variant.write(f"{MEDIA}/{path}", raw)
	return {"archive": MEDIA, "path": path, "source": "later", "sha256": sro_pk2.digest(raw)}


# ================
# param_word
#
# A skill parameter's four-letter code as the table's decimal word
# ("cbuf" is 1667396966).
# ================
def param_word(code):
	return int.from_bytes(code.encode("ascii"), "big")


# ================
# add_winter_items
#
# The snow flake's row under a marker-kept identity no published item or
# character holds, its resources (native files first, then the later archives), its
# name rows, and So-ok's talk rows. A missing row or text refuses: a
# half import would hand out an item the client cannot name.
# ================
def add_winter_items(variant, source, prior, later_items, authored=((), ())):
	read, archives = source
	authored_items, authored_texts = authored
	rows = select_item_rows(later_items) + [list(row) for row in authored_items]
	# Items and characters share one identity space (_RefObjCommon): the
	# flake takes one no row of either table holds, this import's own
	# monsters included.
	occupied = published_ids.occupied_objects(variant, (ITEM_SHARD,))
	allocated = published_ids.allocate(published_ids.OBJECTS, occupied, [row[2] for row in rows], prior.get("items", {}))
	for row in rows:
		row[1] = str(allocated[row[2]])
	variant.write(variant_tables.text_path(ITEM_SHARD), cap110.encode_rows(rows))
	variant_tables.list_shard_last(variant, ITEM_INDEX, ITEM_SHARD)
	# An authored row's icon is no file of either client: its closure is
	# its template's (native files), and its own icon is copied apart.
	authored_codes = {row[2] for row in authored_items}
	closure_rows = [later_items[LUCK_TEMPLATE_ITEM] if row[2] in authored_codes else row for row in rows]
	resources = item_import.copy_asset_closure(closure_rows, variant, archives, worn=False)
	if LUCK_POTION in authored_codes:
		resources.append(copy_luck_icon(variant, archives))
	name_symbols = [symbol for row in rows for symbol in (row[ITEM_NAME], row[ITEM_DESCRIPTION])]
	later_names = {row[1]: row for row in later_text_table(read, "textdata_object.txt") if len(row) >= 10}
	later_names = with_event_texts(later_names)
	later_names.update({row[1]: row for row in authored_texts})
	missing = [symbol for symbol in name_symbols if symbol not in later_names]
	if missing:
		raise ValueError(f"missing winter item texts: {missing}")
	# A previous build's symbols leave too, so a renamed item leaves no row.
	replace_table_rows(variant, NAME_TABLE, name_symbols + stale_symbols(prior),
		[native_text_layout(later_names[symbol]) for symbol in name_symbols])
	later_talk = {row[1]: row for row in later_text_table(read, EVENT_TABLE) if len(row) >= 10}
	missing = [symbol for symbol in TALK_SYMBOLS if symbol not in later_talk]
	if missing:
		raise ValueError(f"missing winter talk texts: {missing}")
	replace_table_rows(variant, EVENT_TABLE, TALK_SYMBOLS, [native_text_layout(later_talk[symbol]) for symbol in TALK_SYMBOLS])
	return {
		"items": {row[2]: int(row[1]) for row in rows},
		"itemSymbols": name_symbols, "talkSymbols": list(TALK_SYMBOLS),
		"itemResources": [record for record in resources if record["source"] == "later"],
	}


# ================
# replace_table_rows
#
# One text table with symbols' rows replaced by rows (replace_text_rows).
# ================
def replace_table_rows(variant, name, symbols, rows):
	game_path = variant_tables.text_path(name)
	variant.write(game_path, replace_text_rows(variant.read(game_path), symbols, rows))


# ================
# reap_items
#
# The item half of a switch off: the shard, its manifest line, the name
# and talk rows and the resources a previous build copied from the later
# archives leave; everything else stays.
# ================
def reap_items(variant, prior):
	variant_tables.remove_shard(variant, ITEM_INDEX, ITEM_SHARD)
	for table, listed in ((NAME_TABLE, stale_symbols(prior)), (EVENT_TABLE, prior.get("talkSymbols", []))):
		game_path = variant_tables.text_path(table)
		symbols = set(listed)
		if symbols and variant.laid_file(game_path) is not None:
			variant.write(game_path, drop_text_rows(variant.read(game_path), symbols))
	variant_tables.remove_later_assets(variant, prior.get("itemResources", []))


# ================
# add_winter_presentation
#
# The kinds' characterinfo rows, without which the build gives them the
# first characterinfo row's profile (a Chinese man: his death scream on
# a Snow Slave). stage_kinds joins the rows of the staged kinds; this
# adds the base rows they name (MOB_EV_SNOWMAN) and the profile objects,
# cut to the native record. Their sound rules, and every file the rows
# name, are later_presentation's: the variant's last pass joins them for
# every import's kinds.
# ================
def add_winter_presentation(variant, read, codes):
	later = effects.later_characterinfo(read)
	# The Snow Slave has no row of its own: its characterdata base
	# (MOB_EV_SNOWMAN) is its profile, as are the sound objects.
	wanted = set(codes) | {later[code][1] for code in codes if code in later} | set(SOUND_OBJECTS)
	effects.join_characterinfo(variant, later, wanted)
	return {"characterInfo": sorted(code for code in wanted if code in later)}
