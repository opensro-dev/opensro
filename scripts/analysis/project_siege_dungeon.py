"""
===========================================================================

project_siege_dungeon.py - the Cave of Discipline's nests, from v1.188

Port-only, not native to v1.150. Writes the population file the server
embeds for the cave (apps/server/internal/game/world/monster/data/
siege_dungeon_population.json): every monster nest the v1.188 shard
places in world 61 (INS_SIEGE_DUNGEON), with its hive's cap and its
tactics row, in the Version-2 schema the optional populations share
(monster/cap110.go).

The input is a folder of tab-separated table dumps of that shard:
Tab_RefHive, Tab_RefNest, Tab_RefTactics and _RefObjCommon. It is the
maintainers' evidence and never part of a build. The one nest that is
not a monster, the exit NPC, is left out: the server stands it itself
(simulation/siege_dungeon_exit.go). The generals are written under the
codenames the build stages them by (siege_dungeon_kinds_import.py).

===========================================================================
"""
import argparse
import csv
import json
from pathlib import Path

WORLD = 61
REGION = 32785
MONSTER_PREFIX = "MOB_"
# The later game's name for the cave's generals, and the cave's own.
SOURCE_GENERAL_PREFIX = "MOB_FW_"
GENERAL_PREFIX = "MOB_SIEGE_DUNGEON_"
POPULATION_VERSION = 2
DIVERSION_SLOTS = 8
UINT16 = 0x10000
CSV_FIELD_LIMIT = 10 ** 8

# The controls each tactics column fills (monster.TacticsControls).
CONTROL_COLUMNS = {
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


# ================
# table
#
# One dumped table as dictionaries by column name.
# ================
def table(folder, name):
	with open(folder / f"{name}.tsv", encoding="utf-8", errors="replace", newline="") as handle:
		return list(csv.DictReader(handle, delimiter="\t", quoting=csv.QUOTE_NONE))


# ================
# controls
# ================
def controls(row):
	result = {name: int(row[column]) for name, column in CONTROL_COLUMNS.items()}
	for name in ("Diversion", "DiversionKeep"):
		result[f"{name}BasisData"] = [int(row[f"{name}BasisData{i + 1}"]) for i in range(DIVERSION_SLOTS)]
	return result


# ================
# project
#
# The cave's nests in nest order. A nest outside the cave's region, or a
# hive that paces itself by player count, is a shape this file does not
# carry and refuses.
# ================
def project(folder):
	hives = {row["dwHiveID"]: row for row in table(folder, "Tab_RefHive") if int(row["GameWorldID"]) == WORLD}
	tactics = {row["dwTacticsID"]: row for row in table(folder, "Tab_RefTactics")}
	codes = {row["ID"]: row["CodeName128"] for row in table(folder, "_RefObjCommon")}
	rows = []
	for nest in table(folder, "Tab_RefNest"):
		hive = hives.get(nest["dwHiveID"])
		if hive is None:
			continue
		policy = tactics[nest["dwTacticsID"]]
		code = codes[policy["dwObjID"]]
		if not code.startswith(MONSTER_PREFIX):
			continue
		if int(nest["nRegionDBID"]) % UINT16 != REGION or int(hive["btKeepMonsterCountType"]) or int(nest["btFlag"]):
			raise ValueError(f"nest {nest['dwNestID']} has a shape the cave does not use")
		rows.append(nest_row(nest, hive, code.replace(SOURCE_GENERAL_PREFIX, GENERAL_PREFIX), policy, tactics))
	return {"Version": POPULATION_VERSION, "Rows": sorted(rows, key=lambda row: row["NestID"])}


# ================
# nest_row
# ================
def nest_row(nest, hive, code, policy, tactics):
	row = {
		"Codename": code, "NestID": int(nest["dwNestID"]), "WorldID": WORLD, "RegionID": REGION,
		"X": float(nest["fLocalPosX"]), "Y": float(nest["fLocalPosY"]), "Z": float(nest["fLocalPosZ"]),
		"Radius": int(nest["nRadius"]), "GenerateRadius": int(nest["nGenerateRadius"]),
		"MaxCount": int(nest["dwMaxTotalCount"]),
		"RespawnDelayMinSec": int(nest["dwDelayTimeMin"]), "RespawnDelayMaxSec": int(nest["dwDelayTimeMax"]),
		"Respawn": nest["btRespawn"] == "1", "InitialDir": int(nest["wInitialDir"]), "SpawnType": int(nest["btType"]),
		"ChampionGenPercentage": int(nest["nChampionGenPercentage"]), "Controls": controls(policy),
	}
	champion = policy["dwChampionTacticsID"]
	if int(champion):
		row["Champion"] = controls(tactics[champion])
	cap = int(hive["dwOverwriteMaxTotalCount"])
	if cap:
		row["HiveKey"], row["HiveMaxCount"] = f"siege-dungeon-{nest['dwHiveID']}", cap
	return row


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("tables", type=Path, help="folder of the v1.188 shard's table dumps")
	parser.add_argument("output", type=Path)
	args = parser.parse_args()
	csv.field_size_limit(CSV_FIELD_LIMIT)
	population = project(args.tables)
	rows = ",\n".join(json.dumps(row, separators=(",", ":")) for row in population["Rows"])
	text = f'{{"Version":{population["Version"]},"Rows":[\n{rows}\n]}}\n'
	args.output.write_text(text, encoding="utf-8", newline="\n")
	print(f"{len(population['Rows'])} nests")


if __name__ == "__main__":
	main()
