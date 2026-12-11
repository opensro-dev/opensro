"""
===========================================================================

daily_quest_tables.py - the Daily Quest Managers' daily quests, client rows

Port-only, custom (#6167). Every daily is one row of the server's
daily-quest table (apps/server/internal/game/quest/dailyquests/
daily-quests.json, the server's quest/daily_quests.go reads the same
file). This step stages, per row:

	- a questdata.txt row (the row's id and minLevel; the title, reward
	  title and reward body symbols),
	- a questcontentsdata.txt row joined by codename (the objective
	  symbol; both countries; the give-up warning),
	- the quest's English texts in textquest.txt,

under the symbol names quest/daily_quests.go dailyQuestSymbols gives
(SN_, SN_PAY_, SN_PAYCON_, SN_CON_<code>_1, SN_TALK_<code>_01/05/06/CL).

It runs inside the Daily Quest Managers' layer (daily_manager_import.py):
the quests need the managers, so they stage with them whenever the
v1.696 client root is set and leave with them otherwise. SRO_DAILY_QUESTS
decides at boot, never here (#4925). Every run first removes what the
previous one staged (the marker), so a row taken out of the table
leaves the tree.

===========================================================================
"""
import json

from content import alexandria_npcs as characters
from content import arabia_quest_tables as arabia
from cap110 import cap110_blue_berserk as blue
from vsro import import_vsro_alexandria as tables
from content import variant_tables
from core.atomic_write import write_atomically
from core.sro_paths import REPO_ROOT

MARKER = ".opensro-daily-quest-tables.json"
FORMAT = "opensro-daily-quest-tables-v1"
TABLE_PATH = REPO_ROOT / "apps" / "server" / "internal" / "game" / "quest" / "dailyquests" / "daily-quests.json"
QUEST_TABLE, CONTENTS_TABLE, TEXT_TABLE = "questdata.txt", "questcontentsdata.txt", "textquest.txt"
TABLES = (QUEST_TABLE, CONTENTS_TABLE, TEXT_TABLE)
# The column naming a row of each table the step appends to.
KEYS = {QUEST_TABLE: 2, CONTENTS_TABLE: 0}
QUEST_ID_COLUMN = 1
# questcontentsdata: country byte 3 (both countries, the
# QuestReference_CountryAllowed gate) and give-up warning 1 (the second
# confirm body), as the authored kill quests ship them.
CONTENTS_COUNTRY_BOTH = "3"
CONTENTS_GIVEUP_WARN = "1"
CONTENTS_COLUMNS = 13
NONE = "xxx"
# The jobRequired text's talk suffix, after the template's _01/_05/_06
# (quest/daily_quests.go dailyJobRequiredTalk).
JOB_REQUIRED_TALK = "_07"
# A VSRO-layout text row (map_tables.native_text_row's input): service,
# key, Korean, then language cells, English at TEXT_ENGLISH_COLUMN.
VSRO_TEXT_COLUMNS = 15


# ================
# read_table
#
# The daily rows of the server's table.
# ================
def read_table(path):
	return json.loads(path.read_text(encoding="utf-8"))["quests"]


# ================
# symbols
#
# Each text field's symbol: quest/daily_quests.go dailyQuestSymbols. A
# jobwar row's jobRequired text (SN_TALK_<code>_07) only when the row has
# it: a kill row stages its eight texts and no more.
# ================
def symbols(code, text):
	talk = "SN_TALK_" + code
	names = {
		"title": "SN_" + code, "objective": "SN_CON_" + code + "_1",
		"offer": talk + "_01", "inventoryFull": talk + "_05", "complete": talk + "_06", "countLimit": talk + "_CL",
		"rewardTitle": "SN_PAY_" + code, "rewardBody": "SN_PAYCON_" + code,
	}
	if text.get("jobRequired"):
		names["jobRequired"] = talk + JOB_REQUIRED_TALK
	return names


# ================
# quest_row
#
# The notify-NPC and notify-condition cells stay empty: the level-up
# guide has nothing to say about a daily.
# ================
def quest_row(row):
	code, names = row["codename"], symbols(row["codename"], row["text"])
	return ["1", str(row["id"]), code, str(row["minLevel"]), code, names["title"], names["rewardTitle"], NONE,
		names["rewardBody"], NONE, NONE]


# ================
# contents_row
# ================
def contents_row(row):
	code = row["codename"]
	cells = [code, code, CONTENTS_COUNTRY_BOTH, NONE, CONTENTS_GIVEUP_WARN, symbols(code, row["text"])["objective"]]
	return cells + [NONE] * (CONTENTS_COLUMNS - len(cells))


# ================
# text_rows
#
# The row's texts by symbol, as VSRO-layout rows fill_text lays.
# ================
def text_rows(row):
	by_key = {}
	for field, key in symbols(row["codename"], row["text"]).items():
		cells = ["1", key, row["text"][field]] + [""] * (VSRO_TEXT_COLUMNS - 3)
		cells[characters.TEXT_ENGLISH_COLUMN] = row["text"][field]
		by_key[key] = cells
	return by_key


# ================
# remove_daily_quests
#
# What a previous run staged leaves, and so does its marker.
# ================
def remove_daily_quests(variant):
	marker = variant.root / MARKER
	if not marker.exists():
		return
	prior = json.loads(marker.read_text(encoding="utf-8"))
	for name, keys in prior["rows"].items():
		path = variant_tables.text_path(name)
		if variant.laid_file(path) is not None:
			variant.write(path, arabia.drop_rows(variant.read(path), KEYS[name], set(keys), prior["ended"][name]))
	path = variant_tables.text_path(TEXT_TABLE)
	if variant.laid_file(path) is not None:
		variant.write(path, blue.restore_text(variant.read(path), set(prior["text"]["appended"]), prior["text"]["replaced"]))
	marker.unlink()


# ================
# check_ids
#
# A daily's quest id must be free in the tree: the client keys its quest
# records by id.
# ================
def check_ids(rows, quest_raw):
	taken = {cells[QUEST_ID_COLUMN] for cells in tables.table_rows(quest_raw) if len(cells) > QUEST_ID_COLUMN}
	for row in rows:
		if str(row["id"]) in taken:
			raise ValueError(f"daily quest {row['codename']}: id {row['id']} is already a quest of the tree")


# ================
# add_daily_quests
#
# variant is the managers' layer tree; table_path the server's table.
# ================
def add_daily_quests(variant, table_path=None):
	remove_daily_quests(variant)
	rows = read_table(table_path or TABLE_PATH)
	quest_path = variant_tables.text_path(QUEST_TABLE)
	check_ids(rows, variant.read(quest_path))
	new_rows = {QUEST_TABLE: [quest_row(row) for row in rows], CONTENTS_TABLE: [contents_row(row) for row in rows]}
	by_key = {key: cells for row in rows for key, cells in text_rows(row).items()}
	text_path = variant_tables.text_path(TEXT_TABLE)
	text, appended, replaced = blue.fill_text(variant.read(text_path), by_key, tuple(by_key))
	ended = {}
	for name, staged in new_rows.items():
		path = variant_tables.text_path(name)
		base = variant.read(path)
		ended[name] = tables.decode_table(base).endswith("\n")
		variant.write(path, characters.append_rows(base, staged))
	variant.write(text_path, text)
	summary = {"enabled": True, "format": FORMAT, "portOnly": True,
		"quests": [row["codename"] for row in rows],
		"rows": {name: [cells[KEYS[name]] for cells in staged] for name, staged in new_rows.items()},
		"ended": ended, "text": {"appended": appended, "replaced": replaced}}
	write_atomically(variant.root / MARKER, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary
