"""
===========================================================================

test_forgotten_world_quests.py - the Forgotten World quests' evidence and specs

The importer keeps a chunk's calls in bytecode order with plain arguments
and refuses a dossier that is not the pinned Quest.sct's census. The
compiler projects each mission shape the 98 chunks use (kill, gather,
delivery, dialog, parallel kills) the way the server's bindings store it,
audits the talisman quests and anything it does not model, holds back a
quest whose prerequisite is pending, and the committed catalog is what the
committed snapshot compiles to.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import json
import unittest
from unittest import mock

from build import generate_forgotten_world_quests as compiler
from build import import_forgotten_world_quest_evidence as importer

QUEST = compiler.QUEST
NO_REWARD = {"gold": 0, "exp": 100, "skillExp": 50, "skillPoints": 0, "ap": 0, "hwan": 0, "inventorySlots": 0,
	"selectionCount": 0, "checkCountry": False, "items": []}
# The committed catalog (generate_forgotten_world_quests.py on the
# committed snapshot): all 94 quests besides the talisman four project,
# 15 of them (the RS quests) paying skill points directly.
PROJECTED, PENDING, SKILL_POINT_QUESTS = 94, 4, 15


# ================
# chunk
#
# One quest's calls: start condition, NPC, settings, menu, then the
# missions given.
# ================
def chunk(code, missions, start="NPC_START", end="NPC_END", extra=(), daily=False):
	menu = ["BASIC_MENUSTRING_GREETING", "SN_NPC_QS", "BASIC_MENUSTRING_REQUEST_ACCEPT_QUEST", f"SN_TALK_{code}_01",
		"BASIC_MENUSTRING_AT_ACCEPT", f"SN_TALK_{code}_02", "BASIC_MENUSTRING_AT_DENY", f"SN_TALK_{code}_03",
		"BASIC_MENUSTRING_NOT_ACHIEVED", f"SN_TALK_{code}_04"]
	if daily:
		menu += ["BASIC_MENUSTRING_COUNT_LIMIT", f"SN_TALK_{code}_08"]
	calls = [["LuaGetQuestID", code], ["LuaSetStartCodition", 2, "QSC_QUEST", "QSC_LEVEL", 90, 71],
		["LuaSetStartMethod", 1, 1, start], ["LuaInsertMissionOrCompleteNpc", end], ["LuaSetAchievementLimit", 1],
		["LuaSetDivideType", 5], ["LuaSetMissionDataSize", QUEST, len(missions)]]
	if daily:
		calls.append(["LuaSetRealTime"])
	calls += list(missions) + list(extra)
	calls.append(["InsertQuestMenuStringList", start, len(menu) // 2] + menu)
	calls.append(["InsertQuestMenuStringList", end, 2, "BASIC_MENUSTRING_GREETING", "SN_NPC_QS",
		"BASIC_MENUSTRING_ACHIEVED", f"SN_TALK_{code}_05"])
	calls.append(["LuaSetMissionCompleteNum", 0])
	return calls


def kill(slot, monsters, count, tail=(0, 1)):
	return ["LuaSetMissionData_EX", QUEST, slot, compiler.TYPE_KILL, f"SN_CON_{slot}", len(monsters)] + list(monsters) + [
		0, count] + list(tail)


def gather(npc, item, count, pairs):
	flat = [value for pair in pairs for value in pair]
	return ["LuaSetCollectionItemMissionData", QUEST, 0, compiler.TYPE_GATHER, "SN_CON_G", len(pairs), npc, 1, count, item] + flat


# ================
# ProjectionTest
# ================
class ProjectionTest(unittest.TestCase):
	# ================
	# project
	# ================
	def project(self, code, missions, **chunk_args):
		return compiler.project(code, chunk(code, missions, **chunk_args), NO_REWARD)

	# ================
	# test_a_kill_quest_carries_its_count_level_npcs_and_menu
	# ================
	def test_a_kill_quest_carries_its_count_level_npcs_and_menu(self):
		spec = self.project("QNO_FW_T_1", [kill(0, ["MOB_A", "MOB_B"], 120)])
		self.assertEqual((spec["Objective"], spec["KillMonsterCodenames"], spec["KillCount"]),
			(compiler.OBJECTIVE_KILL, ["MOB_A", "MOB_B"], 120))
		self.assertEqual((spec["MinLevel"], spec["MaxCompletions"], spec["DivideType"]), (71, 1, 5))
		self.assertEqual((spec["StartNpcCodename"], spec["EndNpcCodename"]), ("NPC_START", "NPC_END"))
		self.assertEqual(spec["OfferPromptSymbol"], "SN_TALK_QNO_FW_T_1_01")
		self.assertEqual(spec["CompletePromptSymbol"], "SN_TALK_QNO_FW_T_1_05")
		self.assertEqual((spec["RewardExp"], spec["RewardSkillExp"]), (100, 50))
		self.assertNotIn("ContentsSymbol", spec)

	# ================
	# test_a_gather_quest_drops_its_item_at_the_scripts_percent
	# ================
	def test_a_gather_quest_drops_its_item_at_the_scripts_percent(self):
		spec = self.project("QNO_FW_T_2", [gather("NPC_END", "ITEM_Q", 20, [("MOB_A", 5), ("MOB_B", 5)])])
		self.assertEqual((spec["Objective"], spec["CollectItemCodename"], spec["CollectCount"]),
			(compiler.OBJECTIVE_COLLECT, "ITEM_Q", 20))
		self.assertEqual(spec["MonsterDrop"], {"MonsterCodenames": ["MOB_A", "MOB_B"], "ChancePercent": 5.0})
		varied = self.project("QNO_FW_T_3", [gather("NPC_END", "ITEM_Q", 2, [("MOB_A", 5), ("MOB_B", 20)])])
		self.assertEqual(varied["MonsterDrop"]["SpeciesChancePercent"], [5.0, 20.0])

	# ================
	# test_a_delivery_hands_over_at_the_end_npc_with_its_line
	# ================
	def test_a_delivery_hands_over_at_the_end_npc_with_its_line(self):
		deliver = ["LuaSetDeliverMissionData", QUEST, 0, compiler.TYPE_DELIVER, "SN_CON_D", "NPC_END", 1, 1, "ITEM_P", 1,
			"SN_TALK_D_06"]
		spec = self.project("QNO_FW_T_4", [deliver])
		self.assertEqual(spec["Objective"], compiler.OBJECTIVE_DELIVERY)
		self.assertEqual(spec["DeliveryItems"], [{"ItemCodename": "ITEM_P", "Count": 1}])
		self.assertEqual(spec["CompletePromptSymbol"], "SN_TALK_D_06")

	# ================
	# test_a_dialog_is_a_talk_at_the_end_npc
	# ================
	def test_a_dialog_is_a_talk_at_the_end_npc(self):
		dialog = ["LuaSetDialLogMissionData", QUEST, 0, compiler.TYPE_DIALOG, "SN_CON_T", 1, "SN_TALK_T_05"]
		spec = self.project("QNO_FW_T_5", [dialog])
		self.assertEqual((spec["Objective"], spec["CompletePromptSymbol"]), (compiler.OBJECTIVE_TALK, "SN_TALK_T_05"))

	# ================
	# test_a_mission_naming_another_line_says_so
	# ================
	def test_a_mission_naming_another_line_says_so(self):
		own, other = kill(0, ["MOB_A"], 8), kill(0, ["MOB_A"], 8)
		own[4], other[4] = "SN_CON_QNO_FW_T_7_1", "SN_CON_QNO_FW_T_8_1"
		self.assertNotIn("MissionSymbol", self.project("QNO_FW_T_7", [own]))
		self.assertEqual(self.project("QNO_FW_T_7", [other])["MissionSymbol"], "SN_CON_QNO_FW_T_8_1")

	# ================
	# test_two_kills_are_parallel_missions
	# ================
	def test_two_kills_are_parallel_missions(self):
		spec = self.project("QNO_FW_T_6", [kill(0, ["MOB_A"], 8), kill(1, ["MOB_B"], 1)])
		self.assertEqual(spec["Objective"], compiler.OBJECTIVE_PARALLEL)
		self.assertEqual([(m["ContentsSymbol"], m["KillCount"]) for m in spec["Objectives"]], [("SN_CON_0", 8), ("SN_CON_1", 1)])

	# ================
	# test_a_real_time_quest_is_a_daily_with_its_limit_line
	# ================
	def test_a_real_time_quest_is_a_daily_with_its_limit_line(self):
		spec = self.project("QNO_FW_T_8", [kill(0, ["MOB_A"], 3)], daily=True)
		self.assertEqual(spec["DailyReset"], True)
		self.assertEqual(spec["CountLimitSymbol"], "SN_TALK_QNO_FW_T_8_08")
		plain = self.project("QNO_FW_T_9", [kill(0, ["MOB_A"], 3)])
		self.assertNotIn("DailyReset", plain)
		self.assertNotIn("CountLimitSymbol", plain)

	# ================
	# test_a_dependency_becomes_a_required_quest
	# ================
	def test_a_dependency_becomes_a_required_quest(self):
		spec = self.project("QNO_FW_T_7", [kill(0, ["MOB_A"], 1)], extra=[["LuaInsertDependancyQuests", 1, "QNO_FW_T_1"]])
		self.assertEqual(spec["RequiredQuests"], ["QNO_FW_T_1"])

	# ================
	# test_shapes_the_projection_does_not_carry_refuse
	# ================
	def test_shapes_the_projection_does_not_carry_refuse(self):
		cases = {
			"kill mission shape": [kill(0, ["MOB_A"], 10, tail=(1, 1))],
			"gather mission at NPC_OTHER": [gather("NPC_OTHER", "ITEM_Q", 1, [("MOB_A", 5)])],
			"talisman mission": [["LuaSetTalismanMissionData", QUEST, 0, "MISSION_TYPE_TALISMANCOLLECTION", "SN_CON", "NPC_END",
				"THEME", 1]],
		}
		for reason, missions in cases.items():
			with self.subTest(reason), self.assertRaisesRegex(compiler.Unsupported, reason):
				self.project("QNO_FW_T_8", missions)
		with self.assertRaisesRegex(compiler.Unsupported, "call LuaSomethingNew"):
			self.project("QNO_FW_T_9", [kill(0, ["MOB_A"], 1)], extra=[["LuaSomethingNew", 1]])
		# A direct skill-point payment projects as its own spec scalar;
		# ability points still refuse (no spec carrier).
		skill_points = dict(NO_REWARD, skillPoints=100)
		spec = compiler.project("QNO_FW_T_10", chunk("QNO_FW_T_10", [kill(0, ["MOB_A"], 1)]), skill_points)
		self.assertEqual(spec["RewardSkillPoints"], 100)
		with self.assertRaisesRegex(compiler.Unsupported, "reward ap"):
			compiler.project("QNO_FW_T_11", chunk("QNO_FW_T_11", [kill(0, ["MOB_A"], 1)]), dict(NO_REWARD, ap=1))

	# ================
	# test_a_quest_after_a_pending_one_waits
	# ================
	def test_a_quest_after_a_pending_one_waits(self):
		snapshot = {"format": compiler.FORMAT, "quests": {
			"QNO_FW_A": {"calls": chunk("QNO_FW_A", [kill(0, ["MOB_A"], 1)], extra=[["LuaNotModelled"]]), "reward": NO_REWARD},
			"QNO_FW_B": {"calls": chunk("QNO_FW_B", [kill(0, ["MOB_A"], 1)], extra=[["LuaInsertDependancyQuests", 1,
				"QNO_FW_A"]]), "reward": NO_REWARD},
			"QNO_FW_C": {"calls": chunk("QNO_FW_C", [kill(0, ["MOB_A"], 1)]), "reward": NO_REWARD},
		}}
		specs, audit = compiler.build(snapshot)
		self.assertEqual([spec["Codename"] for spec in specs], ["QNO_FW_C"])
		self.assertEqual(audit["QNO_FW_B"], "prerequisite pending: QNO_FW_A")


# ================
# CommittedCatalogTest
# ================
class CommittedCatalogTest(unittest.TestCase):
	# ================
	# test_the_committed_snapshot_compiles_to_the_committed_catalog
	# ================
	def test_the_committed_snapshot_compiles_to_the_committed_catalog(self):
		specs, audit = compiler.build(json.loads(compiler.SOURCE.read_text(encoding="utf-8")))
		self.assertEqual((compiler.OUTPUT / compiler.SPECS_FILE).read_text(encoding="utf-8"), compiler.render(specs))
		self.assertEqual((compiler.OUTPUT / compiler.AUDIT_FILE).read_text(encoding="utf-8"), compiler.render(audit))
		self.assertEqual((len(specs), len(audit)), (PROJECTED, PENDING))
		# The RS quests pay skill points directly, each its reward row's
		# amount; nothing waits in the audit for one any more.
		paid = {spec["Codename"]: spec["RewardSkillPoints"] for spec in specs if "RewardSkillPoints" in spec}
		self.assertEqual(len(paid), SKILL_POINT_QUESTS)
		self.assertTrue(all(code.startswith("QNO_FW_RS") for code in paid))
		for spec in specs:
			self.assertEqual((spec["DivideType"], spec["MaxCompletions"]), (5, 1), spec["Codename"])
		# The LuaSetRealTime quests are the dailies (#4933 slice 3), each
		# with its count-limit line: all 52 in the snapshot project (the
		# ten RS2 dailies landed with the skill-point reward).
		dailies = [spec for spec in specs if spec.get("DailyReset")]
		self.assertEqual(len(dailies), 52)
		for spec in dailies:
			self.assertIn("CountLimitSymbol", spec, spec["Codename"])


# ================
# ImporterTest
# ================
class ImporterTest(unittest.TestCase):
	# ================
	# dossier
	#
	# Two Forgotten World chunks and one other, each chunk's calls split
	# between it and a nested function, out of offset order.
	# ================
	def dossier(self):
		def node(source, calls, children=()):
			return {"source": source, "calls": calls, "children": list(children)}

		def call(offset, name, *args):
			return {"offset": offset, "target": {"global": name}, "args": list(args)}

		inner = node("@SN_QNO_FW_A_001.lua", [call(20, "LuaSetMissionDataSize", {"resultOf": 10, "index": 0}, 1.0)])
		fw = node("@SN_QNO_FW_A_001.lua", [call(10, "LuaGetQuestID", "QNO_FW_A_001"),
			call(30, "LuaSetDivideType", {"global": "SOME_GLOBAL"}, 2.5)], [inner])
		other = node("@SN_QNO_CH_X.lua", [call(5, "LuaGetQuestID", "QNO_CH_X")])
		second = node("@SN_QNO_FW_B_001.lua", [call(40, "LuaGetQuestID", "QNO_FW_B_001")])
		return {"format": importer.DOSSIER_FORMAT, "root": node("=(luac)", [], [fw, other, second])}

	# ================
	# test_calls_keep_bytecode_order_and_plain_arguments
	# ================
	def test_calls_keep_bytecode_order_and_plain_arguments(self):
		with mock.patch.object(importer, "QUEST_COUNT", 2):
			quests = importer.quest_calls(self.dossier())
		self.assertEqual(sorted(quests), ["QNO_FW_A_001", "QNO_FW_B_001"])
		self.assertEqual(quests["QNO_FW_A_001"], [["LuaGetQuestID", "QNO_FW_A_001"], ["LuaSetMissionDataSize", QUEST, 1],
			["LuaSetDivideType", "SOME_GLOBAL", 2.5]])

	# ================
	# test_a_dossier_off_the_census_refuses
	# ================
	def test_a_dossier_off_the_census_refuses(self):
		with self.assertRaisesRegex(SystemExit, "2 Forgotten World chunks, not 98"):
			importer.quest_calls(self.dossier())
		with self.assertRaisesRegex(SystemExit, "not a quest bytecode dossier"):
			importer.quest_calls({"format": "other", "root": {}})

	# ================
	# test_render_reads_back_as_the_snapshot
	# ================
	def test_render_reads_back_as_the_snapshot(self):
		snapshot = {"format": importer.FORMAT, "dossierSHA256": "ab", "quests": {
			"QNO_FW_A": {"calls": [["LuaGetQuestID", "QNO_FW_A"]], "reward": NO_REWARD},
			"QNO_FW_B": {"calls": [["LuaSetAchievementLimit", 1], ["LuaSetRealTime"]], "reward": NO_REWARD}}}
		self.assertEqual(json.loads(importer.render(snapshot)), snapshot)


if __name__ == "__main__":
	unittest.main()
