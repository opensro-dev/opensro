"""
===========================================================================
import_ai_skill_bindings.py - the v1.188 AI skill table, joined to v1.150

Tab_RefAISkill gives a tactics its extra skills and when to use them:
condition kind 0 at a share of health, kind 1 on a timer. This publishes
the whole table (198 rows) as one artifact the monster catalog embeds:
each row's skill codename resolved to its v1.150 skill ID from the
textdata skill shards the server itself loads, or 0 where the v1.150
table has no such skill (the later uniques' skills, installed by their
own steps). A codename with two different v1.150 IDs refuses the run.

--later names the server's published textdata. From it only the rows in
LATER_BOSS_SKILLS resolve: attacks and self effects on a timer, and the
summons of three bosses at a share of health. The Undine's summons are left
out on purpose: her helpers have as much health as she has. They stay 0.

The artifact pins its source: the generated header carries the source
table's SHA256, and the Go loader refuses an artifact whose pin is not
the one it was built against.
===========================================================================
"""

import argparse
import csv
import hashlib
import io
import pathlib

# The source table's columns, in order (the v1.188 shard export).
SOURCE_COLUMNS = ["TacticsID", "SkillCodeName", "ExcuteConditionType", "ExcuteConditionData", "Option"]
# A skilldata row: Service, ID, GroupID, Basic_Code (the codename).
SKILL_ID_COLUMN = 1
SKILL_CODE_COLUMN = 3
# The shard index the client and server both read (skilldata_load.go).
SKILL_INDEX = "skilldata.txt"
SKILL_VIRTUAL = "skilldata_virtual.txt"
# The Forgotten World bosses' skills in use: (codename prefix, suffix).
LATER_BOSS_SKILLS = (
	# Timed attacks.
	("MSKILL_GOD_FLAME_COWKING_", "_ATTACK04"),
	("MSKILL_GOD_TOGUI_TOGUIELDER_", "_ATTACK03"),
	# Self effects on a timer.
	("MSKILL_GOD_TOGUI_TOGUIGENERAL_", "_ATTACK04"),
	("MSKILL_GOD_GHOST_BEAST_", "_ATTACK03"),
	# Summons at a share of health.
	("MSKILL_GOD_FLAME_COWKING_", "_ATTACK05"),
	("MSKILL_GOD_TOGUI_TOGUIELDER_", "_ATTACK04"),
	("MSKILL_GOD_TOGUI_TOGUICAPTAIN_", "_ATTACK05"),
)


# ================
# skill_ids
#
# Codename -> v1.150 skill ID over the index's shards plus the virtual
# shard, the server's own set. Two IDs for one codename refuse.
# ================
def skill_ids(textdata):
	index = (textdata / SKILL_INDEX).read_bytes().decode("utf-16").splitlines()
	shards = [line.strip().lower() for line in index if line.strip()]
	ids = {}
	for name in shards + [SKILL_VIRTUAL]:
		text = (textdata / name).read_bytes().decode("utf-16")
		for line in text.splitlines():
			columns = line.split("\t")
			if len(columns) <= SKILL_CODE_COLUMN or not columns[SKILL_ID_COLUMN].isdigit():
				continue
			code, skill = columns[SKILL_CODE_COLUMN], int(columns[SKILL_ID_COLUMN])
			if code in ids and ids[code] != skill:
				raise ValueError("skill codename with two v1.150 IDs: " + code)
			ids[code] = skill
	return ids


# ================
# later_ids
#
# The published textdata's IDs for the later bosses' skills in use. One
# that is missing there refuses, so a wrong directory cannot blank a row.
# ================
def later_ids(textdata, rows):
	published = skill_ids(textdata)
	ids = {}
	for row, _ in rows:
		code = row["SkillCodeName"]
		if any(code.startswith(prefix) and code.endswith(suffix) for prefix, suffix in LATER_BOSS_SKILLS):
			ids[code] = published[code]
	return ids


# ================
# source_rows
#
# The table's rows with each row's byte offset in the source, in
# authored order. The header must be the export's own.
# ================
def source_rows(raw):
	text = raw.decode("utf-8")
	reader = csv.reader(io.StringIO(text), delimiter="\t")
	if next(reader) != SOURCE_COLUMNS:
		raise ValueError("Tab_RefAISkill header is not the export's")
	rows, offset = [], len(raw.split(b"\n", 1)[0]) + 1
	for line in text.splitlines()[1:]:
		if not line:
			continue
		row = next(csv.reader([line], delimiter="\t"))
		if len(row) != len(SOURCE_COLUMNS):
			raise ValueError("Tab_RefAISkill row with %d columns at byte %d" % (len(row), offset))
		rows.append((dict(zip(SOURCE_COLUMNS, row)), offset))
		offset += len(line.encode("utf-8")) + 1
	return rows


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("source", type=pathlib.Path, help="Tab_RefAISkill.tsv (v1.188 shard export)")
	parser.add_argument("textdata", type=pathlib.Path, help="v1.150 textdata directory")
	parser.add_argument("output", type=pathlib.Path)
	parser.add_argument("--later", type=pathlib.Path, help="the server's published textdata directory")
	args = parser.parse_args()
	raw = args.source.read_bytes()
	digest = hashlib.sha256(raw).hexdigest()
	rows = source_rows(raw)
	ids = skill_ids(args.textdata)
	later = later_ids(args.later, rows) if args.later else {}
	kinds = {0: 0, 1: 0}
	resolved = 0
	lines = []
	for row, offset in rows:
		kind = int(row["ExcuteConditionType"])
		if kind not in kinds:
			raise ValueError("unsupported condition kind %s at byte %d" % (row["ExcuteConditionType"], offset))
		kinds[kind] += 1
		code = row["SkillCodeName"]
		skill = ids.get(code, 0)
		resolved += skill != 0
		skill = skill or later.get(code, 0)
		lines.append("\t".join([
			row["TacticsID"], str(skill), code, row["ExcuteConditionType"],
			row["ExcuteConditionData"], row["Option"], str(offset)]))
	header = [
		"# Generated by scripts/build/import_ai_skill_bindings.py; DO NOT EDIT.",
		"# SourceSHA256: " + digest,
		"# Rows: %d (kind 0: %d, kind 1: %d); v1.150-resolved: %d; later: %d; unresolved: %d" % (
			len(lines), kinds[0], kinds[1], resolved, len(later), len(lines) - resolved - len(later)),
		"# tactics\tskill\tcodename\ttype\tdata\toption\tsource-offset",
	]
	args.output.write_text("\n".join(header + lines) + "\n", encoding="utf-8", newline="\n")
	print("Wrote %d AI skill bindings (%d resolved, %d later)" % (len(lines), resolved, len(later)))


if __name__ == "__main__":
	main()
