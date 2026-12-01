"""
===========================================================================

temple_quest_tables.py - the four Collection Book theme-reward quests (#4933)

Native v1.188 (research/findings/forgotten-world-collection-quests-v1188.md),
behind SRO_CAP110_TEMPLE through the build: the v1.188 server runs these four
one-time quests as Lua chunks in its quest script, and the v1.150 client never
shipped them. Each is given and turned in by one NPC, is done when one
Collection Book theme holds all eight of its talismans, and pays one of
fourteen weapons the player picks. This tool imports, from the later (VSRO)
client:

	- the four quest rows (questdata.txt, ids 717, 757, 784 and 799; no id is
	  used in v1.150),
	- their four contents rows (questcontentsdata.txt; the later table has four
	  more trailing columns than the v1.150 layout, which are dropped),
	- their four rows of the game guide (gameguidedata.txt), plus the
	  region header (depth 0) each one sits under, 210000-240000, whose
	  titles come from the later help strings (texthelp.txt): without its
	  header the client refuses the whole guide ("Orphan quest guide
	  article"),
	- the quest strings: the name, pay and condition lines, the notify name
	  and condition, the contents line and the seven talk lines, plus each
	  giver's conversation opener (three later files, merged into the one
	  textquest.txt the v1.150 client reads).

The v1.150 text holds some of these keys with a blank English column; a blank
row is replaced by the later client's whole row, a row that has English keeps
it, absent keys are appended: native text never changes.

The selection is the QUEST_CODE's four codenames, never every QNO_FW_*: the
rest of the Forgotten World's quests are outside this slice. A quest whose
giver or rewards the build does not carry is left out whole, rows and text
alike (the rewards join the questdata row, so a half row would pay nothing):

	QNO_FW_GS1_001  its degree-10 weapons need SRO_CAP110_ITEMS
	QNO_FW_RS1_001  its degree-11 weapons need SRO_CAP110_ITEMS, and its giver
	                NPC_SD_M_AREA_SENMUTE stands only under SRO_ALEXANDRIA

Everything follows the temple switch (SRO_CAP110_TEMPLE), the switch that
ships the Collection Book the quests complete. Off, the tool removes the rows
and restores the replaced text lines, so a reused variant cannot retain them.
No retail table is committed to Git.

Not imported: refqusetreward.txt (a server-side table the v1.150 client does
not have; the quests' rewards are carried by the port's own quest specs) and
worldmapguidedata.txt (not read by the port).

===========================================================================
"""
import argparse
from dataclasses import dataclass
import json
import mmap
import os
from pathlib import Path
import re

import alexandria_npcs as characters
import cap110_blue_berserk as blue
import import_vsro_alexandria as tables
import cap110_item_import as item_import
import later_items_import
import later_tables
import temple_talisman_import as temple
from prepare_client_resources import safe_target, write_atomically

MARKER = ".opensro-temple-quest-tables.json"
TEXT_ROOT = Path("Media_extracted") / tables.TEXTDATA
FORMAT = "opensro-temple-quest-tables-v1"
# The four codenames this tool owns, and nothing else: the later QNO_FW_*
# quests wait for the rest of #4933.
QUEST_CODE = re.compile(r"QNO_FW_(RB1|BA1|GS1|RS1)_001(?!\d)")
TEXT_FILE = "textquest.txt"
TEXT_SOURCES = ("textquest_queststring.txt", "textquest_speech&name.txt", "textquest_otherstring.txt")
CONTENTS_COLUMNS = 13
# Table, the column naming a row, and whether a row belongs to the quests by its
# key or by any of its fields (the game guide names the quest in a symbol column).
QUEST_TABLE, CONTENTS_TABLE, GUIDE_TABLE = "questdata.txt", "questcontentsdata.txt", "gameguidedata.txt"
KEYS = {QUEST_TABLE: 2, CONTENTS_TABLE: 0, GUIDE_TABLE: 1}
# The game guide's columns: 0 depth-0 header / 1 article, the parent (an
# article) or child count (a header), and the title symbol.
GUIDE_DEPTH_COLUMN, GUIDE_PARENT_COLUMN, GUIDE_TITLE_COLUMN = 3, 4, 6
# The later help strings, which carry the region headers' titles.
HELP_TABLE = "texthelp.txt"
ID_COLUMN = {QUEST_TABLE: 1}


# ================
# CollectionQuest
#
# One of the four quests: its codename, the NPC that gives and takes it back,
# and the switches beyond SRO_CAP110_TEMPLE its giver and rewards need.
# ================
@dataclass(frozen=True)
class CollectionQuest:
	code: str
	giver: str
	requires: tuple = ()


# The four, in quest id order. The requirements are the build's own switches,
# tested through their owners below.
QUESTS = (
	CollectionQuest("QNO_FW_RB1_001", "NPC_KT_DESIGNER"),
	CollectionQuest("QNO_FW_BA1_001", "NPC_KT_MINISTER"),
	CollectionQuest("QNO_FW_GS1_001", "NPC_KT_GUILD", ("items",)),
	CollectionQuest("QNO_FW_RS1_001", "NPC_SD_M_AREA_SENMUTE", ("alexandria", "items")),
)

# Switch name -> the owner's own test: SRO_ALEXANDRIA places Senmute,
# SRO_CAP110_ITEMS stages the degree 10/11 weapons.
SWITCHES = {"alexandria": tables.flag_enabled, "items": item_import.enabled}


# ================
# enabled
#
# The talisman import's own switch test (SRO_CAP110_TEMPLE): the quests ship
# exactly when the Collection Book they complete does.
# ================
def enabled(env=os.environ):
	return later_items_import.flag_enabled(temple.SPEC, env)


# ================
# selected
#
# The quests this build imports: every one whose own switches are all on.
# ================
def selected(env=os.environ):
	return tuple(quest for quest in QUESTS if all(SWITCHES[name](env) for name in quest.requires))


# ================
# is_quest_row
#
# Whether a row of one of the three tables belongs to one of the imported
# quests. The guide table names the quest in a symbol column, the other two
# in their key column.
# ================
def is_quest_row(name, row, codes):
	cell = "\t".join(row) if name == GUIDE_TABLE else (row[KEYS[name]] if len(row) > KEYS[name] else "")
	match = QUEST_CODE.search(cell)
	return bool(match) and match.group(0) in codes


# ================
# quest_rows
#
# The rows of the three tables to append: the later client's quest rows whose
# key the variant lacks, in the variant's layout. A quest id the variant uses
# for another quest refuses (none does today).
# ================
def quest_rows(later, variant, codes):
	out = {}
	heads = guide_heads(later[GUIDE_TABLE], codes)
	for name, key in KEYS.items():
		have = {row[key] for row in variant[name] if len(row) > key}
		chosen = [row for row in later[name] if (is_quest_row(name, row, codes) or name == GUIDE_TABLE and row[key] in heads)
			and row[key] not in have]
		if name == CONTENTS_TABLE:
			chosen = [row[:CONTENTS_COLUMNS] for row in chosen]
		out[name] = chosen
	taken = {row[ID_COLUMN[QUEST_TABLE]] for row in variant[QUEST_TABLE] if len(row) > 1}
	clash = sorted(row[1] for row in out[QUEST_TABLE] if row[1] in taken)
	if clash:
		raise ValueError("a quest id is used by another quest in the variant: " + ", ".join(clash))
	if not out[QUEST_TABLE]:
		raise ValueError("the later client holds none of the Collection Book quests")
	return out


# ================
# guide_heads
#
# The ids of the region headers (depth 0) that head an imported quest's
# guide article. The headers name no quest (210000 heads QNO_FW_RB1_001,
# 220000 BA1, 230000 GS1, 240000 RS1), so the quest-code filter alone left
# the articles orphaned and the client refused the whole guide. The header
# keeps its native child count; the client reads it as a number only.
# ================
def guide_heads(rows, codes):
	parents = {row[GUIDE_PARENT_COLUMN] for row in rows
		if len(row) > GUIDE_TITLE_COLUMN and row[GUIDE_DEPTH_COLUMN] == "1" and is_quest_row(GUIDE_TABLE, row, codes)}
	return {row[KEYS[GUIDE_TABLE]] for row in rows
		if len(row) > GUIDE_TITLE_COLUMN and row[GUIDE_DEPTH_COLUMN] == "0" and row[KEYS[GUIDE_TABLE]] in parents}


# ================
# head_titles
#
# The title symbols of the imported region headers, in row order. Their
# English comes from the later help strings; the header's content symbol
# has no string in the later client, and the client shows a header with
# empty content.
# ================
def head_titles(guide):
	return tuple(dict.fromkeys(row[GUIDE_TITLE_COLUMN] for row in guide if row[GUIDE_DEPTH_COLUMN] == "0"))


# ================
# text_symbols
#
# Every key of the three later quest string files that names one of the
# imported quests, plus their givers' conversation openers (SN_<NPC>_QS), in
# file order. The openers are always listed: the merge only rewrites one whose
# English column is blank, so a variant that already ships the line keeps it.
# ================
def text_symbols(later_texts, codes, givers):
	openers = {"SN_" + giver + "_QS" for giver in givers}
	found = []
	for rows in later_texts:
		for row in rows:
			if len(row) <= characters.TEXT_ENGLISH_COLUMN + 1:
				continue
			key = row[characters.TEXT_KEY_COLUMN]
			match = QUEST_CODE.search(key)
			if (match and match.group(0) in codes) or key in openers:
				found.append(key)
	return tuple(dict.fromkeys(found))


# ================
# merge_text
#
# The quest strings merged into the variant's textquest.txt: a symbol the
# table lacks is appended, a symbol whose English column is blank is replaced
# in place, a symbol with English keeps its line (the merge the Blue Berserk
# tables share). Returns the new bytes, the appended keys and {key: original
# line} of the replaced ones, so the off path can restore the table exactly.
# ================
def merge_text(raw, later_texts, symbols):
	by_key = {row[characters.TEXT_KEY_COLUMN]: row for rows in later_texts for row in rows
		if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
	return blue.fill_text(raw, by_key, symbols)


# ================
# drop_rows
#
# The raw table without the lines whose key column is in owned. The table's
# own final line ending comes back as it was (a table without one keeps none),
# so the native bytes return exactly.
# ================
def drop_rows(raw, key_column, owned, ended):
	lines = tables.decode_table(raw).split("\r\n")
	kept = [line for line in lines if not (len(line.split("\t")) > key_column and line.split("\t")[key_column] in owned)]
	while kept and kept[-1] == "":
		kept.pop()
	return b"\xff\xfe" + ("\r\n".join(kept) + ("\r\n" if ended else "")).encode("utf-16-le")


# ================
# remove_owned
#
# What a previous on build left: the appended rows of the three tables, and the
# text (appended lines leave, replaced lines come back).
# ================
def remove_owned(text_root, prior):
	for name, keys in prior.get("rows", {}).items():
		path = text_root / name
		if path.exists():
			write_atomically(path, drop_rows(path.read_bytes(), KEYS[name], set(keys), prior["ended"][name]))
	record = prior.get("text")
	path = text_root / TEXT_FILE
	if record and path.exists():
		write_atomically(path, blue.restore_text(path.read_bytes(), set(record["appended"]), record["replaced"]))


# ================
# remove_temple_quest_tables
#
# What a previous on build left: the marker's rows and the text lines it
# replaced. The switch-off path and the builder's own ordering call it. The
# layer shares one imported symbol with the Blue Berserk table layer
# (SN_NPC_SD_M_AREA_SENMUTE_QS, the Alexandria governor's opener), and a table
# merge claims a symbol only while the tree lacks its English, so
# cap110_quest_layers reaps this layer BEFORE those tables run: whichever layer
# is on then finds the line free and owns it. Returns whether a marker stood.
# ================
def remove_temple_quest_tables(output):
	text_root, marker = Path(output) / TEXT_ROOT, Path(output) / MARKER
	if not marker.exists():
		return False
	remove_owned(text_root, json.loads(marker.read_text(encoding="utf-8")))
	marker.unlink()
	return True


# ================
# add_temple_quest_tables
# ================
def add_temple_quest_tables(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("temple quest table overlay must be separate from native extraction")
	remove_temple_quest_tables(output)
	if not enabled():
		return {"enabled": False}
	text_root = output / TEXT_ROOT
	chosen = selected()
	codes = tuple(quest.code for quest in chosen)
	with open(Path(vsro_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		index = tables.archive_index(media)

		# ================
		# read
		# ================
		read = later_tables.Archive.media(media, index)
		later = {name: read.rows(name) for name in KEYS}
		variant = {name: tables.table_rows(safe_target(text_root, name).read_bytes()) for name in KEYS}
		new_rows = quest_rows(later, variant, codes)
		later_texts = [read.rows(name) for name in TEXT_SOURCES]
		symbols = text_symbols(later_texts, codes, tuple(quest.giver for quest in chosen))
		titles = head_titles(new_rows[GUIDE_TABLE])
		if titles:
			later_texts.append([row for row in read.rows(HELP_TABLE) if len(row) > characters.TEXT_KEY_COLUMN
				and row[characters.TEXT_KEY_COLUMN] in titles])
			symbols += tuple(title for title in titles if title not in symbols)
		text_path = safe_target(text_root, TEXT_FILE)
		raw, appended, replaced = merge_text(text_path.read_bytes(), later_texts, symbols)
		ended = {}
		for name, rows in new_rows.items():
			path = safe_target(text_root, name)
			ended[name] = tables.decode_table(path.read_bytes()).endswith("\n")
			write_atomically(path, characters.append_rows(path.read_bytes(), rows))
		write_atomically(text_path, raw)
		summary = {"enabled": True, "format": FORMAT, "native": "v1.188",
			"quests": sorted(row[2] for row in new_rows[QUEST_TABLE]),
			"skipped": sorted(quest.code for quest in QUESTS if quest.code not in codes),
			"rows": {name: [row[KEYS[name]] for row in rows] for name, rows in new_rows.items()}, "ended": ended,
			"text": {"appended": appended, "replaced": replaced}, "textSymbols": len(symbols),
			"laterArchiveHash": tables.sha256_of(media)}
		write_atomically(output / MARKER, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
		return summary


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", required=True)
	parser.add_argument("--native-extracted", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args()
	# Off, add_temple_quest_tables only removes its owned outputs and reads no
	# archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	summary = add_temple_quest_tables(args.vsro_root, args.native_extracted, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("rows", "text", "quests", "ended")}, indent=2))


if __name__ == "__main__":
	main()
