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
REF_CONDITION_MONSTER_TABLE = "RefAchievementConditionMonster.txt"
REF_REWARD_TITLE_TABLE = "RefAchievementRewardTitle.txt"
FORMAT = "opensro-achievements-v1"
# The server table the stage lays in the variant's textdata.
ACHIEVEMENT_TABLE = "achievements.txt"


# ================
# parse_ref_achievements
# ================
def parse_ref_achievements(text):
	"""RefAchievement rows as (id, codename); strict."""
	rows = []
	seen = set()
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < 2:
			raise ValueError(f"RefAchievement row has {len(fields)} fields: {line!r}")
		try:
			achieve_id = int(fields[0])
		except ValueError:
			raise ValueError(f"RefAchievement row has a non-numeric id: {line!r}") from None
		if achieve_id <= 0 or not fields[1] or achieve_id in seen:
			raise ValueError(f"RefAchievement row out of range or duplicated: {line!r}")
		seen.add(achieve_id)
		rows.append((achieve_id, fields[1]))
	return rows


# ================
# parse_ref_conditions
# ================
def parse_ref_conditions(text, known_ids):
	"""RefAchievementCondition rows as (conditionId, achieveId, required, kind).

	The table's own column order puts the condition id first; the
	achievement it belongs to and its requirement must resolve.
	"""
	rows = []
	seen = set()
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < 4:
			raise ValueError(f"RefAchievementCondition row has {len(fields)} fields: {line!r}")
		try:
			condition_id, achieve_id = int(fields[0]), int(fields[1])
			required, kind = int(fields[2]), int(fields[3])
		except ValueError:
			raise ValueError(f"RefAchievementCondition row has a non-numeric field: {line!r}") from None
		if condition_id <= 0 or achieve_id not in known_ids or required <= 0 or kind < 0 or condition_id in seen:
			raise ValueError(f"RefAchievementCondition row out of range or duplicated: {line!r}")
		seen.add(condition_id)
		rows.append((condition_id, achieve_id, required, kind))
	return rows


# ================
# parse_ref_condition_monsters
# ================
def parse_ref_condition_monsters(text, known_condition_ids):
	"""RefAchievementConditionMonster rows as conditionId -> monster object id."""
	details = {}
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < 2:
			raise ValueError(f"RefAchievementConditionMonster row has {len(fields)} fields: {line!r}")
		try:
			condition_id, monster_id = int(fields[0]), int(fields[1])
		except ValueError:
			raise ValueError(f"RefAchievementConditionMonster row has a non-numeric field: {line!r}") from None
		if condition_id not in known_condition_ids or monster_id <= 0 or condition_id in details:
			raise ValueError(f"RefAchievementConditionMonster row out of range or duplicated: {line!r}")
		details[condition_id] = monster_id
	return details


# ================
# parse_ref_reward_titles
# ================
def parse_ref_reward_titles(text, known_ids):
	"""RefAchievementRewardTitle rows as (achieveId, titleId)."""
	rows = []
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < 2:
			raise ValueError(f"RefAchievementRewardTitle row has {len(fields)} fields: {line!r}")
		try:
			achieve_id, title_id = int(fields[0]), int(fields[1])
		except ValueError:
			raise ValueError(f"RefAchievementRewardTitle row has a non-numeric field: {line!r}") from None
		if achieve_id not in known_ids or title_id <= 0:
			raise ValueError(f"RefAchievementRewardTitle row out of range: {line!r}")
		rows.append((achieve_id, title_id))
	return rows


# ================
# build_rows
# ================
def build_rows(achievement_text, condition_text, monster_text, reward_text):
	"""(achievements, conditions, rewards) as the server file's rows.

	Conditions join their monster detail (0 while the kind reads no
	detail here); every row sorts into table order.
	"""
	achievements = parse_ref_achievements(achievement_text)
	known_ids = {row[0] for row in achievements}
	parsed_conditions = parse_ref_conditions(condition_text, known_ids)
	details = parse_ref_condition_monsters(monster_text, {row[0] for row in parsed_conditions})
	conditions = sorted(
		(achieve_id, condition_id, kind, required, details.get(condition_id, 0))
		for condition_id, achieve_id, required, kind in parsed_conditions)
	rewards = sorted(parse_ref_reward_titles(reward_text, known_ids))
	achievements.sort()
	return achievements, conditions, rewards


# ================
# render
# ================
def render(achievements, conditions, rewards):
	lines = [f"# {FORMAT} - generated by scripts/content/achievement_import.py from the later client's Media.pk2; do not edit."]
	for achieve_id, codename in achievements:
		lines.append(f"A\t{achieve_id}\t{codename}")
	for achieve_id, condition_id, kind, required, detail in conditions:
		lines.append(f"C\t{achieve_id}\t{condition_id}\t{kind}\t{required}\t{detail}")
	for achieve_id, title_id in rewards:
		lines.append(f"R\t{achieve_id}\t{title_id}")
	return ("\n".join(lines) + "\n").encode("utf-8")


# ================
# generate
# ================
def generate(media_path):
	data = sro_pk2.map_archive(str(media_path))
	source = later_tables.Archive.media(data, later_tables.archive_index(data), str(media_path))
	for table in (REF_ACHIEVEMENT_TABLE, REF_CONDITION_TABLE, REF_CONDITION_MONSTER_TABLE, REF_REWARD_TITLE_TABLE):
		if not source.has(table):
			raise ValueError(f"{table} not in {media_path}")
	rows = build_rows(
		source.file(REF_ACHIEVEMENT_TABLE).decode("utf-16"),
		source.file(REF_CONDITION_TABLE).decode("utf-16"),
		source.file(REF_CONDITION_MONSTER_TABLE).decode("utf-16"),
		source.file(REF_REWARD_TITLE_TABLE).decode("utf-16"))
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
