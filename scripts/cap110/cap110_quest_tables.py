"""
===========================================================================

cap110_quest_tables.py - the Blue Berserk chains' quest rows and texts

Port-only, not native. The four Blue Berserk chains (the Army / Military Tests
of levels 95 and 100 for both races, 28 quests, and the Alexandria steps of
levels 105 and 110, 24 quests) are absent from the v1.150 quest tables, and
most of their dialog has no English there. This tool imports, from the later
(VSRO) client:

	- the 52 quest rows (questdata.txt, ids 346 to 666: no id is used in v1.150),
	- their 52 contents rows (questcontentsdata.txt; the later table has four
	  more trailing columns than the v1.150 layout, which are dropped),
	- their 52 rows of the game guide (gameguidedata.txt),
	- the quest strings: names, pay lines, objectives, dialog and the NPC lines
	  (three later files, merged into the one textquest.txt the v1.150 client reads).

The v1.150 text holds many of these keys with a blank English column (the content
never shipped); a blank row is replaced by the later client's whole row, a row that
has English keeps it, absent keys are appended: native text never changes.

Not imported: refqusetreward.txt (a server-side table the v1.150 client does not
have; the quests' rewards are carried by the port's own quest specs) and
worldmapguidedata.txt (not read by the port).

These are the quests themselves, so they follow the quest switch:
SRO_CAP110_QUESTS with the max level at the chains' own band (95 and up,
cap110_quest_monsters owns the one switch, #5013). The Alexandria steps collect
and deliver quest items that build only from 105 (cap110_quest_items), so below
that their rows stay out: a quest row without its items refuses the GameWorld's
boot (quest/definitions.go). Off, the tool removes the
rows and restores the replaced text lines, so a reused variant cannot retain
them. No retail table is committed to Git.

===========================================================================
"""
import argparse
import json
import mmap
import re
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_blue_berserk as blue
from cap110 import cap110_quest_items as quest_items
from cap110 import cap110_quest_monsters as quest_monsters
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from content import arabia_quest_tables

MARKER = ".opensro-cap110-quest-tables.json"
FORMAT = "opensro-cap110-quest-tables-v1"
QUEST_CODE = re.compile(r"QNO_(CH|EU)_HWAN_|QNO_SD_HW_")
# The Alexandria steps (105 and 110), admitted only with their quest items.
ALEXANDRIA_CODE = re.compile(r"QNO_SD_HW_")
TEXT_FILE = "textquest.txt"
TEXT_SOURCES = ("textquest_queststring.txt", "textquest_speech&name.txt", "textquest_otherstring.txt")
# Symbols the quests use that their own key pattern does not cover: the Alexandria
# NPCs' conversation openers and the inventory-full line the 100 chain borrows.
EXTRA_SYMBOLS = ("SN_NPC_SD_M_AREA_SENMUTE_QS", "SN_NPC_SD_M_AREA_LENENUNE_QS", "SN_TALK_QNO_TQ_BAEKRYEONG_4_09")
CONTENTS_COLUMNS = 13
# Table, the column naming a row, and whether a row belongs to the quests by its key
# or by any of its fields (the game guide names the quest in a symbol column).
QUEST_TABLE, CONTENTS_TABLE, GUIDE_TABLE = "questdata.txt", "questcontentsdata.txt", "gameguidedata.txt"
KEYS = {QUEST_TABLE: 2, CONTENTS_TABLE: 0, GUIDE_TABLE: 1}
ID_COLUMN = {QUEST_TABLE: 1}
enabled = quest_monsters.enabled


# ================
# is_quest_row
#
# alexandria admits the 105/110 steps; without it only the 95/100 chains.
# ================
def is_quest_row(name, row, alexandria=True):
	text = "\t".join(row) if name == GUIDE_TABLE else (row[KEYS[name]] if len(row) > KEYS[name] else "")
	return bool(QUEST_CODE.search(text)) and (alexandria or not ALEXANDRIA_CODE.search(text))


# ================
# quest_rows
#
# The rows of the three tables to append: the later client's quest rows whose
# key the variant lacks, in the variant's layout. A quest id the variant uses
# for another quest refuses (none does today).
# ================
def quest_rows(later, variant, alexandria=True):
	out = {}
	for name, key in KEYS.items():
		have = {row[key] for row in variant[name] if len(row) > key}
		chosen = [row for row in later[name] if is_quest_row(name, row, alexandria) and row[key] not in have]
		if name == CONTENTS_TABLE:
			chosen = [row[:CONTENTS_COLUMNS] for row in chosen]
		out[name] = chosen
	taken = {row[ID_COLUMN[QUEST_TABLE]] for row in variant[QUEST_TABLE] if len(row) > 1}
	clash = sorted(row[1] for row in out[QUEST_TABLE] if row[1] in taken)
	if clash:
		raise ValueError("a quest id is used by another quest in the variant: " + ", ".join(clash))
	if not out[QUEST_TABLE]:
		raise ValueError("the later client holds none of the Blue Berserk quests")
	return out


# ================
# text_symbols
#
# Every key of the three later quest string files that names one of the quests,
# plus the extra symbols, in file order.
# ================
def text_symbols(later_texts):
	found = []
	for rows in later_texts:
		found += [row[characters.TEXT_KEY_COLUMN] for row in rows if len(row) > characters.TEXT_ENGLISH_COLUMN + 1
			and (QUEST_CODE.search(row[characters.TEXT_KEY_COLUMN]) or row[characters.TEXT_KEY_COLUMN] in EXTRA_SYMBOLS)]
	return tuple(dict.fromkeys(found))


# ================
# remove_owned
#
# What a previous on build left: the appended rows of the three tables, and the
# text (appended lines leave, replaced lines come back).
# ================
def remove_owned(variant, prior):
	for name, keys in prior.get("rows", {}).items():
		game_path = variant_tables.text_path(name)
		if variant.laid_file(game_path) is not None:
			variant.write(game_path, arabia_quest_tables.drop_rows(variant.read(game_path), KEYS[name], set(keys), prior["ended"][name]))
	record = prior.get("text")
	game_path = variant_tables.text_path(TEXT_FILE)
	if record and variant.laid_file(game_path) is not None:
		variant.write(game_path, blue.restore_text(variant.read(game_path), set(record["appended"]), record["replaced"]))


# ================
# add_quest_tables
# ================
def add_quest_tables(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("quest table overlay must be separate from native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if marker.exists():
			remove_owned(variant, prior)
			marker.unlink()
		if not enabled():
			return {"enabled": False}
		with open(Path(vsro_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
			return stage_quest_tables(variant, media, marker)


# ================
# stage_quest_tables
#
# The on path; see add_quest_tables. media is the later client's open
# Media archive.
# ================
def stage_quest_tables(variant, media, marker):
	read = later_tables.Archive.media(media, tables.archive_index(media))
	later = {name: read.rows(name) for name in KEYS}
	current = {name: tables.table_rows(variant.read(variant_tables.text_path(name))) for name in KEYS}
	new_rows = quest_rows(later, current, quest_items.enabled())
	later_texts = [read.rows(name) for name in TEXT_SOURCES]
	symbols = text_symbols(later_texts)
	by_key = {row[characters.TEXT_KEY_COLUMN]: row for rows in later_texts for row in rows if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
	text_path = variant_tables.text_path(TEXT_FILE)
	raw, appended, replaced = blue.fill_text(variant.read(text_path), by_key, symbols)
	ended = {}
	for name, rows in new_rows.items():
		base = variant.read(variant_tables.text_path(name))
		ended[name] = tables.decode_table(base).endswith("\n")
		variant.write(variant_tables.text_path(name), characters.append_rows(base, rows))
	variant.write(text_path, raw)
	summary = {"enabled": True, "format": FORMAT, "portOnly": True,
		"quests": sorted(row[2] for row in new_rows[QUEST_TABLE]),
		"rows": {name: [row[KEYS[name]] for row in rows] for name, rows in new_rows.items()}, "ended": ended,
		"text": {"appended": appended, "replaced": replaced}, "textSymbols": len(symbols),
		"laterArchiveHash": tables.sha256_of(media)}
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
	# Off, add_quest_tables only removes its owned outputs and reads no archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	summary = add_quest_tables(args.vsro_root, args.native_root, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("rows", "text", "quests", "ended")}, indent=2))
