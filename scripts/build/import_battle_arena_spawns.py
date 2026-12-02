"""
===========================================================================

import_battle_arena_spawns.py - the Battle Arena Score worlds' monster
spots and the Flag worlds' poles, as committed evidence

Port-only, not native: the v1.150 client has no Battle Arena. The v1.188
reference database places the Score worlds' monsters in its world NPC
table (_RefGameWorldNPC): one row per spot and level band, read as

	+0  u32 id          +4  u16 region      +6  i16 x
	+8  i16 height      +10 i16 z           +12 u32 band (1-6)
	+16 u32 points      +20 u32 count       +24 u32 respawn (s)
	+28 u32 rarity      +32 u32 radius

then the world and the monster codename as text. The fields' meanings are
read off the rows: each band holds a full set of spots; the points are
the Score rule's 1/3/8/60 (the later client's description); the rarity
is 0/1/4/7 beside them (normal, champion, giant, elite). Both reference
databases (v1.188 and ISRO-R) carry the same 294 rows.

The same table places the Flag worlds' poles (#3910 slice 5): 39 rows of
NPC_BATTLE_ARENA_FLAGWAR_* codenames at a place, their number columns
all zero (one, three and nine sets of a centre pole flying the flag and
an empty red and blue team pole for the 8/16/32 worlds).

Run only when updating evidence (writes the server's embedded table):

	python -B scripts/build/import_battle_arena_spawns.py --vsro <SRO_VT_SHARD.bak>

===========================================================================
"""

import argparse
import struct
from pathlib import Path

from build.loot_sql_pages import Backup, variable_fields

DATA = Path(__file__).resolve().parents[2] / "apps" / "server" / "internal" / "game" / "world" / "battlearena" / "data"
OUTPUT = DATA / "score_spawns.tsv"
POLES_OUTPUT = DATA / "flag_poles.tsv"
TABLE = "_RefGameWorldNPC"
WORLD_PREFIX = "INS_ARENA_SCORE_"
ROW_FORMAT = "<IHhhh6I"
HEADER = ("world", "codename", "band", "region", "x", "height", "z", "points", "count", "respawn_s", "rarity",
	"radius")
# The rows the pinned backups hold; another count is another backup.
EXPECTED_ROWS = 294

FLAG_PREFIX = "INS_ARENA_FLAG_"
POLE_HEADER = ("world", "codename", "region", "x", "height", "z")
EXPECTED_POLES = 39


# ================
# read_spawns
# ================
def read_spawns(path):
	backup = Backup(Path(path))
	rows = []
	try:
		for _, at, page in backup.named_rows(TABLE):
			end = struct.unpack_from("<H", page, at + 2)[0]
			fields = variable_fields(page, at)
			if len(fields) < 2 or end - 4 < struct.calcsize(ROW_FORMAT):
				continue
			world = fields[0].decode("ascii")
			if not world.startswith(WORLD_PREFIX):
				continue
			row_id, region, x, height, z, band, points, count, respawn, rarity, radius = struct.unpack_from(
				ROW_FORMAT, page, at + 4)
			rows.append((row_id, world, fields[1].decode("ascii"), band, region, x, height, z, points, count, respawn,
				rarity, radius))
	finally:
		backup.close()
	if len(rows) != EXPECTED_ROWS:
		raise SystemExit(f"{TABLE}: {len(rows)} Score rows, the pinned backups hold {EXPECTED_ROWS}")
	rows.sort()
	return [row[1:] for row in rows]


# ================
# read_poles
#
# The Flag worlds' rows: world, codename and place, in id order.
# ================
def read_poles(path):
	backup = Backup(Path(path))
	rows = []
	try:
		for _, at, page in backup.named_rows(TABLE):
			end = struct.unpack_from("<H", page, at + 2)[0]
			fields = variable_fields(page, at)
			if len(fields) < 2 or end - 4 < struct.calcsize(ROW_FORMAT):
				continue
			world = fields[0].decode("ascii")
			if not world.startswith(FLAG_PREFIX):
				continue
			row_id, region, x, height, z = struct.unpack_from(ROW_FORMAT, page, at + 4)[:5]
			rows.append((row_id, world, fields[1].decode("ascii"), region, x, height, z))
	finally:
		backup.close()
	if len(rows) != EXPECTED_POLES:
		raise SystemExit(f"{TABLE}: {len(rows)} Flag rows, the pinned backups hold {EXPECTED_POLES}")
	rows.sort()
	return [row[1:] for row in rows]


# ================
# write_table
# ================
def write_table(path, header, rows):
	path.parent.mkdir(parents=True, exist_ok=True)
	lines = ["\t".join(header)] + ["\t".join(str(value) for value in row) for row in rows]
	path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
	print(f"wrote {len(rows)} rows to {path}")


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__.splitlines()[3])
	parser.add_argument("--vsro", required=True, help="the v1.188 SRO_VT_SHARD backup")
	args = parser.parse_args()
	write_table(OUTPUT, HEADER, read_spawns(args.vsro))
	write_table(POLES_OUTPUT, POLE_HEADER, read_poles(args.vsro))


if __name__ == "__main__":
	main()
