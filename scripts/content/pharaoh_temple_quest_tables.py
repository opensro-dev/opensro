"""
===========================================================================

pharaoh_temple_quest_tables.py - the Egypt temple repeatables' client rows (#5994)

Port-only, not native. The v1.150 client has no Pharaoh Temple quests;
the v1.188 server runs 30 repeatable temple quests (QNO_SD_GU_*) at the
temple's three guild agents plus three one-time field-to-temple intro
talks, and their _RefQuestReward rows are the reward table's only
AP-carrying rows (TEMPLE_ANUBIS, TEMPLE_HAROERIS). This tool imports all
33: the 27 kill and collect lines, the three Anubis "Bloody Fatal
Combat" player-kill lines (008, 014, 020), and the 001-003 intro talks:

	- their quest rows (questdata.txt, ids 604-641; a later id the
	  v1.150 table uses for another quest refuses),
	- their contents rows (questcontentsdata.txt; the later table's
	  trailing columns the v1.150 layout lacks are dropped),
	- their game guide rows (gameguidedata.txt) and the 190000 region
	  header they sit under, whose title comes from texthelp.txt,
	- their strings: names, pay and condition lines, notify lines,
	  contents lines, all six talk lines, the three agents' speech and
	  the header title (merged into the one textquest.txt the v1.150
	  client reads).

The v1.188 (VSRO) client is the source: the v1.696 client dropped the
Trader lines and all their talk strings. The server's specs
(apps/server/internal/game/quest/pharaoh_temple_quests.go) use the same
33 codenames; the client import owns exactly those rows so the client
never lists a quest no NPC can offer.

The quests are the temple's, so they follow its switch: SRO_PHARAOH_TEMPLE.
Off, the tool removes the rows and restores the replaced text lines, so a
reused variant cannot retain them. No retail table is committed to Git.

Not imported: refqusetreward.txt (a server-side table the v1.150 client
does not have; the quests' rewards are carried by the port's own quest
specs) and worldmapguidedata.txt (not read by the port).

===========================================================================
"""
import argparse
import json
import re

from content import alexandria_npcs as characters
from cap110 import cap110_blue_berserk as blue
from vsro import import_vsro_alexandria as tables
from content import arabia_quest_tables as arabia
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env, game_tree
from core.atomic_write import write_atomically

FLAG = "SRO_PHARAOH_TEMPLE"
MARKER = ".opensro-pharaoh-temple-quest-tables.json"
FORMAT = "opensro-pharaoh-temple-quest-tables-v1"
QUEST_CODE = re.compile(r"QNO_SD_GU_\d{3}(?!\d)")
TEXT_FILE = "textquest.txt"
TEXT_SOURCES = ("textquest_queststring.txt", "textquest_speech&name.txt", "textquest_otherstring.txt")
CONTENTS_COLUMNS = 13
QUEST_TABLE, CONTENTS_TABLE, GUIDE_TABLE = "questdata.txt", "questcontentsdata.txt", "gameguidedata.txt"
KEYS = {QUEST_TABLE: 2, CONTENTS_TABLE: 0, GUIDE_TABLE: 1}
ID_COLUMN = {QUEST_TABLE: 1}
GUIDE_DEPTH_COLUMN, GUIDE_TITLE_COLUMN, HELP_TABLE = (
	arabia.GUIDE_DEPTH_COLUMN, arabia.GUIDE_TITLE_COLUMN, arabia.HELP_TABLE)

# The three temple guild agents whose speech and names the quests show.
NPC_CODES = ("NPC_SD_GUILD_AGENT", "NPC_SD_GUILD_AGENT2", "NPC_SD_GUILD_AGENT3")

# The 30 quests the server runs: the three field intro talks (001-003),
# Anubis's Trader/Hunter/Thief lines (004-008, 010-014, 016-020) and
# Haroeris's three lines (022-026, 028-032, 034-038).
QUESTS = (
	"QNO_SD_GU_001", "QNO_SD_GU_002", "QNO_SD_GU_003",
	"QNO_SD_GU_004", "QNO_SD_GU_005", "QNO_SD_GU_006", "QNO_SD_GU_007", "QNO_SD_GU_008",
	"QNO_SD_GU_010", "QNO_SD_GU_011", "QNO_SD_GU_012", "QNO_SD_GU_013", "QNO_SD_GU_014",
	"QNO_SD_GU_016", "QNO_SD_GU_017", "QNO_SD_GU_018", "QNO_SD_GU_019", "QNO_SD_GU_020",
	"QNO_SD_GU_022", "QNO_SD_GU_023", "QNO_SD_GU_024", "QNO_SD_GU_025", "QNO_SD_GU_026",
	"QNO_SD_GU_028", "QNO_SD_GU_029", "QNO_SD_GU_030", "QNO_SD_GU_031", "QNO_SD_GU_032",
	"QNO_SD_GU_034", "QNO_SD_GU_035", "QNO_SD_GU_036", "QNO_SD_GU_037", "QNO_SD_GU_038",
)


# ================
# enabled
#
# The temple's switch, as pharaoh_temple.temple_enabled reads it.
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# is_quest_row
#
# Whether a row of one of the three tables belongs to the selected
# quests. The guide table names the quest in a symbol column.
# ================
def is_quest_row(name, row, codes):
	cell = "\t".join(row) if name == GUIDE_TABLE else (row[KEYS[name]] if len(row) > KEYS[name] else "")
	match = QUEST_CODE.search(cell)
	return bool(match) and match.group(0) in codes


# ================
# quest_rows
#
# The rows of the three tables to append: the later client's quest rows
# whose key the variant lacks, in the variant's layout.
# ================
def quest_rows(later, variant, codes):
	out = {}
	heads = arabia.guide_heads(later[GUIDE_TABLE], lambda row: is_quest_row(GUIDE_TABLE, row, codes))
	for name, key in KEYS.items():
		have = {row[key] for row in variant[name] if len(row) > key}
		chosen = [row for row in later[name] if (is_quest_row(name, row, codes) or name == GUIDE_TABLE and row[key] in heads)
			and row[key] not in have]
		if name == CONTENTS_TABLE:
			chosen = [row[:CONTENTS_COLUMNS] for row in chosen]
		out[name] = chosen
	taken = {row[ID_COLUMN[QUEST_TABLE]] for row in variant[QUEST_TABLE] if len(row) > ID_COLUMN[QUEST_TABLE]}
	clash = sorted(row[1] for row in out[QUEST_TABLE] if row[1] in taken)
	if clash:
		raise ValueError("a quest id is used by another quest in the variant: " + ", ".join(clash))
	if not out[QUEST_TABLE]:
		raise ValueError("the later client holds none of the Pharaoh Temple quests")
	return out


# ================
# text_symbols
#
# Every key of the later quest strings that names one of the selected
# quests, plus the three agents' speech and quiet lines, in file order.
# ================
def text_symbols(later_texts, codes):
	openers = {"SN_" + npc + suffix for npc in NPC_CODES for suffix in ("_QS", "_BS")}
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
# The quest strings merged into the variant's textquest.txt: a symbol
# the table lacks is appended, a symbol whose English column is blank
# is replaced in place, a symbol with English keeps its line.
# ================
def merge_text(raw, later_texts, symbols):
	by_key = {row[characters.TEXT_KEY_COLUMN]: row for rows in later_texts for row in rows
		if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
	return blue.fill_text(raw, by_key, symbols)


# ================
# remove_owned
#
# What a previous on build left: the appended rows of the three tables,
# and the text (appended lines leave, replaced lines come back).
# ================
def remove_owned(variant, prior):
	for name, keys in prior.get("rows", {}).items():
		game_path = variant_tables.text_path(name)
		if variant.laid_file(game_path) is not None:
			variant.write(game_path, arabia.drop_rows(variant.read(game_path), KEYS[name], set(keys), prior["ended"][name]))
	record = prior.get("text")
	game_path = variant_tables.text_path(TEXT_FILE)
	if record and variant.laid_file(game_path) is not None:
		variant.write(game_path, blue.restore_text(variant.read(game_path), set(record["appended"]), record["replaced"]))


# ================
# remove_pharaoh_quest_tables
#
# The layer's off path: the marker's record leaves, and so does it.
# ================
def remove_pharaoh_quest_tables(native, output):
	with later_world_import.open_variant("pharaoh temple quest table", native, output) as variant:
		return reap_pharaoh_quest_tables(variant)


# ================
# reap_pharaoh_quest_tables
# ================
def reap_pharaoh_quest_tables(variant):
	marker = variant.root / MARKER
	if not marker.exists():
		return False
	remove_owned(variant, json.loads(marker.read_text(encoding="utf-8")))
	marker.unlink()
	return True


# ================
# add_pharaoh_quest_tables
# ================
def add_pharaoh_quest_tables(vsro_root, native, output):
	with later_world_import.open_variant("pharaoh temple quest table", native, output) as variant:
		reap_pharaoh_quest_tables(variant)
		if not enabled():
			return {"enabled": False}
		return stage_pharaoh_quest_tables(vsro_root, variant)


# ================
# stage_pharaoh_quest_tables
# ================
def stage_pharaoh_quest_tables(vsro_root, variant):
	codes = QUESTS
	with game_tree.GameTree(vsro_root) as tree:
		media = tree.archive("Media").data
		read = later_tables.Archive.media(media, tables.archive_index(media))
		later = {name: read.rows(name) for name in KEYS}
		current = {name: tables.table_rows(variant.read(variant_tables.text_path(name))) for name in KEYS}
		new_rows = quest_rows(later, current, codes)
		later_texts = [read.rows(name) for name in TEXT_SOURCES]
		symbols = text_symbols(later_texts, codes)
		titles = tuple(dict.fromkeys(row[GUIDE_TITLE_COLUMN] for row in new_rows[GUIDE_TABLE]
			if row[GUIDE_DEPTH_COLUMN] == "0"))
		if titles:
			later_texts.append([row for row in read.rows(HELP_TABLE) if len(row) > characters.TEXT_KEY_COLUMN
				and row[characters.TEXT_KEY_COLUMN] in titles])
			symbols += tuple(title for title in titles if title not in symbols)
		by_key = {row[characters.TEXT_KEY_COLUMN]: row for rows in later_texts for row in rows
			if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
		arabia.check_guide_text(new_rows[GUIDE_TABLE], {key: row[characters.TEXT_ENGLISH_COLUMN] for key, row in by_key.items()},
			{row[characters.TEXT_KEY_COLUMN] for row in tables.table_rows(variant.read(variant_tables.text_path(TEXT_FILE)))
				if len(row) > characters.TEXT_KEY_COLUMN})
		archive_hash = tables.sha256_of(media)
	text_path = variant_tables.text_path(TEXT_FILE)
	raw, appended, replaced = merge_text(variant.read(text_path), later_texts, symbols)
	ended = {}
	for name, rows in new_rows.items():
		game_path = variant_tables.text_path(name)
		current_raw = variant.read(game_path)
		ended[name] = tables.decode_table(current_raw).endswith("\n")
		variant.write(game_path, characters.append_rows(current_raw, rows))
	variant.write(text_path, raw)
	summary = {"enabled": True, "format": FORMAT, "native": "v1.188",
		"quests": sorted(row[2] for row in new_rows[QUEST_TABLE]),
		"rows": {name: [row[KEYS[name]] for row in rows] for name, rows in new_rows.items()}, "ended": ended,
		"text": {"appended": appended, "replaced": replaced}, "textSymbols": len(symbols),
		"laterArchiveHash": archive_hash}
	write_atomically(variant.root / MARKER, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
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
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	summary = add_pharaoh_quest_tables(args.vsro_root, args.native_root, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("rows", "text", "quests", "ended")}, indent=2))


if __name__ == "__main__":
	main()
