"""
===========================================================================

temple_quest_tables.py - the Forgotten World quests' client rows (#4933)

Native v1.188 (research/findings/forgotten-world-collection-quests-v1188.md),
behind SRO_CAP110_TEMPLE through the build: the v1.188 server runs the
Forgotten World's quests as Lua chunks in its quest script, and the v1.150
client never shipped them. Four are the Collection Book's one-time quests:
each is given and turned in by one NPC, is done when one Collection Book
theme holds all eight of its talismans, and pays one of fourteen weapons the
player picks. For every quest it owns, this tool imports from the later
(VSRO) client:

	- its quest row (questdata.txt; the four are ids 717, 757, 784 and 799,
	  and a later id the v1.150 table uses for another quest refuses),
	- its contents row (questcontentsdata.txt; the later table has four
	  more trailing columns than the v1.150 layout, which are dropped),
	- its game guide row (gameguidedata.txt), plus the region header
	  (depth 0) it sits under, 210000-240000, whose titles come from the
	  later help strings (texthelp.txt): without its header the client
	  refuses the whole guide ("Orphan quest guide article"),
	- its strings: the name, pay and condition lines, the notify name and
	  condition, the contents lines and the talk lines, plus each giver's
	  and taker's conversation opener (three later files, merged into the
	  one textquest.txt the v1.150 client reads).

The v1.150 text holds some of these keys with a blank English column; a blank
row is replaced by the later client's whole row, a row that has English keeps
it, absent keys are appended: native text never changes.

The same import carries the rest of the Forgotten World's quests: every
quest the server's compiled table holds
(apps/server/internal/game/quest/.generated/forgotten_world_quests.json,
generate_forgotten_world_quests.py), all 94 others. That table is the
one list: a quest the server cannot run (any the generator still audits)
gets no row, so the client never lists a quest no NPC offers. Their givers are native Hotan, Chinese and European
NPCs and their four weapon rewards are native degree 6 to 9 rares; their
gather and delivery items are the 47 ITEM_QNO_FW_* rows
temple_quest_items_import.py stages under SRO_FORGOTTEN_WORLD_ENTRY, so they
follow that switch. Their 52 daily quests reset on the server at the first
offer on a new real calendar day (#4933 slice 3); the client rows carry only
the per-day limit and the count-limit line, as native.

A quest whose giver, rewards or items the build does not carry is left out
whole, rows and text alike (the rewards join the questdata row, so a half
row would pay nothing):

	QNO_FW_GS1_001  its degree-10 weapons need SRO_CAP110_ITEMS
	QNO_FW_RS1_001  its degree-11 weapons need SRO_CAP110_ITEMS, inside
	                SRO_MAX_ITEM_DEGREE, and its giver NPC_SD_M_AREA_SENMUTE
	                stands only under SRO_ALEXANDRIA
	the compiled    their quest items need SRO_FORGOTTEN_WORLD_ENTRY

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
from pathlib import Path
import re

from content import alexandria_npcs as characters
from content import arabia_quest_tables as arabia
from cap110 import cap110_blue_berserk as blue
from vsro import import_vsro_alexandria as tables
from cap110 import cap110_item_import as item_import
from cap110 import cap110_items as item_table
from build import generate_forgotten_world_quests as compiled
from content import god_import
from content import later_items_import
from content import later_tables
from content import temple_talisman_import as temple
from content import later_world_import
from content import variant_tables
from core.atomic_write import write_atomically

MARKER = ".opensro-temple-quest-tables.json"
FORMAT = "opensro-temple-quest-tables-v1"
# A Forgotten World codename: its theme (red blood, burning abyss, green
# deep sea, blame sea), its tier and its number. Which of them this tool
# owns is QUESTS.
QUEST_CODE = re.compile(r"QNO_FW_(RB|BA|GS|RS)[12]_\d{3}(?!\d)")
TEXT_FILE = "textquest.txt"
# RS1's reward degree (its _11_SET_A_RARE weapon family,
# forgotten_world_collection_quests.go); SRO_MAX_ITEM_DEGREE can leave it out.
DEGREE_11 = 11
TEXT_SOURCES = ("textquest_queststring.txt", "textquest_speech&name.txt", "textquest_otherstring.txt")
CONTENTS_COLUMNS = 13
# Table, the column naming a row, and whether a row belongs to the quests by its
# key or by any of its fields (the game guide names the quest in a symbol column).
QUEST_TABLE, CONTENTS_TABLE, GUIDE_TABLE = "questdata.txt", "questcontentsdata.txt", "gameguidedata.txt"
KEYS = {QUEST_TABLE: 2, CONTENTS_TABLE: 0, GUIDE_TABLE: 1}
# The game guide's depth (0 a region header, 1 an article) and title
# columns, and the later help strings that carry the headers' titles: one
# layout, owned by arabia_quest_tables.py.
GUIDE_DEPTH_COLUMN, GUIDE_TITLE_COLUMN, HELP_TABLE = arabia.GUIDE_DEPTH_COLUMN, arabia.GUIDE_TITLE_COLUMN, arabia.HELP_TABLE
ID_COLUMN = {QUEST_TABLE: 1}


# ================
# TempleQuest
#
# One quest: its codename, the NPCs that give it and take it back (each
# one's conversation opener is imported), and the switches beyond
# SRO_CAP110_TEMPLE its NPCs, rewards and items need.
# ================
@dataclass(frozen=True)
class TempleQuest:
	code: str
	npcs: tuple
	requires: tuple = ()


# The four Collection Book quests, in quest id order. The requirements are
# the build's own switches, tested through their owners below.
COLLECTION_QUESTS = (
	TempleQuest("QNO_FW_RB1_001", ("NPC_KT_DESIGNER",)),
	TempleQuest("QNO_FW_BA1_001", ("NPC_KT_MINISTER",)),
	TempleQuest("QNO_FW_GS1_001", ("NPC_KT_GUILD",), ("items",)),
	TempleQuest("QNO_FW_RS1_001", ("NPC_SD_M_AREA_SENMUTE",), ("alexandria", "items", "degree11")),
)

# Switch name -> the owner's own test: SRO_ALEXANDRIA places Senmute,
# SRO_CAP110_ITEMS stages the degree 10/11 weapons and SRO_MAX_ITEM_DEGREE
# caps which of those degrees it stages (#5833: a degree-11 reward the build
# left out stopped the GameWorld at boot), SRO_FORGOTTEN_WORLD_ENTRY the
# compiled quests' items (temple_quest_items_import.py).
SWITCHES = {"alexandria": tables.flag_enabled, "items": item_import.enabled, "entry": god_import.entry_enabled,
	"degree11": lambda env=None: DEGREE_11 in item_table.staged_degrees(env)}


# ================
# compiled_quests
#
# The quests of the server's compiled Forgotten World table, in its order,
# each with its start and end NPC. Read from the committed table, never
# listed here a second time.
# ================
def compiled_quests():
	specs = json.loads((compiled.OUTPUT / compiled.SPECS_FILE).read_text(encoding="utf-8"))
	npcs = lambda spec: tuple(dict.fromkeys((spec["StartNpcCodename"], spec["EndNpcCodename"])))
	return tuple(TempleQuest(spec["Codename"], npcs(spec), ("entry",)) for spec in specs)


QUESTS = COLLECTION_QUESTS + compiled_quests()


# ================
# enabled
#
# The talisman import's own switch test (SRO_CAP110_TEMPLE): the quests ship
# exactly when the Collection Book they complete does.
# ================
def enabled(env=None):
	return later_items_import.flag_enabled(temple.SPEC, env)


# ================
# selected
#
# The quests this build imports: every one whose own switches are all on.
# ================
def selected(env=None):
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
# keeps its native child count; the client reads it as a number only. The
# header rule is Arabia's (arabia_quest_tables.guide_heads), with the temple
# quests as the articles.
# ================
def guide_heads(rows, codes):
	return arabia.guide_heads(rows, lambda row: is_quest_row(GUIDE_TABLE, row, codes))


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
# remove_owned
#
# What a previous on build left: the appended rows of the three tables, and the
# text (appended lines leave, replaced lines come back).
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
def remove_temple_quest_tables(native, output):
	with later_world_import.open_variant("temple quest table", native, output) as variant:
		return reap_temple_quest_tables(variant)


# ================
# reap_temple_quest_tables
# ================
def reap_temple_quest_tables(variant):
	marker = variant.root / MARKER
	if not marker.exists():
		return False
	remove_owned(variant, json.loads(marker.read_text(encoding="utf-8")))
	marker.unlink()
	return True


# ================
# add_temple_quest_tables
# ================
def add_temple_quest_tables(vsro_root, native, output):
	with later_world_import.open_variant("temple quest table", native, output) as variant:
		reap_temple_quest_tables(variant)
		if not enabled():
			return {"enabled": False}
		return stage_temple_quest_tables(vsro_root, variant)


# ================
# stage_temple_quest_tables
# ================
def stage_temple_quest_tables(vsro_root, variant):
	chosen = selected()
	codes = tuple(quest.code for quest in chosen)
	with open(Path(vsro_root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		read = later_tables.Archive.media(media, tables.archive_index(media))
		later = {name: read.rows(name) for name in KEYS}
		current = {name: tables.table_rows(variant.read(variant_tables.text_path(name))) for name in KEYS}
		new_rows = quest_rows(later, current, codes)
		later_texts = [read.rows(name) for name in TEXT_SOURCES]
		symbols = text_symbols(later_texts, codes, tuple(npc for quest in chosen for npc in quest.npcs))
		titles = head_titles(new_rows[GUIDE_TABLE])
		if titles:
			later_texts.append([row for row in read.rows(HELP_TABLE) if len(row) > characters.TEXT_KEY_COLUMN
				and row[characters.TEXT_KEY_COLUMN] in titles])
			symbols += tuple(title for title in titles if title not in symbols)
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
		"skipped": sorted(quest.code for quest in QUESTS if quest.code not in codes),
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
	# Off, add_temple_quest_tables only removes its owned outputs and reads no
	# archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	summary = add_temple_quest_tables(args.vsro_root, args.native_root, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("rows", "text", "quests", "ended")}, indent=2))
