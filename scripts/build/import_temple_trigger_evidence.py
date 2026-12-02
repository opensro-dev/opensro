"""
===========================================================================

import_temple_trigger_evidence.py - the v1.188 in-world trigger projection

Read-only shard extraction: the 350 trigger rows bound to the Forgotten
World worlds 63-84, their hives' nest totals, the 52 active gate zones and
the notice keys their actions name (forgotten-world-triggers-v1188.md
claims 1, 3 and 5). A LOAD_MONSTER action carries NUM_INPUT_1 beside the
named monster's own _RefObjCommon.Rarity, so the projection shows the two
agree (trigger-load-monster-v1188.md). The build consumes this committed
normalized evidence; nothing here is read at run time.

Only the action and condition kinds the 350 rows use are admitted. Any
other kind is refused by name, so a shard that grew a rule the port does
not implement stops the import rather than dropping it.

===========================================================================
"""
import argparse
import hashlib
import json
import struct
from pathlib import Path

from build.loot_sql_pages import Backup, variable_fields

OUTPUT = Path(__file__).resolve().parents[1] / "data/temple-trigger-source.json"
# The same pinned retail shard as import_temple_entry_evidence.py.
SOURCE_SHA256 = "b4d85a043ebce36c8704768dce0dfa63ff9418c8489241d8441b7902e28fa37a"

FIRST_WORLD = 63
LAST_WORLD = 84

# The trigger common kinds the in-world rows use (forgotten-world-triggers-
# v1188.md claim 1). Anything else is refused by name.
EVENT_KINDS = {
	"TRIGGER_EVENT_MONSTER_KILL": "MONSTER_KILL",
	"TRIGGER_EVENT_WORLD_ENTRANCE": "WORLD_ENTRANCE",
}
CONDITION_KINDS = {
	"TRIGGER_CONDITION_MONSTER_HIVE_KILL": "HIVE_KILL",
	"TRIGGER_CONDITION_MONSTER_KILL": "MONSTER_KILL",
}
ACTION_KINDS = {
	"TRIGGER_ACTION_MONSTER_ACTIVE_NEST": "ACTIVE_NEST",
	"TRIGGER_ACTION_SWITCH_EVENTZONE": "SWITCH_EVENTZONE",
	"TRIGGER_ACTION_MESSAGE_NOTIFY_WINDOW": "MESSAGE_NOTIFY_WINDOW",
	"TRIGGER_ACTION_MESSAGE_SYSTEM_WINDOW": "MESSAGE_SYSTEM_WINDOW",
	"TRIGGER_ACTION_MONSTER_LOAD_MONSTER": "LOAD_MONSTER",
}
TARGETS = {
	"TARGET_PLAYER_ALL": "ALL",
	"TARGET_PLAYER_EVENT_USER": "EVENT_USER",
	"TARGET_PLAYER_RANDOM": "RANDOM",
}
GATE_ZONE_PREFIX = "POS_STRUCTURE_GOD_"
GATE_EVENT_NAME = "OBJECT"
GATE_PARAM1 = "4"
GATE_PARAM2 = "2"
EXPECTED_GATE_ZONES = 52

# The backup's own syscolpars fixed-width types (dump_tables.py's map).
FIXED_TYPES = {56: ("<i", 4), 52: ("<h", 2), 48: ("<B", 1), 59: ("<f", 4), 62: ("<d", 8), 127: ("<q", 8)}
VARIABLE_TYPES = {167, 231, 165}
CHAR_TYPE = 175


# ================
# decode_text
# ================
def decode_text(raw, kind):
	if kind == 231:
		return raw.decode("utf-16le", "replace")
	text = raw.decode("latin1")
	try:
		return text.encode("latin1").decode("cp949")
	except UnicodeError:
		return text


# ================
# table_columns
#
# The real column names, types and widths of every reference table the
# backup names, read from its own syscolpars (object 41), as
# dump_tables.py does.
# ================
def table_columns(backup):
	names = {}
	for _, at, page in backup.rows(34):
		fields = variable_fields(page, at)
		if fields:
			names[struct.unpack_from("<I", page, at + 4)[0]] = fields[0].decode("utf-16le")
	columns = {}
	for _, at, page in backup.rows(41):
		fields = variable_fields(page, at)
		object_id, _, column_id = struct.unpack_from("<IhI", page, at + 4)
		if object_id in names and fields:
			columns.setdefault(names[object_id], {})[column_id] = (
				fields[0].decode("utf-16le", "replace"), page[at + 14], struct.unpack_from("<h", page, at + 19)[0])
	return {name: [columns[name][key] for key in sorted(columns[name])] for name in columns}


# ================
# read_table
#
# Every row of one reference table as dictionaries keyed by column name.
# ================
def read_table(backup, columns, name):
	layout = columns[name]
	fixed = [column for column in layout if column[1] in FIXED_TYPES or column[1] == CHAR_TYPE]
	variable = [column for column in layout if column[1] in VARIABLE_TYPES]
	if len(fixed) + len(variable) != len(layout):
		raise ValueError(f"{name} has a column type the reader does not know")
	rows = []
	for _, at, page in backup.named_rows(name):
		offset, values = at + 4, {}
		for column, kind, width in fixed:
			if kind == CHAR_TYPE:
				values[column] = decode_text(page[offset:offset + width], 167).rstrip("\0 ")
				offset += width
			else:
				format_, size = FIXED_TYPES[kind]
				values[column] = struct.unpack_from(format_, page, offset)[0]
				offset += size
		fields = variable_fields(page, at)
		for index, (column, kind, _) in enumerate(variable):
			values[column] = decode_text(fields[index], kind).rstrip("\0") if index < len(fields) else ""
		rows.append(values)
	return rows


# ================
# by_id
# ================
def by_id(rows):
	return {int(row["ID"]): row for row in rows}


# ================
# params
#
# One parameter group of a condition or action row, by value code name.
# ================
def params(rows, group):
	return {row["ValueCodeName128"]: row["Value"] for row in rows if row["GroupCodeName128"] == group}


# ================
# read_world_triggers
#
# The trigger ids bound to worlds 63-84 through
# _RefGameWorldBindTriggerCategory -> _RefTriggerCategory ->
# _RefTriggerCategoryBindTrigger.
# ================
def read_world_triggers(tables):
	categories = {}
	for row in tables["_RefTriggerCategoryBindTrigger"]:
		categories.setdefault(int(row["TriggerCategoryID"]), []).append(int(row["TriggerID"]))
	worlds = {}
	for row in tables["_RefGameWorldBindTriggerCategory"]:
		world = int(row["GameWorldID"])
		if FIRST_WORLD <= world <= LAST_WORLD:
			worlds.setdefault(world, set()).update(categories.get(int(row["TriggerCategoryID"]), ()))
	if len(worlds) != LAST_WORLD - FIRST_WORLD + 1:
		raise ValueError(f"the shard binds {len(worlds)} Forgotten World worlds, want 22")
	for world in range(FIRST_WORLD, LAST_WORLD + 1):
		if not worlds.get(world):
			raise ValueError(f"world {world} binds no trigger")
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
		names = ("_RefTrigger", "_RefTriggerCommon", "_RefTriggerEvent", "_RefTriggerCondition",
			"_RefTriggerConditionParam", "_RefTriggerAction", "_RefTriggerActionParam",
			"_RefTriggerBindEvent", "_RefTriggerBindCondition", "_RefTriggerBindAction",
			"_RefGameWorldBindTriggerCategory", "_RefTriggerCategoryBindTrigger",
			"_RefEventZone", "Tab_RefNest", "Tab_RefHive", "_RefObjCommon")
		tables = {name: read_table(backup, columns, name) for name in names}
		trigger_rows = by_id(tables["_RefTrigger"])
		common = by_id(tables["_RefTriggerCommon"])
		events = by_id(tables["_RefTriggerEvent"])
		conditions = by_id(tables["_RefTriggerCondition"])
		actions = by_id(tables["_RefTriggerAction"])
		monsters = {row["CodeName128"]: row for row in tables["_RefObjCommon"]}
		bind_events = {}
		for row in tables["_RefTriggerBindEvent"]:
			bind_events.setdefault(int(row["TriggerID"]), []).append(row)
		bind_conditions = {}
		for row in tables["_RefTriggerBindCondition"]:
			bind_conditions.setdefault(int(row["TriggerID"]), []).append(row)
		bind_actions = {}
		for row in tables["_RefTriggerBindAction"]:
			bind_actions.setdefault(int(row["TriggerID"]), []).append(row)
		for rows in bind_actions.values():
			rows.sort(key=lambda row: int(row["ID"]))
		worlds = read_world_triggers(tables)

		def common_kind(row):
			return common[int(row["RefTriggerCommonID"])]["CodeName128"]

		world_triggers, hives, zones, notices = {}, {}, {}, set()
		action_nests = set()
		for world, trigger_ids in sorted(worlds.items()):
			rows = []
			for trigger_id in sorted(trigger_ids):
				trigger = trigger_rows[trigger_id]
				event_rows = bind_events.get(trigger_id, [])
				if len(event_rows) != 1:
					raise ValueError(f"trigger {trigger_id} binds {len(event_rows)} events")
				event_kind = common_kind(events[int(event_rows[0]["TriggerEventID"])])
				if event_kind not in EVENT_KINDS:
					raise ValueError(f"trigger {trigger_id} has unsupported event {event_kind}")
				condition = None
				condition_rows = bind_conditions.get(trigger_id, [])
				if len(condition_rows) > 1:
					raise ValueError(f"trigger {trigger_id} binds {len(condition_rows)} conditions")
				if condition_rows:
					condition_row = conditions[int(condition_rows[0]["TriggerConditionID"])]
					kind = common_kind(condition_row)
					if kind not in CONDITION_KINDS:
						raise ValueError(f"trigger {trigger_id} has unsupported condition {kind}")
					values = params(tables["_RefTriggerConditionParam"], condition_row["ParamGroupCodeName128"])
					if CONDITION_KINDS[kind] == "HIVE_KILL":
						hive = int(values["HIVE_MONSTER_SELECT"])
						condition = {"kind": "HIVE_KILL", "hive": hive}
						hives.setdefault(hive, None)
					else:
						condition = {"kind": "MONSTER_KILL", "codeName": values["MONSTER_SELECT"]}
				staged = []
				for bind in bind_actions.get(trigger_id, []):
					action_row = actions[int(bind["TriggerActionID"])]
					kind = common_kind(action_row)
					if kind not in ACTION_KINDS:
						raise ValueError(f"trigger {trigger_id} has unsupported action {kind}")
					values = params(tables["_RefTriggerActionParam"], action_row["ParamGroupCodeName128"])
					action = {"kind": ACTION_KINDS[kind], "delayMs": int(action_row["Delay"])}
					if action["kind"] == "ACTIVE_NEST":
						action["nest"] = int(values["NEST_MONSTER_SELECT"])
						action_nests.add(action["nest"])
					elif action["kind"] == "SWITCH_EVENTZONE":
						action["zone"] = values["EVENT_ZONE_SELECT"]
						switch = values["ON_OFF_SWITCH"]
						if switch not in ("ON", "OFF"):
							raise ValueError(f"trigger {trigger_id} switches zone {switch}")
						action["open"] = switch == "ON"
						zones.setdefault(action["zone"], None)
					elif action["kind"] in ("MESSAGE_NOTIFY_WINDOW", "MESSAGE_SYSTEM_WINDOW"):
						action["text"] = values["STRING_INPUT"]
						target = values["TARGET_PLAYER_INS_SELECT"]
						if target not in TARGETS:
							raise ValueError(f"trigger {trigger_id} names unsupported target {target}")
						action["target"] = TARGETS[target]
						notices.add(action["text"])
					else:
						monster_code = values["MONSTER_SELECT"]
						monster_row = monsters.get(monster_code)
						if monster_row is None:
							raise ValueError(f"trigger {trigger_id} load-monster names unknown monster {monster_code}")
						action.update({"codeName": monster_code,
							"count": int(values["NUM_INPUT_2"]), "rarity": int(values["NUM_INPUT_1"]),
							"monsterRarity": int(monster_row["Rarity"]),
							"probability": float(values["FLOAT_INPUT"])})
						target = values["TARGET_PLAYER_INS_SELECT"]
						if target not in TARGETS:
							raise ValueError(f"trigger {trigger_id} names unsupported target {target}")
						action["target"] = TARGETS[target]
					staged.append(action)
				rows.append({"id": trigger_id, "codeName": trigger["CodeName128"],
					"repeat": trigger["IsRepeat"] == 1, "event": EVENT_KINDS[event_kind],
					"condition": condition, "actions": staged})
			world_triggers[str(world)] = rows

		nests = tables["Tab_RefNest"]
		hive_rows = {int(row["dwHiveID"]): row for row in tables["Tab_RefHive"]}
		staged_hives = {}
		for hive in sorted(hives):
			hive_row = hive_rows.get(hive)
			if hive_row is None or not FIRST_WORLD <= int(hive_row["GameWorldID"]) <= LAST_WORLD:
				raise ValueError(f"hive {hive} is not a Forgotten World hive")
			members = sorted((row for row in nests if int(row["dwHiveID"]) == hive), key=lambda row: int(row["dwNestID"]))
			if not members:
				raise ValueError(f"hive {hive} has no nests")
			total = sum(int(row["dwMaxTotalCount"]) for row in members)
			if total <= 0:
				raise ValueError(f"hive {hive} has no kill total")
			staged_hives[str(hive)] = {"nests": [int(row["dwNestID"]) for row in members], "total": total}
		for nest in sorted(action_nests):
			if nest not in {int(row["dwNestID"]) for row in nests}:
				raise ValueError(f"active-nest action names unknown nest {nest}")

		zone_rows = [row for row in tables["_RefEventZone"] if row["Service"] == 1 and
			row["ZoneName"].startswith(GATE_ZONE_PREFIX)]
		if len(zone_rows) != EXPECTED_GATE_ZONES:
			raise ValueError(f"the shard has {len(zone_rows)} active gate zones, want {EXPECTED_GATE_ZONES}")
		staged_zones = {}
		for row in zone_rows:
			if row["EventName"] != GATE_EVENT_NAME or row["Param1"] != int(GATE_PARAM1) or row["Param2"] != int(GATE_PARAM2):
				raise ValueError(f"gate zone {row['ZoneName']} is not an OBJECT 4/2 zone")
			staged_zones[row["ZoneName"]] = {"id": int(row["ID"]), "structure": row["strParam1"],
				"param1": int(row["Param1"]), "param2": int(row["Param2"])}
		for zone in sorted(zones):
			if zone not in staged_zones:
				raise ValueError(f"trigger switches unknown gate zone {zone}")

		trigger_count = sum(len(rows) for rows in world_triggers.values())
		if trigger_count != 350:
			raise ValueError(f"the shard binds {trigger_count} world triggers, want 350")
		digest = hashlib.sha256(backup.raw).hexdigest()
	finally:
		backup.close()
	return {"format": "opensro-temple-trigger-source-v1", "sourceSHA256": digest,
		"worlds": world_triggers, "hives": staged_hives, "zones": staged_zones,
		"activeNests": sorted(action_nests), "notices": sorted(notices)}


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
