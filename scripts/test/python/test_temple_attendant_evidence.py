"""
===========================================================================

test_temple_attendant_evidence.py - the attendant projection on a fixture

Synthetic Tab_RefNest rows exercise the census: only the two attendant
codenames in worlds 63-84 are kept, monster nests are skipped, and a
third non-monster kind is refused by name (forgotten-world-attendants.md
claim 1).

===========================================================================
"""
import script_paths  # noqa: F401
import unittest

from build.import_temple_attendant_evidence import ATTENDANT_KINDS, attendant_records


# ================
# attendant_records_fixture
# ================
def records(nests):
	hives = [
		{"dwHiveID": 1, "GameWorldID": 63},
		{"dwHiveID": 2, "GameWorldID": 64},
		{"dwHiveID": 3, "GameWorldID": 99},
	]
	tactics = [
		{"dwTacticsID": 10, "dwObjID": 100},
		{"dwTacticsID": 11, "dwObjID": 200},
		{"dwTacticsID": 12, "dwObjID": 300},
		{"dwTacticsID": 13, "dwObjID": 400},
	]
	common = [
		{"ID": 100, "CodeName128": "NPC_FWORLD_RECALL_PARTY"},
		{"ID": 200, "CodeName128": "NPC_INS_EXIT_TELEPORT"},
		{"ID": 300, "CodeName128": "MOB_GOD_PILLAR_TOGUI_35_50"},
		{"ID": 400, "CodeName128": "NPC_SOMETHING_ELSE"},
	]
	return attendant_records(hives, nests, tactics, common)


# ================
# nest
# ================
def nest(nest_id, hive, tactics, region=32484, x=1.5, y=2.5, z=3.5, direction=7):
	return {"dwNestID": nest_id, "dwHiveID": hive, "dwTacticsID": tactics,
		"nRegionDBID": region, "fLocalPosX": x, "fLocalPosY": y, "fLocalPosZ": z,
		"wInitialDir": direction}


# ================
# AttendantEvidenceTest
# ================
class AttendantEvidenceTest(unittest.TestCase):
	# ================
	# test_only_the_two_kinds_are_kept
	# ================
	def test_only_the_two_kinds_are_kept(self):
		worlds = records([
			nest(5, 1, 10), nest(3, 1, 11), nest(4, 2, 10),
			nest(6, 1, 12), nest(7, 3, 10), nest(9, 2, 11, region=-32750),
		])
		self.assertEqual(sorted(worlds), ["63", "64"])
		self.assertEqual([row["nest"] for row in worlds["63"]], [3, 5])
		self.assertEqual([row["nest"] for row in worlds["64"]], [4, 9])
		self.assertEqual(worlds["64"][1]["region"], 32786)
		self.assertEqual(worlds["63"][1], {"nest": 5, "codeName": "NPC_FWORLD_RECALL_PARTY",
			"region": 32484, "x": 1.5, "y": 2.5, "z": 3.5, "direction": 7})

	# ================
	# test_a_third_attendant_kind_is_refused
	# ================
	def test_a_third_attendant_kind_is_refused(self):
		with self.assertRaisesRegex(ValueError, "unsupported attendant NPC_SOMETHING_ELSE"):
			records([nest(8, 1, 13)])

	# ================
	# test_the_committed_kinds_are_the_two
	# ================
	def test_the_committed_kinds_are_the_two(self):
		self.assertEqual(ATTENDANT_KINDS, ("NPC_FWORLD_RECALL_PARTY", "NPC_INS_EXIT_TELEPORT"))


if __name__ == "__main__":
	unittest.main()
