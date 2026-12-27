"""
===========================================================================

import_siege_guard_tactics.py - default tactics of guards and quest monsters

Reads the v1.188 shard backup the caravan evidence pins and publishes one set
of Tab_RefTactics rows:

- guards: the fortress guards' base rows (COS_GUARD_*_001). The reference
  server binds a guard summoned from a guard scroll to its reference's default
  tactics, and every level row of a guard names its _001 row as its original
  reference, so these twelve rows serve every guard.
- hwan: the soldiers, souls and tombstone the Blue Berserk quests spawn.
- helpers: the monsters three Forgotten World bosses call to their side.

The source is the backup itself, or with --tsv the directory of its table
export (Tab_RefTactics.tsv, _RefObjCommon.tsv). The export writes the same
rows; its own SHA-256 is what the document then names.

Run only when the evidence changes; the server embeds the committed output.

===========================================================================
"""

import argparse
import csv
import hashlib
import json
import pathlib
import re
import struct

from build.import_caravan_evidence import (
	DIVERSION_BASIS_DATA,
	DIVERSION_KEEP_BASIS_DATA,
	TACTICS_COLUMNS,
	TACTICS_FIXED_END,
	integer,
)
from build.loot_sql_pages import Backup, variable_fields

# Each set: the codenames it takes, and how many there are.
SETS = {
	# Six guard kinds in two grades, Chinese, European and Islamic.
	"guards": (re.compile(r"COS_GUARD_.*_001"), 12),
	# Four soldiers of each race, two souls and the tombstone.
	"hwan": (re.compile(r"MOB_QT_(CH|EU)_SOLDIER_0[12]_[12]|MOB_QT_CH_CHARGHOST_0[12]|MOB_QT_CH_TOMBSTONE_01"), 11),
	# Six Togui kinds in six tiers and three Flame kinds in eight.
	"helpers": (re.compile(
		r"MOB_GOD_TOGUI_TOGUI(CRAZY|SOLDIER|BOOM|MAGIC|DOLL|GENERAL)_[ABC][12]"
		r"|MOB_GOD_FLAME_(EVIL|CRAZY|CAPTAIN)_[AB][1-4]"), 60),
}

# The export's files and the column each published field comes from.
TACTICS_TABLE = "Tab_RefTactics.tsv"
OBJECT_TABLE = "_RefObjCommon.tsv"
OBJECT_ID_COLUMN = 1
OBJECT_CODE_COLUMN = 2
EXPORT_COLUMNS = {
	"ID": "dwTacticsID", "ObjectID": "dwObjID", "AIQoS": "btAIQoS", "MaxStamina": "nMaxStamina",
	"StaminaVariance": "btMaxStaminaVariance", "SightRange": "nSightRange", "AggressType": "btAggressType",
	"AggressData": "AggressData", "ChangeTarget": "btChangeTarget", "HelpRequest": "btHelpRequestTo",
	"HelpResponse": "btHelpResponseTo", "BattleStyle": "btBattleStyle", "BattleStyleData": "BattleStyleData",
	"DiversionBasis": "btDiversionBasis", "DiversionKeepBasis": "btDiversionKeepBasis",
	"KeepDistance": "btKeepDistance", "KeepDistanceData": "KeepDistanceData", "TraceType": "btTraceType",
	"TraceBoundary": "btTraceBoundary", "TraceData": "TraceData", "HomingType": "btHomingType",
	"HomingData": "HomingData", "AggressOnHoming": "btAggressTypeOnHoming", "FleeType": "btFleeType",
	"ChampionID": "dwChampionTacticsID", "Flags": "AdditionOptionFlag",
}
BASIS_COUNT = 8


# ================
# read_codenames
# ================
def read_codenames(backup):
	names = {}
	for _, at, page in backup.named_rows("_RefObjCommon"):
		fields = variable_fields(page, at)
		if not fields:
			continue
		names[struct.unpack_from("<I", page, at + 4)[0]] = fields[0].decode("ascii", errors="backslashreplace")
	return names


# ================
# keep_row
#
# Files one object's row, a repeated one once.
# ================
def keep_row(rows, code, row):
	row["HasAggroType"] = False
	row["AggroType"] = 0
	listed = rows.setdefault(code, [])
	if row not in listed:
		listed.append(row)


# ================
# checked_rows
#
# The complete set, each object's rows by tactics.
# ================
def checked_rows(rows, want):
	if len(rows) != want:
		raise ValueError("Expected tactics of " + str(want) + " objects, found " + str(len(rows)))
	for listed in rows.values():
		listed.sort(key=lambda row: row["ID"])
	return rows


# ================
# read_default_tactics
# ================
def read_default_tactics(backup, names, admitted, want):
	rows = {}
	for _, at, page in backup.named_rows("Tab_RefTactics"):
		if struct.unpack_from("<H", page, at + 2)[0] != TACTICS_FIXED_END:
			raise ValueError("Unsupported Tab_RefTactics row layout")
		code = names.get(integer(page, at + 8, 4, False), "")
		if not admitted.fullmatch(code):
			continue
		row = {name: integer(page, at + offset, width, signed) for name, offset, width, signed in TACTICS_COLUMNS}
		row["DiversionBasisData"] = [integer(page, at + DIVERSION_BASIS_DATA + 4 * i, 4, True) for i in range(8)]
		row["DiversionKeepBasisData"] = [integer(page, at + DIVERSION_KEEP_BASIS_DATA + 4 * i, 4, True) for i in range(8)]
		keep_row(rows, code, row)
	return checked_rows(rows, want)


# ================
# export_table
#
# One table of the export: its header and its rows.
# ================
def export_table(path):
	raw = path.read_bytes()
	text = raw.decode("utf-16" if raw.startswith(b"\xff\xfe") else "utf-8")
	rows = csv.reader(text.splitlines(), delimiter="\t", quoting=csv.QUOTE_NONE)
	return next(rows), rows


# ================
# export_tactics
#
# The admitted objects' rows from the export, shaped as the backup's are.
# ================
def export_tactics(directory, admitted, want):
	_, objects = export_table(directory / OBJECT_TABLE)
	names = {row[OBJECT_ID_COLUMN]: row[OBJECT_CODE_COLUMN] for row in objects}
	header, table = export_table(directory / TACTICS_TABLE)
	columns = {name: header.index(source) for name, source in EXPORT_COLUMNS.items()}
	basis = [header.index("DiversionBasisData%d" % n) for n in range(1, BASIS_COUNT + 1)]
	keep = [header.index("DiversionKeepBasisData%d" % n) for n in range(1, BASIS_COUNT + 1)]
	rows = {}
	for source in table:
		code = names.get(source[columns["ObjectID"]], "")
		if not admitted.fullmatch(code):
			continue
		row = {name: int(source[at]) for name, at in columns.items()}
		row["DiversionBasisData"] = [int(source[at]) for at in basis]
		row["DiversionKeepBasisData"] = [int(source[at]) for at in keep]
		keep_row(rows, code, row)
	return checked_rows(rows, want)


# ================
# backup_tactics
# ================
def backup_tactics(path, admitted, want):
	backup = Backup(path)
	try:
		return read_default_tactics(backup, read_codenames(backup), admitted, want)
	finally:
		backup.close()


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("source", type=pathlib.Path, help="the shard backup, or its export directory with --tsv")
	parser.add_argument("output", type=pathlib.Path)
	parser.add_argument("--set", choices=sorted(SETS), default="guards")
	parser.add_argument("--tsv", action="store_true")
	args = parser.parse_args()
	read = export_tactics if args.tsv else backup_tactics
	rows = read(args.source, *SETS[args.set])
	pinned = args.source / TACTICS_TABLE if args.tsv else args.source
	with pinned.open("rb") as source:
		digest = hashlib.file_digest(source, "sha256").hexdigest()
	document = {"Source": digest, "Rows": {code: rows[code] for code in sorted(rows)}}
	args.output.write_text(json.dumps(document, indent="\t") + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
	main()
