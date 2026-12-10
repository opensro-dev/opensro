"""
===========================================================================

achievement_import.py - the later client's achievement tables, cut for
the server (#3502 slice C)

Later-native, not port-only: the achievement system is the later
client's own (build 1696), so it ships as the default with no switch
(the owner's later-native rule). This reads the owner's copy of that
client's Media.pk2 (scripts/core/sro_pk2.py) and writes
achievements.txt into a server textdata root as typed rows:

	A <TAB> id <TAB> codename
	C <TAB> achieveId <TAB> conditionId <TAB> kind <TAB> required <TAB> detailRefObjId
	R <TAB> achieveId <TAB> titleId

The source tables are server_dep/silkroad/textdata/RefAchievement.txt
(id, codename, ...), RefAchievementCondition.txt (condition id,
achievement id, required value, kind, one flag column this cut does
not read - 62 ones against 132 zeros, with no column header anywhere
in the client's data), RefAchievementConditionMonster.txt (condition
id, monster object id, one more unread column) and
RefAchievementRewardTitle.txt (achievement id, title id) - the reward
titles are the system's only rewards; no other reward table exists in
that client's data. A character completes an achievement when every
one of its conditions reaches its required value; the slice-C tracker
advances the monster-kill kind (10), whose detail is the slain
monster's object id, and the other kinds ride along untouched so a
later slice teaches the tracker a kind without a re-import.

Only the tracker's columns ride in this cut: the achievement window's
own columns (category, the authored date windows, the SN name and
description texts) land with the window slice's re-import, beside the
progress wire that shows them.

The variant build runs this cut as a stage (add_achievements, called
from build_alexandria_variant.py right after the title cut):
achievements.txt lands in the variant's server textdata
(Media_extracted/server_dep/silkroad/textdata), and the server
bundle's projection copies it with every other .txt of that root, so
a release server always holds the tables. Later-native means no
switch: a build that names the later client (SRO_V1696_ROOT, or the
inputs/sro_1696 folder beside the game root) and cannot produce the
file fails, as the title cut's named-folder rule does; a tree that
names none prints one skip line and builds without it, and
InitAchievements' missing-file case covers that local-dev build only.
The command line below stays for a maintainer's manual cut and
freshness check:

	py -3 scripts/content/achievement_import.py --media <Media.pk2> --out <textdata>/achievements.txt
	py -3 scripts/content/achievement_import.py --media <Media.pk2> --out <textdata>/achievements.txt --check

===========================================================================
"""
import argparse
from datetime import datetime, timezone
from pathlib import Path


from content import later_tables
from core import sro_pk2
from vsro.import_vsro_alexandria import records
from vsro.v1696_media import verify_media
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import MAIN_CHECKOUT_ROOT
from core import build_env

REF_ACHIEVEMENT_TABLE = "RefAchievement.txt"
REF_CONDITION_TABLE = "RefAchievementCondition.txt"
REF_CONDITION_ITEM_TABLE = "RefAchievementConditionItem.txt"
REF_CONDITION_LEVEL_TABLE = "RefAchievementConditionLevel.txt"
REF_CONDITION_MONSTER_TABLE = "RefAchievementConditionMonster.txt"
REF_REWARD_TITLE_TABLE = "RefAchievementRewardTitle.txt"
REF_TEXT_TABLE = "RefAchievementText.txt"
# The later client's name table: a shard index whose shards carry the
# SN_ACHIEVE_* names (title_import.py reads the same table).
SPEECH_TABLE = "textquest_speech&name.txt"
FORMAT = "opensro-achievements-v2"
# The server table the stage lays in the variant's textdata.
ACHIEVEMENT_TABLE = "achievements.txt"

# RefAchievement columns: id, codename, UnlockLevel, category, an unread
# zero, StartDate, EndDate, an unread zero, Service (the iSRO-R shard's
# _Achievement_ManageAchievement reads UnlockLevel, Service and the dates).
ACH_ID, ACH_CODENAME, ACH_UNLOCK_LEVEL, ACH_CATEGORY = 0, 1, 2, 3
ACH_START, ACH_END, ACH_SERVICE = 5, 6, 8
# RefAchievementCondition columns: id, achievement, CompleteCount, Type,
# Service (_Achievement_PlayingData, _Achievement_AddNewChar).
COND_ID, COND_ACHIEVEMENT, COND_COMPLETE, COND_KIND, COND_SERVICE = 0, 1, 2, 3, 4
# RefAchievementConditionItem columns: condition, item object id, then
# TypeID1-4 (255 matches any).
ITEM_TYPE_FIRST, ITEM_TYPE_COUNT = 2, 4
ITEM_TYPE_BITS = 8
# RefAchievementText columns: codename, its SN name code.
TEXT_CODENAME, TEXT_CODE = 0, 1
# Speech&Name columns: 1, id, code, Korean, then fillers with the English
# text tenth (title_import.py's layout).
SPEECH_CODE_FIELD = 2
SPEECH_ENGLISH_FIELD = 9
SPEECH_UNSET = "0"
# The table's date form, read as UTC.
DATE_FORMAT = "%Y-%m-%d %H:%M:%S"
# The category column's range (title categories 0-4).
MAX_CATEGORY = 4

# Condition kinds by what their detail names (UIIT_STT_ACHIEVE_TYPE_xx,
# v1.696 client E2EF20): an item code, an item type, or a level.
ITEM_CODE_KINDS = (3, 5, 7)
ITEM_TYPE_KINDS = (4, 6)
LEVEL_KINDS = (8, 9)
MONSTER_KINDS = (10,)

# The monster names: characterdata (id, name code) through
# textdata_object, which shares the Speech&Name layout.
CHARACTER_TABLE = "characterdata.txt"
OBJECT_NAME_TABLE = "textdata_object.txt"
CHARACTER_ID_COLUMN = 1
CHARACTER_NAME_CODE_COLUMN = 5

# The item types the in-service use conditions name. The later client
# names a use condition by its item's object id, which these rows leave
# 0 (TypeID1-4 instead), so its line prints no item; the port names
# the type (an inference, recorded in questions.txt).
ITEM_TYPE_NAMES = {
	0x03030101: "HP Recovery Potion",
	0x03030102: "MP Recovery Potion",
}


# ================
# fields_of
# ================
def fields_of(text, table, minimum):
	"""Each non-blank row's fields; strict on the minimum width."""
	rows = []
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < minimum:
			raise ValueError(f"{table} row has {len(fields)} fields: {line!r}")
		rows.append(fields)
	return rows


# ================
# as_int
# ================
def as_int(fields, table, *columns):
	try:
		return tuple(int(fields[column]) for column in columns)
	except ValueError:
		raise ValueError(f"{table} row has a non-numeric field: {fields!r}") from None


# ================
# as_unix
# ================
def as_unix(value, table):
	try:
		return int(datetime.strptime(value, DATE_FORMAT).replace(tzinfo=timezone.utc).timestamp())
	except ValueError:
		raise ValueError(f"{table} row has a bad date: {value!r}") from None


# ================
# parse_ref_achievements
# ================
def parse_ref_achievements(text):
	"""In-service RefAchievement rows as (id, codename, unlock, category, start, end); strict."""
	rows = []
	seen = set()
	for fields in fields_of(text, REF_ACHIEVEMENT_TABLE, ACH_SERVICE + 1):
		achieve_id, unlock, category, service = as_int(
			fields, REF_ACHIEVEMENT_TABLE, ACH_ID, ACH_UNLOCK_LEVEL, ACH_CATEGORY, ACH_SERVICE)
		if achieve_id <= 0 or not fields[ACH_CODENAME] or achieve_id in seen:
			raise ValueError(f"RefAchievement row out of range or duplicated: {fields!r}")
		if unlock <= 0 or not 0 <= category <= MAX_CATEGORY:
			raise ValueError(f"RefAchievement row out of range: {fields!r}")
		seen.add(achieve_id)
		if service == 0:
			continue
		start = as_unix(fields[ACH_START], REF_ACHIEVEMENT_TABLE)
		end = as_unix(fields[ACH_END], REF_ACHIEVEMENT_TABLE)
		rows.append((achieve_id, fields[ACH_CODENAME], unlock, category, start, end))
	return rows


# ================
# parse_ref_conditions
# ================
def parse_ref_conditions(text, known_ids):
	"""In-service RefAchievementCondition rows as (conditionId, achieveId, required, kind).

	A condition of an achievement out of service is dropped with it; an
	in-service one must name a known achievement and a requirement.
	"""
	rows = []
	seen = set()
	for fields in fields_of(text, REF_CONDITION_TABLE, COND_SERVICE + 1):
		condition_id, achieve_id, required, kind, service = as_int(
			fields, REF_CONDITION_TABLE, COND_ID, COND_ACHIEVEMENT, COND_COMPLETE, COND_KIND, COND_SERVICE)
		if condition_id <= 0 or required <= 0 or kind < 0 or condition_id in seen:
			raise ValueError(f"RefAchievementCondition row out of range or duplicated: {fields!r}")
		seen.add(condition_id)
		if service == 0 or achieve_id not in known_ids:
			continue
		rows.append((condition_id, achieve_id, required, kind))
	return rows


# ================
# parse_details
# ================
def parse_details(text, table, width, value_of):
	"""conditionId -> detail, for a detail table keyed by condition id."""
	details = {}
	for fields in fields_of(text, table, width):
		(condition_id,) = as_int(fields, table, 0)
		if condition_id <= 0 or condition_id in details:
			raise ValueError(f"{table} row out of range or duplicated: {fields!r}")
		details[condition_id] = value_of(fields)
	return details


# ================
# item_type_detail
# ================
def item_type_detail(fields):
	"""TypeID1-4 packed into one word, TypeID1 highest; 255 is a wildcard."""
	packed = 0
	for column in range(ITEM_TYPE_FIRST, ITEM_TYPE_FIRST + ITEM_TYPE_COUNT):
		(value,) = as_int(fields, REF_CONDITION_ITEM_TABLE, column)
		packed = packed << ITEM_TYPE_BITS | value
	return packed


# ================
# condition_detail
# ================
def condition_detail(condition_id, kind, items, levels, monsters):
	"""The detail the kind reads, 0 while it reads none. A kind that
	needs a detail and has none refuses the cut."""
	if kind in MONSTER_KINDS:
		table, value = REF_CONDITION_MONSTER_TABLE, monsters.get(condition_id)
	elif kind in ITEM_CODE_KINDS:
		table, value = REF_CONDITION_ITEM_TABLE, items.get(condition_id, (None,))[0]
	elif kind in ITEM_TYPE_KINDS:
		table, value = REF_CONDITION_ITEM_TABLE, items.get(condition_id, (None, None))[1]
	elif kind in LEVEL_KINDS:
		table, value = REF_CONDITION_LEVEL_TABLE, levels.get(condition_id)
	else:
		return 0
	if not value:
		raise ValueError(f"condition {condition_id} (kind {kind}) has no {table} row")
	return value


# ================
# parse_ref_reward_titles
# ================
def parse_ref_reward_titles(text, known_ids):
	"""RefAchievementRewardTitle rows of in-service achievements as (achieveId, titleId)."""
	rows = []
	for fields in fields_of(text, REF_REWARD_TITLE_TABLE, 2):
		achieve_id, title_id = as_int(fields, REF_REWARD_TITLE_TABLE, 0, 1)
		if achieve_id <= 0 or title_id <= 0:
			raise ValueError(f"RefAchievementRewardTitle row out of range: {fields!r}")
		if achieve_id in known_ids:
			rows.append((achieve_id, title_id))
	return rows


# ================
# parse_names
# ================
def parse_names(text_table, speech_texts):
	"""codename -> English name, through RefAchievementText's SN codes."""
	codes = {}
	for fields in fields_of(text_table, REF_TEXT_TABLE, 2):
		codes[fields[TEXT_CODENAME]] = fields[TEXT_CODE]
	english = english_by_code(fields for text in speech_texts for fields in
		(line.split("\t") for line in records(text)))
	return {codename: english[code] for codename, code in codes.items() if code in english}


# ================
# english_by_code
# ================
def english_by_code(rows):
	"""SN code -> English text, from name-table rows (Speech&Name and
	textdata_object share the layout); the first row of a code wins."""
	english = {}
	for fields in rows:
		if len(fields) <= SPEECH_ENGLISH_FIELD:
			continue
		value = fields[SPEECH_ENGLISH_FIELD]
		if value and value != SPEECH_UNSET:
			english.setdefault(fields[SPEECH_CODE_FIELD], value)
	return english


# ================
# monster_names
# ================
def monster_names(character_rows, object_rows):
	"""refObjId -> English name, for the monsters the kill kinds name:
	characterdata's id and name code, through textdata_object."""
	english = english_by_code(object_rows)
	names = {}
	for fields in character_rows:
		if len(fields) <= CHARACTER_NAME_CODE_COLUMN or not fields[CHARACTER_ID_COLUMN].isdigit():
			continue
		name = english.get(fields[CHARACTER_NAME_CODE_COLUMN])
		if name:
			names[int(fields[CHARACTER_ID_COLUMN])] = name
	return names


# ================
# condition_label
# ================
def condition_label(kind, detail, monsters):
	"""The English name the condition's line prints: the monster of a
	kill, the item type of a use; empty for a kind that names none."""
	if kind in MONSTER_KINDS:
		return monsters.get(detail, "")
	if kind in ITEM_TYPE_KINDS:
		return ITEM_TYPE_NAMES.get(detail, "")
	return ""


# ================
# build_rows
# ================
def build_rows(tables, speech_texts, monsters=None):
	"""(achievements, conditions, rewards) as the server file's rows.

	tables maps each Ref table name to its text; monsters maps a
	monster's object id to its English name (monster_names). Only
	in-service rows ride; conditions carry their kind's detail and the
	name their line prints; every row sorts into table order. An
	achievement whose name no chunk resolves keeps its codename as its
	name.
	"""
	monsters = monsters or {}
	parsed = parse_ref_achievements(tables[REF_ACHIEVEMENT_TABLE])
	known_ids = {row[0] for row in parsed}
	parsed_conditions = parse_ref_conditions(tables[REF_CONDITION_TABLE], known_ids)
	items = parse_details(tables[REF_CONDITION_ITEM_TABLE], REF_CONDITION_ITEM_TABLE, ITEM_TYPE_FIRST + ITEM_TYPE_COUNT,
		lambda fields: (as_int(fields, REF_CONDITION_ITEM_TABLE, 1)[0], item_type_detail(fields)))
	levels = parse_details(tables[REF_CONDITION_LEVEL_TABLE], REF_CONDITION_LEVEL_TABLE, 2,
		lambda fields: as_int(fields, REF_CONDITION_LEVEL_TABLE, 1)[0])
	targets = parse_details(tables[REF_CONDITION_MONSTER_TABLE], REF_CONDITION_MONSTER_TABLE, 2,
		lambda fields: as_int(fields, REF_CONDITION_MONSTER_TABLE, 1)[0])
	names = parse_names(tables[REF_TEXT_TABLE], speech_texts)
	achievements = sorted(row + (names.get(row[1], row[1]),) for row in parsed)
	conditions = []
	for condition_id, achieve_id, required, kind in parsed_conditions:
		detail = condition_detail(condition_id, kind, items, levels, targets)
		conditions.append((achieve_id, condition_id, kind, required, detail, condition_label(kind, detail, monsters)))
	conditions.sort()
	rewards = sorted(parse_ref_reward_titles(tables[REF_REWARD_TITLE_TABLE], known_ids))
	return achievements, conditions, rewards


# ================
# render
# ================
def render(achievements, conditions, rewards):
	lines = [f"# {FORMAT} - generated by scripts/content/achievement_import.py from the later client's Media.pk2; do not edit."]
	for achieve_id, codename, unlock, category, start, end, name in achievements:
		lines.append(f"A\t{achieve_id}\t{codename}\t{unlock}\t{category}\t{start}\t{end}\t{name}")
	for achieve_id, condition_id, kind, required, detail, label in conditions:
		lines.append(f"C\t{achieve_id}\t{condition_id}\t{kind}\t{required}\t{detail}\t{label}")
	for achieve_id, title_id in rewards:
		lines.append(f"R\t{achieve_id}\t{title_id}")
	return ("\n".join(lines) + "\n").encode("utf-8")


REF_TABLES = (
	REF_ACHIEVEMENT_TABLE, REF_CONDITION_TABLE, REF_CONDITION_ITEM_TABLE, REF_CONDITION_LEVEL_TABLE,
	REF_CONDITION_MONSTER_TABLE, REF_REWARD_TITLE_TABLE, REF_TEXT_TABLE)


# ================
# generate
# ================
def generate(media_path):
	data = sro_pk2.map_archive(str(media_path))
	source = later_tables.Archive.media(data, later_tables.archive_index(data), str(media_path))
	for table in REF_TABLES:
		if not source.has(table):
			raise ValueError(f"{table} not in {media_path}")
	tables = {table: source.file(table).decode("utf-16") for table in REF_TABLES}
	speech = [source.file(part).decode("utf-16") for part in source.files(SPEECH_TABLE)]
	monsters = monster_names(source.rows(CHARACTER_TABLE), source.rows(OBJECT_NAME_TABLE))
	rows = build_rows(tables, speech, monsters)
	return render(*rows), (len(rows[0]), len(rows[1]), len(rows[2]))


#============================================================================
# The variant build's stage
#============================================================================

# ================
# named_client_root
#
# The v1.696 client folder a build names: SRO_V1696_ROOT, else the
# inputs/sro_1696 folder beside the game root (the title cut's rule).
# None when neither names one; default_root lets the tests name a
# folder of their own.
# ================
def named_client_root(env, default_root=None):
	configured = build_env.setting(build_env.V1696_ROOT_ENV, env)
	if configured:
		return Path(configured)
	default = default_root if default_root is not None else MAIN_CHECKOUT_ROOT.parent / "inputs" / "sro_1696"
	return default if default.is_dir() else None


# ================
# achievement_plan
#
# (run, root) for one build environment. No named client: do not run
# (the caller prints the one skip line). A named client with no
# Media.pk2 fails the build instead of shipping an achievement-less
# release whose titles can never be earned - the title cut's
# named-folder rule.
# ================
def achievement_plan(env=None, default_root=None):
	root = named_client_root(env, default_root)
	if root is None:
		return False, None
	if not (root / "Media.pk2").is_file():
		raise SystemExit(f"Achievements: {root} names the later client but holds no Media.pk2; "
			f"restore that folder or unset {build_env.V1696_ROOT_ENV} (a release without the achievement "
			"tables earns no achievement titles)")
	return True, root


# ================
# add_achievements
#
# The stage build_alexandria_variant.py runs right after the title
# cut: achievements.txt into the variant's server textdata, where the
# server bundle's projection picks it up with the root's other
# tables. The skip path also reaps a stale achievements.txt an earlier
# named build of a reused variant root left behind - the file is this
# stage's alone. Later-native, so there is no off switch.
# ================
def add_achievements(native, out, env=None, default_root=None):
	with game_tree.variant_tree(native, out) as variant:
		return stage_achievements(variant, env, default_root)


# ================
# stage_achievements
# ================
def stage_achievements(variant, env, default_root):
	run, root = achievement_plan(env, default_root)
	if not run:
		print("Achievements: skipped (no later client named: SRO_V1696_ROOT is not set and inputs/sro_1696 "
			"is absent; no achievement advances)", flush=True)
		variant_tables.remove_file(variant, ACHIEVEMENT_TABLE)
		return {"enabled": False, "achievements": 0, "conditions": 0, "rewards": 0}
	body, (achievements, conditions, rewards) = generate(verify_media(root))
	variant.write(variant_tables.text_path(ACHIEVEMENT_TABLE), body)
	print(f"Achievements: wrote {achievements} achievements, {conditions} conditions and {rewards} "
		f"reward titles to {ACHIEVEMENT_TABLE}", flush=True)
	return {"enabled": True, "achievements": achievements, "conditions": conditions, "rewards": rewards}


def main():
	parser = argparse.ArgumentParser(description="Cut achievements.txt from the later client's Media.pk2 (#3502).")
	parser.add_argument("--media", required=True, help="the later client's Media.pk2")
	parser.add_argument("--out", required=True, help="achievements.txt to write")
	parser.add_argument("--check", action="store_true", help="fail when the written file differs")
	args = parser.parse_args()
	body, (achievements, conditions, rewards) = generate(Path(args.media))
	out = Path(args.out)
	if args.check:
		if not out.exists() or out.read_bytes() != body:
			print(f"achievement_import: {out} is stale; regenerate without --check")
			return 1
		print(f"achievement_import: {out} current ({achievements} achievements)")
		return 0
	write_atomically(out, body)
	print(f"achievement_import: wrote {achievements} achievements, {conditions} conditions and "
		f"{rewards} reward titles to {out}")
	return 0
