"""
===========================================================================

generate_forgotten_world_quests.py - project the Forgotten World quests to specs

Reads the committed snapshot scripts/data/quest/forgotten-world-source.json
(import_forgotten_world_quest_evidence.py) and writes the server's QuestSpec
rows for the v1.188 Forgotten World quests (#4933), with an audit naming
every quest not projected and why:
apps/server/internal/game/quest/.generated/forgotten_world_quests.json and
forgotten_world_quests_audit.json. --check fails when either differs.

The quests are Lua chunks of the v1.188 Quest.sct. Each call the chunk
makes is read the way the server's bindings store it
(QuestLua_RegisterNativeBindings 8706b0 names each handler):

	LuaSetStartCodition (869f90)   flags, the marker level (quest +0x23),
	                               then the minimum level (condition table
	                               0xC2 +0x4, the compiled quests' MinLevel)
	LuaSetMissionData_EX (86b710)  kill: monsters, then the kill count
	                               (mission +0x149)
	LuaSetCollectionItemMissionData (86bf20)
	                               gather: the count (+0x23D), the item
	                               (+0x241) and each monster's drop percent
	                               (+0x14D; QuestScript_BuildMissions 929660
	                               copies the script's float unchanged)
	LuaSetDeliverMissionData (86ab00)
	                               the end NPC, (count, item) pairs and its
	                               hand-over line
	LuaSetDialLogMissionData       a talk at the end NPC with its line
	LuaSetRealTime                 no arguments: a daily quest (DailyReset);
	                               the count-limit menu row projects as
	                               CountLimitSymbol

Anything else, or a known call with a value this projection does not carry,
refuses the quest into the audit rather than shipping a different quest.
The four talisman quests are authored in forgotten_world_collection_quests.go
and audited here.

The server admits a spec only while its questdata row stands (catalogSpecs),
so these load only in a build that imports the rows.

===========================================================================
"""

import argparse
import json
from pathlib import Path

from build.generate_compiled_quests import OBJECTIVE_COLLECT, OBJECTIVE_DELIVERY, OBJECTIVE_KILL, OBJECTIVE_PARALLEL
from build.generate_compiled_quests import OBJECTIVE_TALK, Unsupported, render, rewards

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "scripts/data/quest/forgotten-world-source.json"
OUTPUT = ROOT / "apps/server/internal/game/quest/.generated"
SPECS_FILE = "forgotten_world_quests.json"
AUDIT_FILE = "forgotten_world_quests_audit.json"
FORMAT = "sro-forgotten-world-quests-v1"

# The chunk's own quest id (import_forgotten_world_quest_evidence.QUEST).
QUEST = "QUEST"

# Mission types (the v1.188 define.sct globals the calls pass).
TYPE_KILL = "MISSION_TYPE_KILL_MONSTER"
TYPE_GATHER = "MISSION_TYPE_GATHER_ITEM_FROM_MONSTER"
TYPE_DELIVER = "MISSION_TYPE_DELIVER_ITEM"
TYPE_DIALOG = "MISSION_TYPE_DIALOG"

# LuaSetMissionData_EX's two values after the count land at mission +0x109
# and +0x14E; this projection carries neither, so it admits only the pair
# every Forgotten World kill passes (most compiled kill classes carry it).
KILL_TAIL = [0, 1]
# LuaSetMissionCompleteNum: 0 completes the quest when every mission does,
# the only value the port models.
COMPLETE_ALL = 0
# The kill-share byte (LuaSetDivideType) QuestSpec carries as DivideType.
DIVIDE_TYPES = {1, 2, 3, 4, 5}

# InsertQuestMenuStringList keys -> QuestSpec symbol fields.
MENU_OFFER = "BASIC_MENUSTRING_REQUEST_ACCEPT_QUEST"
MENU_FIELDS = {
	MENU_OFFER: "OfferPromptSymbol",
	"BASIC_MENUSTRING_AT_ACCEPT": "AcceptResponseSymbol",
	"BASIC_MENUSTRING_AT_DENY": "DenyResponseSymbol",
	"BASIC_MENUSTRING_NOT_ACHIEVED": "NotAchievedSymbol",
	"BASIC_MENUSTRING_ACHIEVED": "CompletePromptSymbol",
	"BASIC_MENUSTRING_ACHIEVED_NOW": "AchievedNowSymbol",
	"BASIC_MENUSTRING_INVENTORY_FULL": "InventoryFullSymbol",
	"BASIC_MENUSTRING_COUNT_LIMIT": "CountLimitSymbol",
}
# Read but not projected: the NPC's greeting, which the NPC's own talk
# owns.
MENU_IGNORED = {"BASIC_MENUSTRING_GREETING"}

# The line a quest's questcontentsdata row names for its single mission.
CONTENTS_SYMBOL = "SN_CON_{}_1"

# Calls whose content the projection reads, and calls that carry nothing
# a spec needs (the id, the NPC lists the menus and missions repeat).
CALLS_READ = {"LuaSetStartCodition", "LuaSetStartMethod", "LuaInsertMissionOrCompleteNpc", "LuaSetAchievementLimit",
	"LuaSetDivideType", "LuaSetMissionDataSize", "LuaSetMissionCompleteNum", "LuaInsertDependancyQuests",
	"LuaSetRealTime", "InsertQuestMenuStringList", "LuaSetMissionData_EX", "LuaSetCollectionItemMissionData",
	"LuaSetDeliverMissionData", "LuaSetDialLogMissionData", "LuaSetTalismanMissionData"}
CALLS_PASSIVE = {"LuaGetQuestID", "LuaQuestInsertNpc"}
MISSION_CALLS = ("LuaSetMissionData_EX", "LuaSetCollectionItemMissionData", "LuaSetDeliverMissionData",
	"LuaSetDialLogMissionData", "LuaSetTalismanMissionData")
# The four theme-reward quests' mission: authored in
# forgotten_world_collection_quests.go, never projected here.
TALISMAN_CALL = "LuaSetTalismanMissionData"


# ================
# one_call
#
# The single call of a name the chunk must make once.
# ================
def one_call(calls, name):
	found = [call for call in calls if call[0] == name]
	if len(found) != 1:
		raise Unsupported(f"{name} called {len(found)} times")
	return found[0]


# ================
# menu_rows
#
# One InsertQuestMenuStringList call as its NPC and (key, symbol) rows,
# without the keys the projection ignores.
# ================
def menu_rows(call):
	npc, rows = call[1], call[3:]
	if len(rows) != 2 * call[2]:
		raise Unsupported(f"menu of {npc} names {call[2]} rows but carries {len(rows) // 2}")
	return npc, [(key, symbol) for key, symbol in zip(rows[0::2], rows[1::2]) if key not in MENU_IGNORED]


# ================
# menu_symbols
#
# Every NPC's menu rows: the NPC whose rows carry the offer is the start
# NPC, and each projected key may stand once across the NPCs.
# ================
def menu_symbols(calls):
	symbols, start = {}, None
	menus = [menu_rows(call) for call in calls if call[0] == "InsertQuestMenuStringList"]
	for npc, key, symbol in [(npc, key, symbol) for npc, rows in menus for key, symbol in rows]:
		if key not in MENU_FIELDS or MENU_FIELDS[key] in symbols:
			raise Unsupported(f"menu key {key} at {npc}")
		symbols[MENU_FIELDS[key]] = symbol
		if key == MENU_OFFER:
			start = npc
	if start is None:
		raise Unsupported("no offer menu")
	return start, symbols


# ================
# kill_mission
#
# [QUEST, slot, type, contents, n, n monsters, m, m values, count, +0x109, +0x14E]
# ================
def kill_mission(call):
	n = call[5]
	monsters = call[6:6 + n]
	m = call[6 + n]
	tail = call[7 + n + m:]
	if m != 0 or len(tail) != 3 or tail[1:] != KILL_TAIL:
		raise Unsupported(f"kill mission shape {call[6 + n:]}")
	return {"ContentsSymbol": call[4], "Objective": OBJECTIVE_KILL, "KillMonsterCodenames": monsters, "KillCount": tail[0]}


# ================
# gather_mission
#
# [QUEST, slot, type, contents, n, NPC, unused, count, item, n (monster, percent)]
# The NPC must be the end NPC: the port takes a collect quest's items there.
# ================
def gather_mission(call, end):
	n, npc, count, item = call[5], call[6], call[8], call[9]
	pairs = call[10:]
	if npc != end or len(pairs) != 2 * n:
		raise Unsupported(f"gather mission at {npc} with {len(pairs)} values for {n} monsters")
	monsters, chances = pairs[0::2], pairs[1::2]
	drop = {"MonsterCodenames": monsters}
	if len(set(chances)) == 1:
		drop["ChancePercent"] = float(chances[0])
	else:
		drop["SpeciesChancePercent"] = [float(chance) for chance in chances]
	return {"ContentsSymbol": call[4], "Objective": OBJECTIVE_COLLECT, "CollectItemCodename": item,
		"CollectCount": count, "MonsterDrop": drop}


# ================
# delivery_mission
#
# [QUEST, slot, type, contents, NPC, n, n (count, item), k, k lines]: the
# items are handed over at acceptance and taken at the NPC with its line.
# ================
def delivery_mission(call, end):
	npc, n = call[4 + 1], call[6]
	pairs = call[7:7 + 2 * n]
	lines = call[8 + 2 * n:]
	if npc != end or call[7 + 2 * n] != 1 or len(lines) != 1:
		raise Unsupported(f"delivery mission at {npc} with {len(lines)} lines")
	items = [{"ItemCodename": item, "Count": count} for count, item in zip(pairs[0::2], pairs[1::2])]
	return {"ContentsSymbol": call[4], "Objective": OBJECTIVE_DELIVERY, "DeliveryItems": items, "CompletePromptSymbol": lines[0]}


# ================
# dialog_mission
#
# [QUEST, slot, type, contents, 1, line]: a talk at the end NPC.
# ================
def dialog_mission(call):
	if call[5:-1] != [1]:
		raise Unsupported(f"dialog mission shape {call[5:]}")
	return {"ContentsSymbol": call[4], "Objective": OBJECTIVE_TALK, "CompletePromptSymbol": call[-1]}


# ================
# mission
# ================
def mission(call, end):
	kinds = {"LuaSetMissionData_EX": TYPE_KILL, "LuaSetCollectionItemMissionData": TYPE_GATHER,
		"LuaSetDeliverMissionData": TYPE_DELIVER, "LuaSetDialLogMissionData": TYPE_DIALOG}
	if call[0] == TALISMAN_CALL:
		raise Unsupported("talisman mission: authored in forgotten_world_collection_quests.go")
	if call[1] != QUEST or call[3] != kinds[call[0]]:
		raise Unsupported(f"{call[0]} of type {call[3]}")
	if call[0] == "LuaSetMissionData_EX":
		return kill_mission(call)
	if call[0] == "LuaSetCollectionItemMissionData":
		return gather_mission(call, end)
	if call[0] == "LuaSetDeliverMissionData":
		return delivery_mission(call, end)
	return dialog_mission(call)


# ================
# objective
#
# One mission's fields join the spec; several kill missions are parallel. The
# loader takes the caption from the quest's contents row, so a mission that
# names another line (018 and 019 of the RB1 chain name each other's) says so.
# ================
def objective(code, missions):
	if len(missions) == 1:
		row = dict(missions[0])
		symbol = row.pop("ContentsSymbol")
		if symbol != CONTENTS_SYMBOL.format(code):
			row["MissionSymbol"] = symbol
		return row
	if any(row["Objective"] != OBJECTIVE_KILL for row in missions):
		raise Unsupported("several missions that are not all kills")
	return {"Objective": OBJECTIVE_PARALLEL, "Objectives": missions}


# ================
# project
# ================
def project(code, calls, reward):
	unknown = sorted({call[0] for call in calls} - CALLS_READ - CALLS_PASSIVE)
	if unknown:
		raise Unsupported("call " + ",".join(unknown))
	start_condition = one_call(calls, "LuaSetStartCodition")
	end = one_call(calls, "LuaInsertMissionOrCompleteNpc")[1]
	start, symbols = menu_symbols(calls)
	missions = [mission(call, end) for call in calls if call[0] in MISSION_CALLS]
	if one_call(calls, "LuaSetMissionDataSize")[2] != len(missions) or not missions:
		raise Unsupported("mission count differs from LuaSetMissionDataSize")
	if one_call(calls, "LuaSetMissionCompleteNum")[1] != COMPLETE_ALL:
		raise Unsupported("a completion count other than every mission")
	divide = one_call(calls, "LuaSetDivideType")[1]
	if divide not in DIVIDE_TYPES:
		raise Unsupported(f"divide type {divide}")
	required = dependencies(calls)
	spec = {
		"Codename": code,
		# LuaSetAchievementLimit. For the 52 LuaSetRealTime quests the
		# limit is per real calendar day: DailyReset below.
		"MaxCompletions": one_call(calls, "LuaSetAchievementLimit")[1],
		# The start condition's last value is the minimum level.
		"MinLevel": start_condition[-1],
		"KindByte": 1,
		"DivideType": divide,
		"StartNpcCodename": start,
		"EndNpcCodename": end,
		**symbols,
		"RequiredQuests": required,
	}
	# LuaSetRealTime flags the daily quests: the server's start-condition
	# check zeroes the completion count at the first offer on a new real
	# calendar day, so the limit above is per day (the server's daily.go).
	if any(call[0] == "LuaSetRealTime" for call in calls):
		spec["DailyReset"] = True
	spec.update(rewards(code, {"reward": None}, {code: reward}))
	# A talk or delivery mission's own line is what the end NPC says.
	spec.update(objective(code, missions))
	return spec


# ================
# dependencies
#
# LuaInsertDependancyQuests(n, codenames...): every one must be completed.
# ================
def dependencies(calls):
	lists = [call for call in calls if call[0] == "LuaInsertDependancyQuests"]
	if any(len(call) != 2 + call[1] for call in lists):
		raise Unsupported("dependency list length")
	return [code for call in lists for code in call[2:]]


# ================
# resolve_prerequisites
#
# A quest whose prerequisite is neither projected nor authored elsewhere
# (the talisman quests) waits in the audit, and so does every quest after it:
# each pass drops the quests whose prerequisites are gone, until none goes.
# ================
def resolve_prerequisites(specs, audit):
	authored = {code for code, reason in audit.items() if reason.startswith("talisman mission")}
	while True:
		missing = {code: [need for need in spec["RequiredQuests"] if need not in specs and need not in authored]
			for code, spec in specs.items()}
		waiting = {code: needs for code, needs in missing.items() if needs}
		if not waiting:
			return specs, audit
		for code, needs in waiting.items():
			audit[code] = "prerequisite pending: " + ",".join(needs)
			del specs[code]


# ================
# build
# ================
def build(snapshot):
	if snapshot.get("format") != FORMAT:
		raise SystemExit(f"not a Forgotten World quest snapshot: {snapshot.get('format')!r}")
	specs, audit = {}, {}
	for code, quest in sorted(snapshot["quests"].items()):
		try:
			specs[code] = project(code, quest["calls"], quest["reward"])
		except Unsupported as err:
			audit[code] = str(err)
	specs, audit = resolve_prerequisites(specs, audit)
	return [specs[code] for code in sorted(specs)], dict(sorted(audit.items()))


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__.splitlines()[3])
	parser.add_argument("--check", action="store_true", help="fail when the committed output differs")
	args = parser.parse_args()
	specs, audit = build(json.loads(SOURCE.read_text(encoding="utf-8")))
	outputs = {SPECS_FILE: render(specs), AUDIT_FILE: render(audit)}
	if args.check:
		stale = [name for name, body in outputs.items()
			if not (OUTPUT / name).exists() or (OUTPUT / name).read_text(encoding="utf-8") != body]
		if stale:
			raise SystemExit("Forgotten World quest catalog is stale: " + ", ".join(stale))
		return
	OUTPUT.mkdir(parents=True, exist_ok=True)
	for name, body in outputs.items():
		(OUTPUT / name).write_text(body, encoding="utf-8", newline="\n")
	print("%d projected, %d pending" % (len(specs), len(audit)))


if __name__ == "__main__":
	main()
