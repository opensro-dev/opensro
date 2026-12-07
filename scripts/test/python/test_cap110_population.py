"""
===========================================================================

test_cap110_population.py - the cap110 population projection

project_population turns the Eternity export's nests into the server's
population rows: one family's strict window, and the hive columns a
capped or keep-count hive projects onto (#5143). Split from
test_cap110_monsters.py, which keeps reference identity and equipment.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import unittest

from cap110 import cap110_monsters as monsters

# A plain tactics row (id 1), every field the projection reads.
POPULATION_TACTICS = {1: {"dwTacticsID": 1, "dwObjID": 7, "btAIQoS": 0, "nMaxStamina": 0, "btMaxStaminaVariance": 0,
	"nSightRange": 130, "btAggressType": 0, "AggressData": 0, "btChangeTarget": 2, "btHelpRequestTo": 0,
	"btHelpResponseTo": 0, "btBattleStyle": 0, "BattleStyleData": 0, "btDiversionBasis": 0, "btDiversionKeepBasis": 0,
	"btKeepDistance": 0, "KeepDistanceData": 0, "btTraceType": 0, "btTraceBoundary": 0, "TraceData": 0,
	"btHomingType": 0, "HomingData": 0, "btAggressTypeOnHoming": 0, "btFleeType": 0, "dwChampionTacticsID": 0,
	"AdditionOptionFlag": 0, **{f"DiversionBasisData{i}": 0 for i in range(1, 9)},
	**{f"DiversionKeepBasisData{i}": 0 for i in range(1, 9)}}}
# The Eternity export's hives the field family meets (2026-12-02): Tenen's
# 13 nests share a total of 1 (hive 1584), one more Tenen nest keeps 10
# monsters per player (hive 1619), and a plain hive caps nothing.
PLAIN_HIVE, CAPPED_HIVE, DENSITY_HIVE = 1, 1584, 1619
POPULATION_HIVES = {
	PLAIN_HIVE: {"dwOverwriteMaxTotalCount": 0, "btKeepMonsterCountType": 0},
	CAPPED_HIVE: {"dwOverwriteMaxTotalCount": 1, "btKeepMonsterCountType": 0},
	DENSITY_HIVE: {"dwOverwriteMaxTotalCount": 0, "btKeepMonsterCountType": 1, "fMonsterCountPerPC": 10.0,
		"dwSpawnSpeedIncreaseRate": 30, "dwMaxIncreaseRate": 80},
}


# ================
# Cap110PopulationTest
# ================
class Cap110PopulationTest(unittest.TestCase):

	# ================
	# test_qinshi_strict_projection_skips_other_families_but_refuses_its_own
	# ================
	def test_qinshi_strict_projection_skips_other_families_but_refuses_its_own(self):
		def spawn(nest, code):
			return {"nest_id": nest, "codename": code, "game_world_id": 1, "service": 1, "region_id_unsigned": 32772,
				"tactics_id": 1, "hive_id": 1, "x": 1.0, "y": 0.0, "z": 2.0, "radius": 400, "generate_radius": 300,
				"max_total_count": 4, "delay_min": 6, "delay_max": 8, "respawn": 1, "direction_unsigned": 0,
				"champion_percent": 0, "nest_flag": 0, "hive_flag": 0, "spawn_type": 0}
		spawns = [spawn(1, "MOB_SD_FIELD"), spawn(2, "MOB_TQ_SOLDIER")]
		codes = monsters.family_codes(spawns, monsters.QINSHI_FAMILY)
		self.assertEqual(codes, {"MOB_TQ_SOLDIER"})
		rows = monsters.project_population(spawns, {"MOB_TQ_SOLDIER": 1}, POPULATION_TACTICS, POPULATION_HIVES,
			monsters.QINSHI_FAMILY["Worlds"], strict=True, codes=codes)
		self.assertEqual([(r["NestID"], r["WorldID"]) for r in rows["Rows"]], [(2, 1)])
		with self.assertRaisesRegex(ValueError, "MOB_TQ_SOLDIER"):
			monsters.project_population(spawns, {}, POPULATION_TACTICS, POPULATION_HIVES,
				monsters.QINSHI_FAMILY["Worlds"], strict=True, codes=codes)

	# ================
	# test_capped_and_density_hives_project_onto_one_hive_key
	#
	# The Eternity export puts field nests under hives the projection used
	# to refuse ("field hive requires shared-cap projection: MOB_SD_TENEN",
	# 2026-12-02). Each member now carries its hive's key and cap, and a
	# keep-count hive its density policy; a plain hive's nest carries none.
	# ================
	def test_capped_and_density_hives_project_onto_one_hive_key(self):
		def spawn(nest, hive):
			return {"nest_id": nest, "codename": "MOB_SD_TENEN", "game_world_id": monsters.FIELD_WORLD, "service": 1,
				"region_id_unsigned": 100, "tactics_id": 1, "hive_id": hive, "x": 1.0, "y": 0.0, "z": 2.0, "radius": 400,
				"generate_radius": 300, "max_total_count": 1, "delay_min": 6, "delay_max": 8, "respawn": 1,
				"direction_unsigned": 0, "champion_percent": 0, "nest_flag": 0, "hive_flag": 0, "spawn_type": 0}
		spawns = [spawn(4, DENSITY_HIVE), spawn(2, CAPPED_HIVE), spawn(1, CAPPED_HIVE), spawn(3, PLAIN_HIVE)]
		rows = monsters.project_population(spawns, {"MOB_SD_TENEN": 1}, POPULATION_TACTICS, POPULATION_HIVES)["Rows"]
		hive_columns = [(r["NestID"], r.get("HiveKey"), r.get("HiveMaxCount"), r.get("HiveDensity")) for r in rows]
		self.assertEqual(hive_columns, [
			(1, "cap110-hive:1584", 1, None),
			(2, "cap110-hive:1584", 1, None),
			(3, None, None, None),
			(4, "cap110-hive:1619", 0, {"Kind": 1, "MonstersPerPC": 10.0, "Step": 30, "Maximum": 80}),
		])

	# ================
	# test_a_keep_kind_without_a_server_policy_refuses_by_name
	# ================
	def test_a_keep_kind_without_a_server_policy_refuses_by_name(self):
		hive = {"dwOverwriteMaxTotalCount": 0, "btKeepMonsterCountType": 2}
		with self.assertRaisesRegex(ValueError, "keeps count kind 2.*MOB_SD_TENEN"):
			monsters.hive_fields(9, hive, "MOB_SD_TENEN")


if __name__ == "__main__":
	unittest.main()
