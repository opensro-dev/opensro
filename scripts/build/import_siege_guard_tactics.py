"""
===========================================================================

import_siege_guard_tactics.py - the fortress guards' default tactics

Reads the v1.188 shard backup the caravan evidence pins and publishes the
Tab_RefTactics rows whose object is a fortress guard's base row
(COS_GUARD_*_001). The reference server binds a guard summoned from a guard
scroll to its reference's default tactics, and every level row of a guard
names its _001 row as its original reference, so these twelve rows serve
every guard. Run only when the evidence changes; the server embeds the
committed output.

===========================================================================
"""

import argparse
import hashlib
import json
import pathlib
import struct

from build.import_caravan_evidence import (
	DIVERSION_BASIS_DATA,
	DIVERSION_KEEP_BASIS_DATA,
	TACTICS_COLUMNS,
	TACTICS_FIXED_END,
	integer,
)
from build.loot_sql_pages import Backup, variable_fields

GUARD_PREFIX = "COS_GUARD_"
GUARD_BASE_SUFFIX = "_001"
# Six guard kinds in two grades, Chinese, European and Islamic.
GUARD_ROWS = 12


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
# read_guard_tactics
# ================
def read_guard_tactics(backup, names):
	rows = {}
	for _, at, page in backup.named_rows("Tab_RefTactics"):
		if struct.unpack_from("<H", page, at + 2)[0] != TACTICS_FIXED_END:
			raise ValueError("Unsupported Tab_RefTactics row layout")
		code = names.get(integer(page, at + 8, 4, False), "")
		if not code.startswith(GUARD_PREFIX) or not code.endswith(GUARD_BASE_SUFFIX):
			continue
		row = {name: integer(page, at + offset, width, signed) for name, offset, width, signed in TACTICS_COLUMNS}
		row["DiversionBasisData"] = [integer(page, at + DIVERSION_BASIS_DATA + 4 * i, 4, True) for i in range(8)]
		row["DiversionKeepBasisData"] = [integer(page, at + DIVERSION_KEEP_BASIS_DATA + 4 * i, 4, True) for i in range(8)]
		row["HasAggroType"] = False
		row["AggroType"] = 0
		listed = rows.setdefault(code, [])
		if row not in listed:
			listed.append(row)
	if len(rows) != GUARD_ROWS:
		raise ValueError("Expected " + str(GUARD_ROWS) + " guard tactics, found " + str(len(rows)))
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
	args = parser.parse_args()
	backup = Backup(args.backup)
	try:
		rows = read_guard_tactics(backup, read_codenames(backup))
	finally:
		backup.close()
	with args.backup.open("rb") as source:
		digest = hashlib.file_digest(source, "sha256").hexdigest()
	document = {"Source": digest, "Rows": {code: rows[code] for code in sorted(rows)}}
	args.output.write_text(json.dumps(document, indent="\t") + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
	main()
