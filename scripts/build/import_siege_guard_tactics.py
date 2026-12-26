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

Run only when the evidence changes; the server embeds the committed output.

===========================================================================
"""

import argparse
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
}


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
		row["HasAggroType"] = False
		row["AggroType"] = 0
		listed = rows.setdefault(code, [])
		if row not in listed:
			listed.append(row)
	if len(rows) != want:
		raise ValueError("Expected tactics of " + str(want) + " objects, found " + str(len(rows)))
	for listed in rows.values():
		listed.sort(key=lambda row: row["ID"])
	return rows


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("backup", type=pathlib.Path)
	parser.add_argument("output", type=pathlib.Path)
	parser.add_argument("--set", choices=sorted(SETS), default="guards")
	args = parser.parse_args()
	backup = Backup(args.backup)
	try:
		rows = read_default_tactics(backup, read_codenames(backup), *SETS[args.set])
	finally:
		backup.close()
	with args.backup.open("rb") as source:
		digest = hashlib.file_digest(source, "sha256").hexdigest()
	document = {"Source": digest, "Rows": {code: rows[code] for code in sorted(rows)}}
	args.output.write_text(json.dumps(document, indent="\t") + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
	main()
