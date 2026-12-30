"""
===========================================================================

tomb_quest_tables.py - the Qin-Shi tomb instance quests' client rows (#5734)

Port-only rows for native quests of a later epoch. The four General's
Order quests (QNO_TQ_GENERALORDER_1..4) and the eighteen Baekryoung
quests (QNO_TQ_BAEKRYOUNG_1..18) run on the later server as compiled
quest classes and Lua chunks, but the v1.150 client never shipped their
quest rows: its questdata/questcontentsdata tables hold none of them,
while its text pool carries their full dialog (the shipped English
completions translate it). The server's quest catalog therefore cannot
resolve a single one, which is why the instance programmes behind
instance definitions 18..28 had nothing to attach to. For every quest
it owns, this tool imports, from the later (VSRO) client:

	- its quest row (questdata.txt; ids 291..294 and 295..312, no id is
	  used in v1.150),
	- its contents row (questcontentsdata.txt; the later table has four
	  more trailing columns than the v1.150 layout, which are dropped),
	- its game guide row (gameguidedata.txt), plus the region header
	  (depth 0) it sits under (114000 and 115000), whose titles come
	  from the later help strings (texthelp.txt): without its header
	  the client refuses the whole guide,
	- its strings: the name, pay and condition lines, the notify name
	  and condition, the contents lines and the talk lines (three later
	  files merged into the one textquest.txt the v1.150 client reads),
	  plus the conversation openers of the givers named below.

The v1.150 text holds many of these keys with a blank English column
(the content never shipped). Where the English completion catalog
translates that row's own Korean line, the row stays blank and the
bundle and the client fill it from the catalog: the later client reworked
these quests, so its English names other counts, runs and rewards than the
v1.150 line and the server. Any other blank row is replaced by the later
client's whole row, a row that has English keeps it, absent keys are
appended: native text never changes.

Everything follows the tomb switch (SRO_QINSHI_TOMB, default on: the
shard registry's own default, read through build_env.deployed_switch).
The quests' monsters are the tomb table the same switch stages
server-side, and their instances are the shipped gameworld definitions
18..28, so the rows stand exactly when the tomb does. Off, the tool
removes the rows and restores the replaced text lines, so a reused
variant cannot retain them. No retail table is committed to Git.

Not imported: refqusetreward.txt (a server-side table the v1.150 client
does not have; the quests' rewards are carried by the port's own quest
specs) and worldmapguidedata.txt (not read by the port).

===========================================================================
"""
import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import re

from content import alexandria_npcs as characters
from content import arabia_quest_tables as arabia
from cap110 import cap110_blue_berserk as blue
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import variant_tables
from core import build_env, game_tree
from core.atomic_write import write_atomically
from core.shard_switch import QINSHI_TOMB_FLAG

# The authored English of v1.150's untranslated quest lines
# (scripts/build/shared/englishCompletions.mjs owns the format).
# One literal under scripts/: codeStamp.mjs keys the variant on the file so.
COMPLETIONS = Path(__file__).resolve().parents[1] / "build/shared/englishCompletions/textquest.json"
TEXT_KOREAN_COLUMN = 2
MARKER = ".opensro-tomb-quest-tables.json"
FORMAT = "opensro-tomb-quest-tables-v1"
# A tomb instance-quest codename: the General's Order chain and the
# Baekryoung chain. Which of them this tool owns is QUESTS.
QUEST_CODE = re.compile(r"QNO_TQ_(GENERALORDER|BAEKRYOUNG)_\d+")
TEXT_FILE = "textquest.txt"
TEXT_SOURCES = ("textquest_queststring.txt", "textquest_speech&name.txt", "textquest_otherstring.txt")
CONTENTS_COLUMNS = 13
# Table, the column naming a row, and whether a row belongs to the quests by its
# key or by any of its fields (the game guide names the quest in a symbol column).
# The later client's archive holding its textdata, by its game-tree name.
LATER_MEDIA_ARCHIVE = "Media"
QUEST_TABLE, CONTENTS_TABLE, GUIDE_TABLE = "questdata.txt", "questcontentsdata.txt", "gameguidedata.txt"
KEYS = {QUEST_TABLE: 2, CONTENTS_TABLE: 0, GUIDE_TABLE: 1}
# The world standings table and the character index that names its shards:
# the quests' givers the later client stands (Moonshadow in the tomb) get
# their npcpos rows here, from the v1.696 client's own table.
NPCPOS_TABLE = "npcpos.txt"
CHARACTER_INDEX = "characterdata.txt"
# The game guide's depth (0 a region header, 1 an article) and title
# columns, and the later help strings that carry the headers' titles: one
# layout, owned by arabia_quest_tables.py.
GUIDE_DEPTH_COLUMN, GUIDE_TITLE_COLUMN, HELP_TABLE = arabia.GUIDE_DEPTH_COLUMN, arabia.GUIDE_TITLE_COLUMN, arabia.HELP_TABLE
ID_COLUMN = {QUEST_TABLE: 1}


# ================
# TombQuest
#
# One quest: its codename and the NPCs that give it and take it back
# (each one's conversation opener is imported). The Baekryoung givers
# join this list as their quest specs are authored; a quest whose rows
# stand without an authored spec is listed by no NPC, so its opener is
# owed only then.
# ================
@dataclass(frozen=True)
class TombQuest:
	code: str
	npcs: tuple = ()


# The General's Order chain is Grand General Sonhyeon's (NPC_CH_GENARAL);
# its first quest ends at the Indian monk Kushan (NPC_CH_INDIA).
GENERALORDER_NPCS = ("NPC_CH_GENARAL",)
# The Baekryoung quests whose specs are authored, with the NPCs their
# dialogue touches: step 10 is Lee Baekryong's (NPC_CH_GENARAL_SP), and
# Sinmu waits inside its hall. The finale steps (13..16) join as their
# slices land.
BAEKRYOUNG_NPCS = {
	1: ("NPC_CH_BEGGARBOY", "NPC_CH_POTION"),
	2: ("NPC_CH_POTION", "NPC_CH_MOONSHADOW"),
	3: ("NPC_CH_MOONSHADOW", "NPC_CH_POTION"),
	4: ("NPC_CH_POTION",),
	5: ("NPC_CH_POTION", "NPC_CH_BEGGARBOY"),
	6: ("NPC_CH_BEGGARBOY", "NPC_CH_KISAENG1", "NPC_CH_KISAENG2", "NPC_CH_KISAENG3",
		"NPC_CH_KISAENG4", "NPC_CH_KISAENG5", "NPC_CH_KISAENG6"),
	7: ("NPC_CH_BEGGARBOY", "NPC_CH_GENARAL_SP"),
	8: ("NPC_CH_GENARAL_SP",),
	9: ("NPC_CH_GENARAL_SP", "NPC_CH_MOONSHADOW"),
	10: ("NPC_CH_GENARAL_SP", "NPC_CH_SINMU"),
	11: ("NPC_CH_GENARAL_SP", "NPC_KT_ACCESSORY"),
	13: ("NPC_CH_GENARAL_SP", "NPC_CH_QT_FLAMEMASTER"),
	14: ("NPC_CH_GENARAL_SP",),
	15: ("NPC_CH_GENARAL_SP", "NPC_CH_SINMU"),
	16: ("NPC_CH_MOONSHADOW", "NPC_CH_GENARAL_SP"),
	17: ("NPC_CH_MOONSHADOW",),
	18: ("NPC_CH_MOONSHADOW", "NPC_CH_BEGGARBOY"),
}
QUESTS = (
	TombQuest("QNO_TQ_GENERALORDER_1", GENERALORDER_NPCS + ("NPC_CH_INDIA",)),
	TombQuest("QNO_TQ_GENERALORDER_2", GENERALORDER_NPCS),
	TombQuest("QNO_TQ_GENERALORDER_3", GENERALORDER_NPCS),
	TombQuest("QNO_TQ_GENERALORDER_4", GENERALORDER_NPCS),
) + tuple(TombQuest(f"QNO_TQ_BAEKRYOUNG_{n}", BAEKRYOUNG_NPCS.get(n, ())) for n in range(1, 19))


# ================
# enabled
#
# The tomb switch (SRO_QINSHI_TOMB), read the one way build_env hears:
# the deployed shard's word, else the registry default (on). It is the
# same read shard_switch makes for the tomb's own monster table, so
# the rows stand exactly when the tomb does. A fixture that needs the
# layer off names the switch off; a blank word is no word.
# ================
def enabled(env=None):
	return build_env.deployed_switch(QINSHI_TOMB_FLAG, env)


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
		raise ValueError("the later client holds none of the tomb instance quests")
	return out


# ================
# guide_heads
#
# The ids of the region headers (depth 0) that head an imported quest's
# guide article (114000 heads the General's Order chain, 115000 the
# Baekryoung chain). The headers name no quest, so the quest-code filter
# alone would leave the articles orphaned and the client would refuse
# the whole guide. The header rule is Arabia's (arabia_quest_tables.
# guide_heads), with the tomb quests as the articles.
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
# completed_symbols
#
# The keys whose own Korean line in raw the English completion catalog
# translates. A changed source line is no completion of this row.
# ================
def completed_symbols(raw):
	catalog = json.loads(COMPLETIONS.read_text(encoding="utf-8"))
	found = set()
	for row in tables.table_rows(raw):
		if len(row) <= TEXT_KOREAN_COLUMN:
			continue
		entry = catalog.get(row[characters.TEXT_KEY_COLUMN])
		if entry and entry["source"].strip() == row[TEXT_KOREAN_COLUMN].strip():
			found.add(row[characters.TEXT_KEY_COLUMN])
	return found


# ================
# merge_text
#
# The quest strings merged into the variant's textquest.txt: a symbol the
# table lacks is appended, a symbol whose English column is blank is replaced
# in place unless the completion catalog translates it, a symbol with English
# keeps its line (the merge the Blue Berserk tables share). Returns the new
# bytes, the appended keys and {key: original line} of the replaced ones, so
# the off path can restore the table exactly.
# ================
def merge_text(raw, later_texts, symbols):
	by_key = {row[characters.TEXT_KEY_COLUMN]: row for rows in later_texts for row in rows
		if len(row) > characters.TEXT_ENGLISH_COLUMN + 1}
	completed = completed_symbols(raw)
	return blue.fill_text(raw, by_key, tuple(symbol for symbol in symbols if symbol not in completed))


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
	placements = prior.get("placements")
	game_path = variant_tables.text_path(NPCPOS_TABLE)
	if placements and variant.laid_file(game_path) is not None:
		variant.write(game_path, arabia.drop_rows(variant.read(game_path), 0,
			{row[0] for row in placements}, prior["placementsEnded"]))


# ================
# remove_tomb_quest_tables
#
# What a previous on build left: the marker's rows and the text lines it
# replaced. The switch-off path and the builder's own re-run call it.
# Returns whether a marker stood.
# ================
def remove_tomb_quest_tables(native, output):
	from content import later_world_import
	with later_world_import.open_variant("tomb quest table", native, output) as variant:
		return reap_tomb_quest_tables(variant)


# ================
# reap_tomb_quest_tables
# ================
def reap_tomb_quest_tables(variant):
	marker = variant.root / MARKER
	if not marker.exists():
		return False
	remove_owned(variant, json.loads(marker.read_text(encoding="utf-8")))
	marker.unlink()
	return True


# ================
# add_tomb_quest_tables
# ================
def add_tomb_quest_tables(vsro_root, native, output):
	from content import later_world_import
	with later_world_import.open_variant("tomb quest table", native, output) as variant:
		reap_tomb_quest_tables(variant)
		if not enabled():
			return {"enabled": False}
		return stage_tomb_quest_tables(vsro_root, variant)


# ================
# character_ids
#
# The variant tree's own ref ids for the named character codenames, read
# out of its characterdata shards: the id a later npcpos row must carry to
# stand that character in this tree.
# ================
def character_ids(variant, codes):
	manifest = tables.table_rows(variant.read(variant_tables.text_path(CHARACTER_INDEX)))
	found = {}
	for line in manifest:
		if not line:
			continue
		for row in tables.table_rows(variant.read(variant_tables.text_path(line[0]))):
			if len(row) > characters.CODENAME_COLUMN and row[characters.CODENAME_COLUMN] in codes:
				found[row[characters.CODENAME_COLUMN]] = row[characters.ID_COLUMN]
	return found


# ================
# append_npc_placements
#
# Give the quests' NPCs the standings the later client gives them and the
# variant lacks: Moonshadow stands in the tomb (v1.696 npcpos, region
# 25001), while the Flame Master has no standing row anywhere native -
# he is met inside his quest instance, so nothing is appended for him.
# A codename already placed, or whose tree id the later table never
# places, is left alone: the server's exactly-one-standing rule is fed,
# never fought.
# ================
def append_npc_placements(variant, later_rows):
	codes = {npc for quest in QUESTS for npc in quest.npcs}
	ids = character_ids(variant, codes)
	game_path = variant_tables.text_path(NPCPOS_TABLE)
	current_raw = variant.read(game_path)
	placed = {row[0] for row in tables.table_rows(current_raw) if row}
	by_id = {row[0]: row[:5] for row in later_rows if len(row) >= 5}
	rows, seen = [], set()
	for quest in QUESTS:
		for code in quest.npcs:
			if code in seen:
				continue
			seen.add(code)
			identity = ids.get(code)
			if identity is None or identity in placed or identity not in by_id:
				continue
			rows.append(by_id[identity])
			placed.add(identity)
	if rows:
		variant.write(game_path, characters.append_rows(current_raw, rows))
	return rows, tables.decode_table(current_raw).endswith("\n")


# ================
# stage_npc_placements
#
# The v1.696 client's npcpos is the standings source (the VSRO client's
# predates Moonshadow's standing). Without that root the placements are
# skipped and only the tables stage, as before.
# ================
def stage_npc_placements(variant):
	root = build_env.setting(build_env.V1696_ROOT_ENV)
	if not root:
		return [], True
	with game_tree.GameTree(root) as tree:
		media = tree.archive(LATER_MEDIA_ARCHIVE).data
		read = later_tables.Archive.media(media, tables.archive_index(media))
		return append_npc_placements(variant, read.rows(NPCPOS_TABLE))


# ================
# stage_tomb_quest_tables
# ================
def stage_tomb_quest_tables(vsro_root, variant):
	codes = tuple(quest.code for quest in QUESTS)
	# The archive opens through the game tree (#5299): one owner opens
	# every game archive, where a path join on the root in a new file is
	# what check-game-reads refuses.
	with game_tree.GameTree(vsro_root) as tree:
		media = tree.archive(LATER_MEDIA_ARCHIVE).data
		read = later_tables.Archive.media(media, tables.archive_index(media))
		later = {name: read.rows(name) for name in KEYS}
		current = {name: tables.table_rows(variant.read(variant_tables.text_path(name))) for name in KEYS}
		new_rows = quest_rows(later, current, codes)
		later_texts = [read.rows(name) for name in TEXT_SOURCES]
		symbols = text_symbols(later_texts, codes, tuple(npc for quest in QUESTS for npc in quest.npcs))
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
	placements, placements_ended = stage_npc_placements(variant)
	summary = {"enabled": True, "format": FORMAT, "native": "v1.188",
		"quests": sorted(row[2] for row in new_rows[QUEST_TABLE]),
		"rows": {name: [row[KEYS[name]] for row in rows] for name, rows in new_rows.items()}, "ended": ended,
		"text": {"appended": appended, "replaced": replaced}, "textSymbols": len(symbols),
		"placements": placements, "placementsEnded": placements_ended,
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
	# Off, add_tomb_quest_tables only removes its owned outputs and reads no
	# archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, ("Media",))
	summary = add_tomb_quest_tables(args.vsro_root, args.native_root, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("rows", "text", "quests", "ended")}, indent=2))


if __name__ == "__main__":
	main()
