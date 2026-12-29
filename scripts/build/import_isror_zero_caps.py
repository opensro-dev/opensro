"""
===========================================================================
import_isror_zero_caps.py - native caps for the nests the v1.188 shard zeroed

The population evidence (scripts/analysis/extract_shard_bak.py, from the
v1.188 shard backup) sets dwMaxTotalCount 0 on standalone nests the shard
had disabled. ISRO-R's archived Tab_RefNest_Back keeps the same nests, by
region and float32 anchor, with their native caps. For every zero-cap
evidence row that no hive caps (v1188_hive_caps.tsv max-live 0) this writes
that cap, and refuses to write anything if a row has no single one.

The archive's caps belong to a later balance: they are above the v1.188 cap
on most nests both hold (MOB_CH_BANDIT 16 or 20 where v1.188 has 10 or 8).
A second VSRO shard keeps the zeroed nests live. Where it agrees with the
v1.188 evidence on every live nest of a monster, its cap for that monster's
zeroed nests wins over the archive's: the Bandit Stronghold building holds 2
per nest, not 16 and 14. INFERENCE: that this is also the v1.188 cap. The
v1.188 backup itself holds 0 there, so the agreement on the live nests is the
only evidence. Where the two shards differ on a monster (the Stone Cave), the
archive's cap stays.

Both VSRO and ISRO-R backups hold a Tab_RefNest, so the VSRO backup is
checked against its pinned digest before anything is read or written.

ISRO-R's active Tab_RefNest is never read: it holds its operator's tuning
(cap 5, radius 20, generate radius 40 on 5,124 outdoor nests), where
Tab_RefNest_Back holds the radii the v1.188 data shows (#4149). Reads the
backups; it never restores or modifies a database.
===========================================================================
"""

import argparse
import hashlib
import pathlib
import struct

from build.isror_nest_table import NATIVE_NEST_TABLE
from build.loot_sql_pages import Backup

# Anchors match within this distance: the evidence prints float32 values
# rounded to six figures.
ANCHOR_EPSILON = 0.05
# Tab_RefNest fixed-row offsets.
NEST_REGION, NEST_POSITION, NEST_MAX_TOTAL = 12, 14, 48
# Evidence columns: the monster's codename and its nest's dwMaxTotalCount.
EVIDENCE_CODENAME, EVIDENCE_CAP = 0, 10
# The second VSRO shard's one nest table, and the name its rows carry.
VSRO_NEST_TABLE = "Tab_RefNest"
VSRO_SOURCE = "VSRO:Tab_RefNest"
# The same pinned shard as import_temple_trigger_evidence.py.
VSRO_SHA256 = "b4d85a043ebce36c8704768dce0dfa63ff9418c8489241d8441b7902e28fa37a"


# ================
# evidence_rows
# ================
def evidence_rows(path):
	for line in path.read_text(encoding="utf-8").splitlines():
		if line and not line.startswith("#"):
			yield line.split("\t")


# ================
# read_nests
#
# Region -> [(x, z, cap)] from one nest table of a backup.
# ================
def read_nests(path, table):
	backup = Backup(path)
	nests = {}
	try:
		for _, at, page in backup.named_rows(table):
			fixed = struct.unpack_from("<H", page, at + 2)[0]
			raw = page[at + 4: at + fixed]
			if len(raw) < NEST_MAX_TOTAL + 4:
				raise ValueError("Unsupported %s row layout %d" % (table, fixed))
			region = struct.unpack_from("<H", raw, NEST_REGION)[0]
			x, _, z = struct.unpack_from("<fff", raw, NEST_POSITION)
			cap = struct.unpack_from("<i", raw, NEST_MAX_TOTAL)[0]
			nests.setdefault(region, []).append((x, z, cap))
	finally:
		backup.close()
	return nests


# ================
# caps_at
#
# Every positive cap a nest table gives the nest at this row's anchor.
# ================
def caps_at(nests, row):
	x, z = float(row[2]), float(row[4])
	return {cap for nx, nz, cap in nests.get(int(row[1]), []) if abs(nx - x) < ANCHOR_EPSILON and abs(nz - z) < ANCHOR_EPSILON and cap > 0}


# ================
# single_cap
#
# The one positive cap the table gives the nest at this anchor.
# ================
def single_cap(nests, row):
	caps = caps_at(nests, row)
	if len(caps) != 1:
		raise ValueError("No single native cap for %s at %s: %s" % (row[0], row[1:5], sorted(caps)))
	return caps.pop()


# ================
# agreeing_monsters
#
# The codenames whose every live evidence nest has the same cap in this
# table. A monster without a live nest proves nothing and stays out.
# ================
def agreeing_monsters(evidence, nests):
	agree = {}
	for row in evidence:
		cap = int(row[EVIDENCE_CAP])
		if cap > 0:
			name = row[EVIDENCE_CODENAME]
			agree[name] = agree.get(name, True) and caps_at(nests, row) == {cap}
	return {name for name, agrees in agree.items() if agrees}


# ================
# zero_cap_row
#
# The output row of one zeroed nest: its cap and the table it came from.
# ================
def zero_cap_row(row, archive, vsro, agreeing):
	nests, source = (vsro, VSRO_SOURCE) if row[EVIDENCE_CODENAME] in agreeing else (archive, NATIVE_NEST_TABLE)
	return "\t".join(row[0:5] + [str(single_cap(nests, row)), source])


# ================
# file_sha256
# ================
def file_sha256(path):
	with path.open("rb") as source:
		return hashlib.file_digest(source, "sha256").hexdigest()


# ================
# require_vsro_backup
#
# The backup's digest, or a refusal when it is not the pinned VSRO shard.
# ================
def require_vsro_backup(path):
	digest = file_sha256(path)
	if digest != VSRO_SHA256:
		raise ValueError("%s is %s, not the pinned VSRO shard %s" % (path.name, digest, VSRO_SHA256))
	return digest


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("evidence", type=pathlib.Path, help="v1188_population_evidence.tsv")
	parser.add_argument("hives", type=pathlib.Path, help="v1188_hive_caps.tsv")
	parser.add_argument("backup", type=pathlib.Path, help="ISRO-R shard backup")
	parser.add_argument("vsro_backup", type=pathlib.Path, help="second VSRO shard backup, the one that keeps the zeroed nests live")
	parser.add_argument("output", type=pathlib.Path)
	args = parser.parse_args()
	vsro_digest = require_vsro_backup(args.vsro_backup)
	hived = {(r[0], r[1], r[2], r[3], r[4]) for r in evidence_rows(args.hives) if int(r[6]) > 0}
	evidence = list(evidence_rows(args.evidence))
	archive = read_nests(args.backup, NATIVE_NEST_TABLE)
	vsro = read_nests(args.vsro_backup, VSRO_NEST_TABLE)
	agreeing = agreeing_monsters(evidence, vsro)
	lines = []
	for r in evidence:
		if r[EVIDENCE_CAP] != "0" or (r[0], r[1], r[2], r[3], r[4]) in hived:
			continue
		lines.append(zero_cap_row(r, archive, vsro, agreeing))
	header = [
		"# Generated by scripts/build/import_isror_zero_caps.py; DO NOT EDIT.",
		"# ISRO-R backup SHA256: " + file_sha256(args.backup),
		"# VSRO backup SHA256: " + vsro_digest,
		"# codename\tregion\tx\ty\tz\tdwMaxTotalCount\ttable",
	]
	args.output.write_text("\n".join(header + lines) + "\n", encoding="utf-8", newline="\n")
	print(f"Wrote {len(lines)} zero-cap nests with native caps")
