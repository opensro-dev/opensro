"""
===========================================================================

winter_event_import.py - the Christmas event's later monsters

Port-only, not native. Off unless SRO_CHRISTMAS_EVENT is "1", "on" or
"true" when the variant builds; the server spawns these kinds behind the
same switch (action/christmas_waves.go).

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
with the kinds' (stage_kinds' extra_skills). The Devil's Spirit magic stone,
the second week's gift (progression/christmas_weekly.go), rides with them.

The third week's gift is authored here (port-only: no client has it):
the Alchemy Lucky Potion (ITEM_ETC_E261225_REINFORCE_LUCK_POTION), the
Hit Scroll's 3/3/13/1 row and timed skill with a 30-minute "luck 5" in
place of the accuracy (the Alchemy reinforce bonus the premium ticket's
buff carries), sealed (the SoX shine on its icon, "Sealed" in its
tooltip), English text of its own, and the v1.696 Unknown Liquid's icon
under a path of its own (author_luck_potion, copy_luck_icon).

The kind merge is later_world_import's (stage_kinds); the switch off
removes exactly the rows and files the marker records (reap_monsters,
reap_items).

===========================================================================
"""
from contextlib import ExitStack
import json
import mmap
import os
from pathlib import Path

import alexandria_npcs as characters
import cap110_item_import as item_import
import cap110_monsters as cap110
import cap110_skill_effects as effects
import published_ids
import import_vsro_alexandria as tables
import jupiter_import as jupiter
import later_world_import
import skilldata_enc as skill_tables
import sro_pk2
import later_tables
from prepare_client_resources import safe_target, write_atomically

FLAG = "SRO_CHRISTMAS_EVENT"
# Which Christmas event the switch runs; the winter event (blank or
# "winter") and So-Ok's Christmas Gift are the two that spawn these kinds.
MODE_ENV = "SRO_CHRISTMAS_EVENT_MODE"
SPAWNING_MODES = ("", "winter", "so_ok_2006")
ROOT_ENV = "SRO_V1696_ROOT"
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
ITEM_COLUMNS = 160
TALK_SYMBOLS = tuple(f"SN_TALK_QEV_SERVER_EVENT_QUEST_{part}" for part in "ABCDE")
ARCHIVES = ("Data", "Media", "Particles")
# The winter kinds' sound profiles: their effectsound objects (the base
# codenames their characterinfo rows name), cp949 like the native table.
SOUND_OBJECTS = ("MOB_EV_SNOWMAN", "MOB_EV_WHITEKNIGHT", "MOB_EV_PRINCESS", PANDORA_BOX)
SOUND_TABLE = "effectsound.txt"
SOUND_ENCODING = "cp949"
PIN_FILE = Path(__file__).with_name("v1696_archive_pins.json")
# Character row columns (cap110_monsters.py's layout).

SPEC = later_world_import.WorldImport(
	label="winter event",
	flag=FLAG,
	root_env=ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=MARKER,
	pin_file=PIN_FILE,
	pin_sentence="The winter monsters are built from one pinned v1.696 client; its archives are never committed.",
	region_label="winter event",
	population_files=(),
)


# ================
# flag_enabled
#
# The switch on in a mode that spawns these kinds, read the way the
# server reads it (progression/christmas_mode.go: case-insensitive, a
# blank mode is the winter event). The decoration mode (#4676) and an
# unknown mode spawn none, so the import stays off for them.
# ================
def flag_enabled(env=os.environ):
	if env.get(FLAG, "").strip().lower() not in tables.FLAG_ON:
		return False
	return env.get(MODE_ENV, "").strip().lower() in SPAWNING_MODES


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
# The variant layer's entry point (variant_later_layers.py). Off, or
# without the v1.696 client, a previous import is reaped and no archive
# is read.
# ================
def add_winter_monsters(native, out, env=os.environ):
	native, output = Path(native).resolve(), Path(out).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("winter event overlay must be separate from native extraction")
	marker = output / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	text_root = output / later_world_import.TEXT_ROOT
	root = env.get(ROOT_ENV, "").strip()
	if not flag_enabled(env) or not root:
		reap_items(output, prior)
		reap_sounds(output, prior)
		later_world_import.reap_monsters(SPEC, output, prior)
		return {"enabled": False, "reason": "off" if not flag_enabled(env) else f"{ROOT_ENV} is not set"}
	reap_sounds(output, prior)
	later_world_import.require_pin(SPEC, root, ARCHIVES, jupiter.archive_pins)
	with ExitStack() as stack:
		archives = {}
		for name in ARCHIVES:
			handle = stack.enter_context(open(Path(root) / f"{name}.pk2", "rb"))
			data = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
			archives[name] = (data, {item_import.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)})
		media = archives["Media"][0]
		index = tables.archive_index(media)

		# ================
		# read
		# ================
		read = later_tables.Archive.media(media, index)


		later = later_tables.characters(read)
		refs = {code: characters.convert_character(row) for code, row in sorted(later.items()) if admits(row)}
		if not refs:
			raise ValueError(f"the v1.696 client carries no {PREFIX}* character rows")
		later_items = {row[2]: row for row in read.rows("itemdata.txt", width=3) if len(row) > 2 and row[0] == "1"}
		luck_item, luck_skill, luck_texts = author_luck_potion(later_items, skill_tables.client_skill_rows(read))
		kinds = later_world_import.stage_kinds(SPEC.label, read, refs, text_root, prior, CHARACTER_SHARD, SKILL_SHARD,
			lambda code: code in refs, extra_skills=tuple(BALLOON_SKILLS.values()), authored_skills=(luck_skill,))
		staged = add_winter_items(native, output, read, archives, prior, later_items, (luck_item,), luck_texts)
		presentation = add_winter_presentation(output, read, set(refs))
	kinds["characterInfo"] = sorted(set(kinds["characterInfo"]) | set(presentation.pop("characterInfo")))
	summary = {"enabled": True, **kinds, **staged, **presentation, "levels": {code: int(later[code][characters.LEVEL_COLUMN]) for code in refs}}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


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
		rows.append(list(row))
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
def copy_luck_icon(output, archives):
	data, index = archives["Media"]
	entry = index.get(item_import.normalized_path(LUCK_ICON_SOURCE))
	if entry is None:
		raise ValueError(f"the v1.696 client has no icon {LUCK_ICON_SOURCE}")
	raw = sro_pk2.payload(data, entry)
	path = item_import.normalized_path("icon/" + LUCK_ICON.replace("\\", "/"))
	write_atomically(safe_target(output / item_import.FOLDERS["Media"], path), raw)
	return {"archive": "Media", "path": path, "source": "later", "sha256": sro_pk2.digest(raw)}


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
def add_winter_items(native, output, read, archives, prior, later_items, authored_items=(), authored_texts=()):
	text_root = output / later_world_import.TEXT_ROOT
	native_text = Path(native) / later_world_import.TEXT_ROOT
	rows = select_item_rows(later_items) + [list(row) for row in authored_items]
	# Items and characters share one identity space (_RefObjCommon): the
	# flake takes one no row of either table holds, this import's own
	# monsters included.
	occupied = published_ids.occupied_objects(text_root, (ITEM_SHARD,))
	allocated = published_ids.allocate(published_ids.OBJECTS, occupied, [row[2] for row in rows], prior.get("items", {}))
	for row in rows:
		row[1] = str(allocated[row[2]])
	write_atomically(safe_target(text_root, ITEM_SHARD), cap110.encode_rows(rows))
	manifest = text_root / "itemdata.txt"
	current = manifest.read_bytes() if manifest.exists() else (native_text / "itemdata.txt").read_bytes()
	names = [r[0] for r in tables.table_rows(current) if r and r[0].lower() != ITEM_SHARD]
	write_atomically(manifest, cap110.encode_rows([[name] for name in names + [ITEM_SHARD]]))
	# An authored row's icon is no file of either client: its closure is
	# its template's (native files), and its own icon is copied apart.
	authored = {row[2] for row in authored_items}
	closure_rows = [later_items[LUCK_TEMPLATE_ITEM] if row[2] in authored else row for row in rows]
	resources = item_import.copy_asset_closure(closure_rows, Path(native), output, archives, worn=False)
	if LUCK_POTION in authored:
		resources.append(copy_luck_icon(output, archives))
	name_symbols = [symbol for row in rows for symbol in (row[5], row[6])]
	later_names = {row[1]: row for row in later_text_table(read, "textdata_object.txt") if len(row) >= 10}
	later_names.update({row[1]: row for row in authored_texts})
	missing = [symbol for symbol in name_symbols if symbol not in later_names]
	if missing:
		raise ValueError(f"missing winter item texts: {missing}")
	name_path = text_root / "textdataname.txt"
	# A previous build's symbols leave too, so a renamed item leaves no row.
	write_atomically(name_path, replace_text_rows(name_path.read_bytes(), name_symbols + prior.get("itemSymbols", []),
		[native_text_layout(later_names[symbol]) for symbol in name_symbols]))
	later_talk = {row[1]: row for row in later_text_table(read, "textevent.txt") if len(row) >= 10}
	missing = [symbol for symbol in TALK_SYMBOLS if symbol not in later_talk]
	if missing:
		raise ValueError(f"missing winter talk texts: {missing}")
	event_path = text_root / "textevent.txt"
	event_raw = event_path.read_bytes() if event_path.exists() else (native_text / "textevent.txt").read_bytes()
	write_atomically(event_path, replace_text_rows(event_raw, TALK_SYMBOLS,
		[native_text_layout(later_talk[symbol]) for symbol in TALK_SYMBOLS]))
	return {
		"items": {row[2]: int(row[1]) for row in rows},
		"itemSymbols": name_symbols, "talkSymbols": list(TALK_SYMBOLS),
		"itemResources": [record for record in resources if record["source"] == "later"],
	}


# ================
# reap_items
#
# The item half of a switch off: the shard, its manifest line, the name
# and talk rows and the resources a previous build copied from the later
# archives leave; everything else stays.
# ================
def reap_items(output, prior):
	text_root = output / later_world_import.TEXT_ROOT
	(text_root / ITEM_SHARD).unlink(missing_ok=True)
	manifest = text_root / "itemdata.txt"
	if manifest.exists():
		names = [r[0] for r in tables.table_rows(manifest.read_bytes()) if r]
		kept = [name for name in names if name.lower() != ITEM_SHARD]
		if len(kept) != len(names):
			write_atomically(manifest, cap110.encode_rows([[name] for name in kept]))
	for table, key in (("textdataname.txt", "itemSymbols"), ("textevent.txt", "talkSymbols")):
		path = text_root / table
		symbols = set(prior.get(key, []))
		if symbols and path.exists():
			write_atomically(path, drop_text_rows(path.read_bytes(), symbols))
	for record in prior.get("itemResources", []):
		folder = item_import.FOLDERS.get(record.get("archive"))
		if folder:
			safe_target(output / folder, record["path"]).unlink(missing_ok=True)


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
def add_winter_presentation(output, read, codes):
	later = effects.later_characterinfo(read)
	# The Snow Slave has no row of its own: its characterdata base
	# (MOB_EV_SNOWMAN) is its profile, as are the sound objects.
	wanted = set(codes) | {later[code][1] for code in codes if code in later} | set(SOUND_OBJECTS)
	effects.join_characterinfo(output / later_world_import.TEXT_ROOT / effects.SKILL_EFFECT_TABLE, later, wanted)
	return {"characterInfo": sorted(code for code in wanted if code in later)}


# ================
# drop_sound_rules
#
# The effectsound text without the objects' rules; every other line as it
# was.
# ================
def drop_sound_rules(text, objects):
	kept = []
	for line in text.split("\r\n"):
		cells = line.split("\t")
		object_name = cells[1] if len(cells) > 1 and not cells[0] else cells[0]
		if object_name not in objects:
			kept.append(line)
	return "\r\n".join(kept)


# ================
# reap_sounds
#
# The rules a build before later_presentation joined (its marker's
# soundObjects) leave, on and off alike: the pass now owns every later
# kind's rules. The characterinfo rows leave with the monsters' own reap
# (the marker's characterInfo list).
# ================
def reap_sounds(output, prior):
	path = output / later_world_import.TEXT_ROOT / SOUND_TABLE
	objects = set(prior.get("soundObjects", []))
	if objects and path.exists():
		write_atomically(path, drop_sound_rules(path.read_bytes().decode(SOUND_ENCODING), objects).encode(SOUND_ENCODING))
