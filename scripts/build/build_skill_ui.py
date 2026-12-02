"""
===========================================================================

build_skill_ui.py - the skill window's projection of the native skill tables

The "skill-ui" family (families/looseFamilies.mjs) runs this through
pythonRun.mjs. It reads the published skillData.json and
skillMasteryData.json and writes assets/data/skillUi.json: the masteries,
the skill groups and the skills the native skill window lays out.

A skill that is another skill's next level (column 20) is a chain
follower: the window shows the chain's first skill only, so followers are
left out.

An unchanged projection keeps its file and its mtime, so the build's stat
fingerprints and sidecar checks stay fresh.

===========================================================================
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from core.sro_paths import PUBLIC_ROOT

DATA_ROOT = PUBLIC_ROOT / "assets" / "data"
SKILL_DATA = DATA_ROOT / "skillData.json"
MASTERY_DATA = DATA_ROOT / "skillMasteryData.json"
SKILL_UI = DATA_ROOT / "skillUi.json"

PROJECTION_VERSION = 1

# skilldata columns
SKILL_ID = 0
SKILL_GROUP = 1
SKILL_LEVEL = 2
SKILL_MASTERY = 4
SKILL_ROW = 16
SKILL_COLUMN = 17
SKILL_ICON = 18
SKILL_NAME = 19
SKILL_NEXT = 20
SKILL_STUDY = 28
SKILL_MIN_COLUMNS = 20
SKILL_CHAIN_MIN_COLUMNS = 21
NO_STUDY = "xxx"

# Rows and columns the window has: anything outside is not laid out.
WINDOW_ROW_LIMIT = 255
WINDOW_COLUMN_LIMIT = 8

# skillmasterydata mastery rows
MASTERY_ID = 0
MASTERY_NAME = 2
MASTERY_COUNT = 3
MASTERY_TAB_NAME = 5
MASTERY_TAB = 6
MASTERY_ICON = 11
MASTERY_MIN_COLUMNS = 13
MASTERY_NO_TAB = 255

# skillmasterydata group rows
GROUP_MASTERY = 2
GROUP_ROW = 4
GROUP_NAME = 5
GROUP_ICON = 6
GROUP_MIN_COLUMNS = 7


"""
================
numbered_rows

Each tab-separated row whose first column is a number, split, keeping only
rows with at least min_columns columns.
================
"""
def numbered_rows(lines: list[str], min_columns: int) -> list[list[str]]:
	rows = []
	for line in lines:
		columns = line.split("\t")
		if len(columns) >= min_columns and columns[0].isdigit():
			rows.append(columns)
	return rows


"""
================
chain_followers

Every skill some skill names as its next level.
================
"""
def chain_followers(skill_rows: list[list[str]]) -> set[int]:
	followers = set()
	for columns in skill_rows:
		if len(columns) < SKILL_CHAIN_MIN_COLUMNS:
			continue
		nxt = columns[SKILL_NEXT]
		if nxt.isdigit() and int(nxt) != 0:
			followers.add(int(nxt))
	return followers


"""
================
project_masteries
================
"""
def project_masteries(mastery_lines: list[str]) -> list[dict]:
	masteries = []
	for c in numbered_rows(mastery_lines, MASTERY_MIN_COLUMNS):
		if not c[MASTERY_TAB].isdigit() or int(c[MASTERY_TAB]) == MASTERY_NO_TAB:
			continue
		masteries.append({
			"id": int(c[MASTERY_ID]),
			"name": c[MASTERY_NAME],
			"count": int(c[MASTERY_COUNT]),
			"tab": int(c[MASTERY_TAB]),
			"tabName": c[MASTERY_TAB_NAME],
			"icon": c[MASTERY_ICON],
		})
	return masteries


"""
================
project_groups

Group rows are keyed by mastery and row, not by an id in column 0.
================
"""
def project_groups(group_lines: list[str]) -> list[dict]:
	groups = []
	for line in group_lines:
		c = line.split("\t")
		if len(c) < GROUP_MIN_COLUMNS or not c[GROUP_MASTERY].isdigit() or not c[GROUP_ROW].isdigit():
			continue
		groups.append({
			"mastery": int(c[GROUP_MASTERY]),
			"row": int(c[GROUP_ROW]),
			"name": c[GROUP_NAME],
			"icon": "icon/" + c[GROUP_ICON],
		})
	return groups


"""
================
project_skills

The skills the window lays out: inside its rows and columns, and not a
chain follower.
================
"""
def project_skills(skill_lines: list[str]) -> list[dict]:
	rows = numbered_rows(skill_lines, SKILL_MIN_COLUMNS)
	followers = chain_followers(rows)
	skills = []
	for c in rows:
		if int(c[SKILL_ROW]) >= WINDOW_ROW_LIMIT or int(c[SKILL_COLUMN]) >= WINDOW_COLUMN_LIMIT:
			continue
		skill_id = int(c[SKILL_ID])
		if skill_id in followers:
			continue
		study = c[SKILL_STUDY] if len(c) > SKILL_STUDY and c[SKILL_STUDY] != NO_STUDY else ""
		skills.append({
			"id": skill_id,
			"group": int(c[SKILL_GROUP]),
			"level": int(c[SKILL_LEVEL]),
			"mastery": int(c[SKILL_MASTERY]),
			"row": int(c[SKILL_ROW]),
			"column": int(c[SKILL_COLUMN]),
			"icon": "icon/" + c[SKILL_ICON] if c[SKILL_ICON].endswith(".ddj") else "",
			"name": c[SKILL_NAME],
			"study": study,
		})
	return skills


"""
================
project

The projection's text for the two source files.
================
"""
def project(skill_data: Path, mastery_data: Path) -> str:
	skills = json.loads(skill_data.read_text(encoding="utf-8"))
	mastery = json.loads(mastery_data.read_text(encoding="utf-8"))
	out = {
		"version": PROJECTION_VERSION,
		"sources": {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (skill_data, mastery_data)},
		"masteries": project_masteries(mastery["masteryRows"]),
		"groups": project_groups(mastery["groupRows"]),
		"skills": project_skills(skills["rows"]),
	}
	return json.dumps(out, separators=(",", ":")) + "\n"


"""
================
main

Writes the projection into the shared generated tree, so it parses its
arguments first: --help prints the usage and an unknown argument
refuses, both before anything is read or written.
================
"""
def main(argv=None) -> None:
	argparse.ArgumentParser(
		description="Project skillData.json and skillMasteryData.json into assets/data/skillUi.json "
		"(writes the generated tree; the skill-ui family runs it).",
	).parse_args(argv)
	text = project(SKILL_DATA, MASTERY_DATA)
	if not SKILL_UI.exists() or SKILL_UI.read_text(encoding="utf-8") != text:
		SKILL_UI.write_text(text, encoding="utf-8")
	ui = json.loads(text)
	print(len(ui["masteries"]), len(ui["groups"]), len(ui["skills"]), SKILL_UI.stat().st_size)


if __name__ == "__main__":
	main()
