"""
===========================================================================

test_cap110_skills.py - the optional skill tier without licensed data

Synthetic 118-column skill rows exercise codename identity, the mastery gate,
the group bijection and fresh-group allocation, chain-next and prerequisite
remapping, native preservation and refusal of an unresolved reference.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import sys
import unittest
from pathlib import Path

from cap110 import cap110_skills as skills

WIDTH = 118


# ================
# make_skill
# ================
def make_skill(id_="1", code="SKILL_CH_SWORD_A_01", group="500", level="1", chain_next="0",
		mastery="257", mastery_level="90", prereq=(0, 0, 0), sp="100", race="0", service="1"):
	row = ["0"] * WIDTH
	row[0] = service
	row[1], row[2], row[3] = id_, group, code
	row[7], row[9] = level, chain_next
	row[34], row[36] = mastery, mastery_level
	row[40], row[41], row[42] = (str(value) for value in prereq)
	row[46], row[47] = sp, race
	return row


# ================
# SkillMergeTests
# ================
class SkillMergeTests(unittest.TestCase):
	# ================
	# test_only_new_ranks_above_the_cap_are_added
	# ================
	def test_only_new_ranks_above_the_cap_are_added(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="91"),
			make_skill(id_="30", code="SKILL_CH_SWORD_A_03", group="600", level="3", mastery_level="88"),
			make_skill(id_="40", code="SKILL_EVENT_X_01", group="600", mastery_level="99"),
			make_skill(id_="50", code="SKILL_CH_SWORD_A_04", group="600", level="4", mastery_level="91", service="0"),
		]
		added, report = skills.merge_skills(native, later)
		self.assertEqual(report["added"], 1)
		self.assertEqual(report["preservedNativeRows"], 1)
		self.assertEqual(added[0][skills.CODENAME], "SKILL_CH_SWORD_A_02")

	# ================
	# test_a_lower_max_level_stops_the_import_at_it
	#
	# At cap 100 a mastery 101-110 rank could never be learned; it stays out.
	# ================
	def test_a_lower_max_level_stops_the_import_at_it(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="100"),
			make_skill(id_="30", code="SKILL_CH_SWORD_A_03", group="600", level="3", mastery_level="101"),
		]
		added, _report = skills.merge_skills(native, later, mastery_cap=100)
		self.assertEqual([row[skills.CODENAME] for row in added], ["SKILL_CH_SWORD_A_02"])
		added, _report = skills.merge_skills(native, later)
		self.assertEqual([row[skills.CODENAME] for row in added], ["SKILL_CH_SWORD_A_02", "SKILL_CH_SWORD_A_03"])

	# ================
	# test_mapped_group_is_reused_from_native
	# ================
	def test_mapped_group_is_reused_from_native(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="91"),
		]
		added, report = skills.merge_skills(native, later)
		self.assertEqual(added[0][skills.GROUP], "500")
		self.assertEqual(report["groupsMappedToNative"], 1)
		self.assertEqual(report["newGroupIds"], {})

	# ================
	# test_new_group_avoids_a_native_group_collision
	# ================
	def test_new_group_avoids_a_native_group_collision(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_BOW_AREA_D_01", group="500", mastery_level="91"),
		]
		added, report = skills.merge_skills(native, later)
		self.assertEqual(added[0][skills.GROUP], "601")
		self.assertEqual(report["newGroupIds"], {"500": 601})

	# ================
	# test_chain_next_is_remapped_within_the_import
	# ================
	def test_chain_next_is_remapped_within_the_import(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="30", code="SKILL_CH_SWORD_CHAIN_X_1", group="700", chain_next="31", mastery_level="95"),
			make_skill(id_="31", code="SKILL_CH_SWORD_CHAIN_X_1S", group="700", mastery_level="95"),
		]
		added, report = skills.merge_skills(native, later)
		by_code = {row[skills.CODENAME]: row for row in added}
		self.assertEqual(by_code["SKILL_CH_SWORD_CHAIN_X_1"][skills.CHAIN_NEXT],
			by_code["SKILL_CH_SWORD_CHAIN_X_1S"][skills.IDENTITY])
		self.assertEqual(report["learnableRanks"], 1)
		self.assertEqual(report["chainSubRanks"], 1)

	# ================
	# test_chain_next_to_a_native_rank_uses_the_native_id
	# ================
	def test_chain_next_to_a_native_rank_uses_the_native_id(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="30", code="SKILL_CH_SWORD_A_02", group="600", level="2", chain_next="11", mastery_level="91"),
		]
		added, _report = skills.merge_skills(native, later)
		self.assertEqual(added[0][skills.CHAIN_NEXT], "10")

	# ================
	# test_revival_buff_follows_the_published_skill_identity
	# ================
	def test_revival_buff_follows_the_published_skill_identity(self):
		native = [make_skill(id_="11832", code="TSKILL_EU_AXE_1073")]
		parent = make_skill(id_="11830", code="SKILL_EU_CLERIC_REBIRTHA_SPECIAL_B_02", mastery_level="100")
		buff = make_skill(id_="11832", code="SKILL_EU_CLERIC_REBIRTHA_SPECIAL_B_BUFF_02", mastery_level="100", sp="0")
		parent[69:72] = ["1919776116", "11832", "1751474540"]
		added, _ = skills.merge_skills(native, [parent, buff])
		self.assertEqual(added[0][70], added[1][skills.IDENTITY])
		self.assertEqual(parent[70], "11832")
		self.assertEqual(added[0][71], "1751474540")
		with self.assertRaisesRegex(ValueError, "revival"):
			skills.merge_skills(native, [parent])

	# ================
	# test_capture_uses_the_essence_from_the_matching_native_rank
	# ================
	def test_capture_uses_the_essence_from_the_matching_native_rank(self):
		base = make_skill(id_="8002", code="SKILL_EU_ROG_TRANSFORMA_MASK_B_03")
		base[69:72] = ["1835229552", "90", "10364"]
		shared = base.copy()
		shared[skills.IDENTITY], shared[skills.CAPTURE_ITEM] = "9447", "10371"
		new = make_skill(id_="9448", code="SKILL_EU_ROG_TRANSFORMA_MASK_B_04", mastery_level="100")
		new[69:72] = ["1835229552", "100", "10371"]
		added, _ = skills.merge_skills([base], [shared, new])
		self.assertEqual(added[0][69:72], ["1835229552", "100", "10364"])
		self.assertEqual(new[skills.CAPTURE_ITEM], "10371")
		with self.assertRaisesRegex(ValueError, "unresolved capture item"):
			skills.merge_skills([base], [new])
		other = base.copy()
		other[skills.CODENAME], other[skills.CAPTURE_ITEM] = "SKILL_EU_ROG_TRANSFORMA_MASK_B_02", "1"
		conflict = shared.copy()
		conflict[skills.CODENAME] = other[skills.CODENAME]
		with self.assertRaisesRegex(ValueError, "ambiguous capture item"):
			skills.capture_items({r[skills.CODENAME]: r for r in [base, other]}, [shared, conflict])

	# ================
	# test_prerequisite_groups_are_remapped
	# ================
	def test_prerequisite_groups_are_remapped(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="91", prereq=(600, 0, 0)),
		]
		added, _report = skills.merge_skills(native, later)
		self.assertEqual(added[0][skills.PREREQ_IDS[0]], "500")
		self.assertEqual(added[0][skills.PREREQ_IDS[1]], "0")

	# ================
	# test_published_ids_stay_stable_with_a_marker
	# ================
	def test_published_ids_stay_stable_with_a_marker(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="91"),
		]
		added, _report = skills.merge_skills(
			native, later, previous_ids={"SKILL_CH_SWORD_A_02": {"source": 20, "target": 900}})
		self.assertEqual(added[0][skills.IDENTITY], "900")

	# ================
	# test_a_remembered_id_another_shard_holds_moves
	#
	# rel-758af8655: the tier numbered over the pet skills it never read.
	# An id the tree's other shards hold is never taken, a remembered one
	# moves, and a released one still refuses.
	# ================
	def test_a_remembered_id_another_shard_holds_moves(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="20", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="91"),
		]
		remembered = {"SKILL_CH_SWORD_A_02": {"source": 20, "target": 900}}
		added, _report = skills.merge_skills(native, later, {900}, previous_ids=remembered)
		self.assertEqual(added[0][skills.IDENTITY], "901")
		fresh, _report = skills.merge_skills(native, later, {21, 22})
		self.assertEqual(fresh[0][skills.IDENTITY], "23")
		with self.assertRaises(ValueError):
			skills.merge_skills(native, later, {900}, previous_ids=remembered, pinned={"SKILL_CH_SWORD_A_02": 900})

	# ================
	# test_unresolved_references_are_refused
	# ================
	def test_unresolved_references_are_refused(self):
		native = [make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90")]
		unresolved_chain = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="30", code="SKILL_CH_SWORD_A_02", group="600", level="2", chain_next="999", mastery_level="91"),
		]
		with self.assertRaises(ValueError):
			skills.merge_skills(native, unresolved_chain)
		unresolved_prereq = unresolved_chain[:1] + [
			make_skill(id_="30", code="SKILL_CH_SWORD_A_02", group="600", level="2", mastery_level="91", prereq=(777, 0, 0)),
		]
		with self.assertRaises(ValueError):
			skills.merge_skills(native, unresolved_prereq)

	# ================
	# test_ambiguous_group_map_is_refused
	# ================
	def test_ambiguous_group_map_is_refused(self):
		native = [
			make_skill(id_="10", code="SKILL_CH_SWORD_A_01", group="500", mastery_level="90"),
			make_skill(id_="12", code="SKILL_CH_BOW_A_01", group="501", mastery_level="90"),
		]
		later = [
			make_skill(id_="11", code="SKILL_CH_SWORD_A_01", group="600", mastery_level="90"),
			make_skill(id_="13", code="SKILL_CH_BOW_A_01", group="600", mastery_level="90"),
		]
		with self.assertRaises(ValueError):
			skills.merge_skills(native, later)

	# ================
	# test_zero_sp_helper_is_published_unlearnable
	#
	# The later tier carries a Cleric resurrection buff helper at SP
	# cost 0: an execution helper the resurrection cast applies, never
	# a rank a player learns. The zero cost is the author's off-board
	# mark and this import keeps it - the server refuses to teach a
	# zero-SP row - so the helper is published with its cost untouched
	# rather than given an invented one that would put it on the board.
	# ================
	def test_zero_sp_helper_is_published_unlearnable(self):
		native = [make_skill(id_="10", code="SKILL_EU_CLERIC_REBIRTHA_A_01", group="790", mastery="518", mastery_level="90")]
		later = [
			make_skill(id_="11", code="SKILL_EU_CLERIC_REBIRTHA_A_01", group="791", mastery="518", mastery_level="90"),
			make_skill(id_="20", code="SKILL_EU_CLERIC_REBIRTHA_A_02", group="791", level="2", mastery="518", mastery_level="95", sp="120"),
			make_skill(id_="30", code="SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_BUFF_01", group="791", mastery="518", mastery_level="95", sp="0"),
		]
		added, report = skills.merge_skills(native, later)
		by_code = {row[skills.CODENAME]: row for row in added}
		self.assertEqual(report["added"], 2)
		self.assertEqual(by_code["SKILL_EU_CLERIC_REBIRTHA_SPECIAL_A_BUFF_01"][skills.SP], "0")
		self.assertEqual(by_code["SKILL_EU_CLERIC_REBIRTHA_A_02"][skills.SP], "120")

	# ================
	# test_row_width_and_identity_are_validated
	# ================
	def test_row_width_and_identity_are_validated(self):
		with self.assertRaises(ValueError):
			skills.index_skills([["1", "1", "1", "SKILL_CH_SWORD_A_01"]])
		duplicate = [make_skill(id_="10"), make_skill(id_="11", code="SKILL_CH_SWORD_A_01")]
		with self.assertRaises(ValueError):
			skills.index_skills(duplicate)


if __name__ == "__main__":
	unittest.main()
