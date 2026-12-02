"""
===========================================================================

import_temple_attendant_evidence.py - the v1.188 Forgotten World attendants

Read-only shard extraction: the 132 non-monster Tab_RefNest rows in worlds
63-84 and the two NPC kinds they name (forgotten-world-attendants.md claim
1). The build consumes this committed normalized evidence; nothing here is
read at run time.

The census joins Tab_RefNest -> Tab_RefHive.GameWorldID -> Tab_RefTactics.
dwObjID -> _RefObjCommon, keeps the codenames that do not start with MOB_,
and refuses any codename other than the two attendants. A shard that grew
a third attendant kind stops the import rather than dropping it.

===========================================================================
"""
import argparse
import hashlib
import json
from pathlib import Path

from build.import_temple_trigger_evidence import FIRST_WORLD, LAST_WORLD, SOURCE_SHA256, read_table, table_columns
from build.loot_sql_pages import Backup

OUTPUT = Path(__file__).resolve().parents[1] / "data/temple-attendant-source.json"

ATTENDANT_KINDS = ("NPC_FWORLD_RECALL_PARTY", "NPC_INS_EXIT_TELEPORT")
EXPECTED_ATTENDANTS = 132


# ================
# attendant_records
#
# The attendant placements per world, from the four joined tables. Every
# non-monster nest in the band must name one of the two attendants; a
# nest whose tactics or object row is missing is refused by id.
# ================
def attendant_records(hives, nests, tactics, common):
	world_of_hive = {int(row["dwHiveID"]): int(row["GameWorldID"]) for row in hives}
	object_of_tactics = {int(row["dwTacticsID"]): int(row["dwObjID"]) for row in tactics}
	codename_of_object = {int(row["ID"]): row["CodeName128"] for row in common}
	worlds = {}
	for nest in nests:
		nest_id = int(nest["dwNestID"])
		hive = int(nest["dwHiveID"])
		if hive not in world_of_hive:
			continue
		world = world_of_hive[hive]
		if not FIRST_WORLD <= world <= LAST_WORLD:
			continue
		if int(nest["dwTacticsID"]) not in object_of_tactics:
			raise ValueError(f"nest {nest_id} names unknown tactics {nest['dwTacticsID']}")
		object_id = object_of_tactics[int(nest["dwTacticsID"])]
		if object_id not in codename_of_object:
			raise ValueError(f"nest {nest_id} names unknown object {object_id}")
		code = codename_of_object[object_id]
		if code.startswith("MOB_"):
			continue
		if code not in ATTENDANT_KINDS:
			raise ValueError(f"nest {nest_id} names unsupported attendant {code}")
		worlds.setdefault(str(world), []).append({
			"nest": nest_id,
			"codeName": code,
			"region": int(nest["nRegionDBID"]) & 0xFFFF,
			"x": float(nest["fLocalPosX"]),
			"y": float(nest["fLocalPosY"]),
			"z": float(nest["fLocalPosZ"]),
			"direction": int(nest["wInitialDir"]),
		})
	for rows in worlds.values():
		rows.sort(key=lambda row: row["nest"])
	return worlds


# ================
# project
# ================
def project(path):
	backup = Backup(path)
	try:
		digest = hashlib.sha256(backup.raw).hexdigest()
		if digest != SOURCE_SHA256:
			raise ValueError("not the finding's v1.188 shard")
		columns = table_columns(backup)
		names = ("Tab_RefNest", "Tab_RefHive", "Tab_RefTactics", "_RefObjCommon")
		tables = {name: read_table(backup, columns, name) for name in names}
		worlds = attendant_records(tables["Tab_RefHive"], tables["Tab_RefNest"],
			tables["Tab_RefTactics"], tables["_RefObjCommon"])
		total = sum(len(rows) for rows in worlds.values())
		if total != EXPECTED_ATTENDANTS:
			raise ValueError(f"the shard places {total} attendants, want {EXPECTED_ATTENDANTS}")
		if sorted(int(world) for world in worlds) != list(range(FIRST_WORLD, LAST_WORLD + 1)):
			raise ValueError("the shard does not place attendants in all 22 Forgotten World worlds")
	finally:
		backup.close()
	return {"format": "opensro-temple-attendant-source-v1", "sourceSHA256": digest, "worlds": worlds}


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
