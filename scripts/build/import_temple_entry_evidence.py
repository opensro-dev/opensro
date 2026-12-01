"""
===========================================================================

import_temple_entry_evidence.py - the v1.188 entry chain's bounded projection

Read-only shard extraction: seven pillar tactics and the 22 ENVY_DROP/Hole
pairs (forgotten-world-entry-v1188.md claims 2.1 and 3). No nests or triggers
are imported. The build consumes this committed normalized evidence.

===========================================================================
"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

from import_roc_quest_nests import read_tactics
from loot_sql_pages import Backup, variable_fields

OUTPUT = Path(__file__).resolve().parents[1] / "data/temple-entry-source.json"
SOURCE_SHA256 = "b4d85a043ebce36c8704768dce0dfa63ff9418c8489241d8441b7902e28fa37a"
# Claim 3: this retail backup differs from the older loot snapshot source.
# Its _RefObjCommon Service is INT32; ID is at +8, not the old source's +4.
OBJECT_ID_OFFSET = 8
FW_BANDS = (("TOGUI", "35_50", 2), ("TOGUI", "51_60", 2), ("TOGUI", "61_70", 2),
	("FLAME", "71_80", 4), ("FLAME", "81_90", 4), ("WRECK", "91_100", 4), ("WRECK", "100_110", 4))
FW_DROP_PAIRS = frozenset(("MOB_GOD_PILLAR_ENVY_DROP_" + band,
	f"ITEM_ETC_TELEPORT_HOLE_{family}_{band}_LEVEL_{grade}")
	for family, band, grades in FW_BANDS for grade in range(1, grades + 1))
FW_INSERT_ARTEFACT = bytes.fromhex(
	"000000000000c90700000000e0c900000000000000000000000000000000"
	"ffff00000000602100000000000000000000ffff00000000")


# ================
# forgotten_world_drop
# ================
def forgotten_world_drop(monster, item):
	return (monster, item) in FW_DROP_PAIRS


# ================
# read_hole_drops
#
# Only the 22 known source/item pairs are admitted. Amounts are tries,
# not guaranteed units: claim 3's native 0..1 remains raw.
# ================
def read_hole_drops(backup):
	names = {}
	wanted = {code for pair in FW_DROP_PAIRS for code in pair}
	for _, at, page in backup.named_rows("_RefObjCommon"):
		fields = variable_fields(page, at)
		code = fields[0].decode("ascii", "replace") if fields else ""
		if code in wanted:
			names[struct.unpack_from("<I", page, at + OBJECT_ID_OFFSET)[0]] = code
	fixed = []
	for _, at, page in backup.named_rows("_RefMonster_AssignedItemDrop"):
		monster_id, item_id = struct.unpack_from("<II", page, at + 4)
		monster, item = names.get(monster_id), names.get(item_id)
		if not forgotten_world_drop(monster, item):
			continue
		fields = variable_fields(page, at)
		rent = fields[0].decode("ascii") if fields else "xxx"
		modifiers = bytes(page[at + 20:at + 74])
		if (any(modifiers) and modifiers != FW_INSERT_ARTEFACT) or rent not in ("", "xxx") or page[at + 12] != 0:
			raise ValueError("unsupported Hole drop modifiers: " + item)
		fixed.append({"monster": monster, "item": item, "plus": page[at + 13],
			"min": page[at + 14], "max": page[at + 15],
			"probability": struct.unpack_from("<f", page, at + 16)[0]})
	if len(fixed) != len(FW_DROP_PAIRS) or {(r["monster"], r["item"]) for r in fixed} != FW_DROP_PAIRS:
		raise ValueError("missing or duplicate Hole drops")
	return fixed



# ================
# project
# ================
def project(path):
	backup = Backup(path)
	try:
		digest = hashlib.sha256(backup.raw).hexdigest()
		if digest != SOURCE_SHA256:
			raise ValueError("not the finding's v1.188 shard")
		fixed = read_hole_drops(backup)
		objects = {}
		for _, at, page in backup.named_rows("_RefObjCommon"):
			fields = variable_fields(page, at)
			code = fields[0].decode("ascii", "replace") if fields else ""
			if code in {f"MOB_GOD_PILLAR_{family}_{band}" for family, band, _ in FW_BANDS}:
				objects[struct.unpack_from("<I", page, at + OBJECT_ID_OFFSET)[0]] = code
		rows = read_tactics(backup, objects)
		tactics = {objects[row["ObjectID"]]: row for row in rows.values()}
		if len(tactics) != len(FW_BANDS):
			raise ValueError("missing pillar tactics")
		digest = hashlib.sha256(backup.raw).hexdigest()
	finally:
		backup.close()
	return {"sourceSHA256": digest, "fixed": fixed, "tactics": tactics}


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("backup", type=Path)
	args = parser.parse_args()
	OUTPUT.write_text(json.dumps(project(args.backup), indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
	main()
