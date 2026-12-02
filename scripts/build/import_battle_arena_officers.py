"""
===========================================================================

import_battle_arena_officers.py - the Battle Arena officers' town stands
and facing, as committed evidence

Port-only, not native: the v1.150 client has no Battle Arena. The later
client's npcpos places the arena manager at six town stands and the
exchanger at one, but carries no heading column (npc_headings.go), so a
stand with no heading row faced 0 and the Jangan manager stood turned
away from the plaza (#3910). The ISRO-R shard's nest table places the
same seven stands, to the npcpos row's own coordinates, with their
wInitialDir. The v1.188 shard agrees on five of them, places the
Donwhang manager elsewhere and has no exchanger nest, so the ISRO-R
rows are the evidence (its positions are the stands this port stands).

Writes apps/server/internal/game/world/battlearena/data/officer_stands.tsv:
codename, nest, region, x, y, z, heading. Run only when updating
evidence; reads the backup, never restores or modifies a database:

	python -B scripts/build/import_battle_arena_officers.py --isror <SILKROAD_R_SHARD.bak>

===========================================================================
"""

import argparse
import hashlib
import struct
from pathlib import Path

from build.import_caravan_evidence import integer
from build.import_roc_quest_nests import NEST_COLUMNS, NEST_FIXED_END, NEST_POSITION, census_rows, read_columns
from build.loot_sql_pages import Backup, variable_fields

OUTPUT = (Path(__file__).resolve().parents[2] / "apps" / "server" / "internal" / "game" / "world" / "battlearena" /
	"data" / "officer_stands.tsv")
# The ISRO-R shard backup the NPC heading supplement pins.
SOURCE_SHA256 = "89c6835f8e51b1a75950242c89cf3ad639ea7d50a22191a90632cca333664a45"
CODENAMES = ("NPC_BATTLE_ARENA_MANAGER", "NPC_BATTLE_ARENA_EXCHANGER")
HEADER = ("codename", "nest", "region", "x", "y", "z", "heading")
# The stands the pinned backup holds: six managers and one exchanger.
EXPECTED_STANDS = 7
# Tab_RefTactics' object column, after the record header and its id.
TACTICS_OBJECT = 8
HASH_CHUNK = 1 << 20


# ================
# sha256_of
# ================
def sha256_of(path):
	digest = hashlib.sha256()
	with open(path, "rb") as handle:
		for chunk in iter(lambda: handle.read(HASH_CHUNK), b""):
			digest.update(chunk)
	return digest.hexdigest()


# ================
# read_stands
#
# The officers' objects by codename, their tactics, then every nest row
# naming one of those tactics (both nest tables hold the same rows; a
# repeated nest must agree).
# ================
def read_stands(path):
	backup = Backup(Path(path))
	try:
		objects = {}
		for _, at, page in backup.named_rows("_RefObjCommon"):
			fields = variable_fields(page, at)
			code = fields[0].decode("ascii", "replace") if fields else ""
			if code in CODENAMES:
				objects[integer(page, at + 4, 4, True)] = code
		tactics = {}
		for _, at, page in backup.named_rows("Tab_RefTactics"):
			code = objects.get(integer(page, at + TACTICS_OBJECT, 4, False))
			if code:
				tactics[integer(page, at + 4, 4, True)] = code
		stands = {}
		for at, page in census_rows(backup, NEST_FIXED_END):
			if struct.unpack_from("<H", page, at + 2)[0] != NEST_FIXED_END:
				continue
			row = read_columns(page, at, NEST_COLUMNS)
			code = tactics.get(row["dwTacticsID"])
			if not code:
				continue
			x, y, z = struct.unpack_from("<fff", page, at + NEST_POSITION)
			stand = (code, row["dwNestID"], row["nRegionDBID"], f"{x:.2f}", f"{y:.2f}", f"{z:.2f}", row["wInitialDir"])
			if stands.get(row["dwNestID"], stand) != stand:
				raise SystemExit(f"nest {row['dwNestID']}: the two nest tables disagree")
			stands[row["dwNestID"]] = stand
	finally:
		backup.close()
	if len(stands) != EXPECTED_STANDS:
		raise SystemExit(f"{len(stands)} officer stands, the pinned backup holds {EXPECTED_STANDS}")
	return [stands[nest] for nest in sorted(stands)]


# ================
# write_table
# ================
def write_table(path, rows):
	path.parent.mkdir(parents=True, exist_ok=True)
	lines = ["\t".join(HEADER)] + ["\t".join(str(value) for value in row) for row in rows]
	path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
	print(f"wrote {len(rows)} rows to {path}")


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__.splitlines()[3])
	parser.add_argument("--isror", required=True, help="the ISRO-R SILKROAD_R_SHARD backup")
	args = parser.parse_args()
	if sha256_of(args.isror) != SOURCE_SHA256:
		raise SystemExit(f"{args.isror} is not the pinned ISRO-R shard backup")
	write_table(OUTPUT, read_stands(args.isror))


if __name__ == "__main__":
	main()
