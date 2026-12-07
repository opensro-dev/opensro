"""
===========================================================================

cap110_rewards.py - optional database-authored monster rewards

Port-only, not native. Rides SRO_CAP110_MONSTERS, because it describes the
monsters that flag (and SRO_PHARAOH_TOMB) install. The loot catalogue treats
the native v1.150 client as its content boundary, so every reward rule of a
monster the native client lacks was dropped. This carries the Alexandria and
tomb monsters' own rules instead: the fixed drops (_RefMonster_AssignedItemDrop),
the random groups (_RefMonster_AssignedItemRndDrop, _RefDropItemGroup), and the
few ETC items they name that the native item table does not have (alchemy
materials, tokens). Rewards naming any other kind (the export assigns
equipment) are not carried: their rules wait, listed in the summary, for a
step that installs the items - the Roc rewards' posture (#3399 step 5b).
The qinshi family's rules (#1800 step 2) ride the same
projection: its monsters join the rewarded population when its nest file
does, and a rule the server cannot represent refuses exactly as the field
family's does. The supplied exports are data, never executable input.

The rules are written as cap110-rewards.txt, which the server reads at startup
(loot/cap110.go). The imported items go in their own item shard. With no
database export named, a client-only build (#3246) carries no database
rewards: no file is written and the server keeps its native consumables.

===========================================================================
"""
import argparse
from contextlib import ExitStack
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_item_import as item_import
from cap110 import cap110_items as items
from cap110 import cap110_monsters as monsters
from core import published_ids
from vsro import import_vsro_alexandria as tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import trees_overlap
from core import build_env

MARKER = ".opensro-cap110-rewards.json"
REWARDS_FILE = "cap110-rewards.txt"
ITEM_INDEX = "itemdata.txt"
NAME_TABLE = "textdataname.txt"
# The later client's text tables the imported items' names come from.
LATER_TEXT_TABLES = ("textdata_equip&skill.txt", "textdata_object.txt", "textdata_new.txt")
OUTPUT_SHARD = "itemdata_110001.txt"
REWARDS_VERSION = 1
# Source group ids are offset into a range the native groups never use, so an
# imported group can neither replace nor join a native one.
GROUP_BASE = 1000000
# The ETC item kinds the rewards import: alchemy materials and SD tokens.
# A reward of any other kind is not imported; its rules wait (drop_waiting).
ITEM_KINDS = (("3", "3", "11", "4"), ("3", "3", "5", "1"))
MAGIC_COLUMNS = tuple("m" + str(index) for index in range(1, 10))


# ================
# checked_chance
# ================
def checked_chance(value, what):
	if not 0 < float(value) <= 1:
		raise ValueError(f"reward chance out of range for {what}: {value}")
	return float(value)


# ================
# checked_amounts
# ================
def checked_amounts(low, high, what):
	if not 0 <= int(low) <= int(high) <= 255:
		raise ValueError(f"reward amount out of range for {what}: {low}-{high}")
	return int(low), int(high)


# ================
# project_rewards
#
# The rules of the given monsters, in the shape the server reads. Anything
# the server cannot represent (modifiers, rent codes, magic groups, spare
# parameters) refuses instead of shipping a different reward than authored.
# ================
def project_rewards(fixed, random, groups, population):
	rules = {"Version": REWARDS_VERSION, "Fixed": [], "Random": [], "Groups": {}}
	for row in fixed:
		if row["monster"] not in population:
			continue
		what = row["monster"] + "/" + str(row["item"])
		if row["item"] is None or row["group_type"] != 0 or row["rent"] not in (None, "", "xxx") \
			or any(row[column] for column in MAGIC_COLUMNS):
			raise ValueError("unsupported fixed reward: " + what)
		low, high = checked_amounts(row["amount_min"], row["amount_max"], what)
		rules["Fixed"].append({"Monster": row["monster"], "Item": row["item"], "Plus": int(row["plus"]),
			"Min": low, "Max": high, "Probability": checked_chance(row["ratio"], what)})
	members = {}
	for row in groups:
		if row["service"] == 1:
			members.setdefault(row["item_group"], []).append(row)
	for row in random:
		if row["monster"] not in population or row["service"] != 1:
			continue
		what = row["monster"] + "/group " + str(row["item_group"])
		if row["param1"] or row["param2"] or row["item_group"] not in members:
			raise ValueError("unsupported random reward: " + what)
		low, high = checked_amounts(row["amount_min"], row["amount_max"], what)
		rules["Random"].append({"Monster": row["monster"], "Group": GROUP_BASE + row["item_group"],
			"Distinct": bool(row["distinct_items"]), "Min": low, "Max": high,
			"Probability": checked_chance(row["ratio"], what)})
	for group in sorted({rule["Group"] - GROUP_BASE for rule in rules["Random"]}):
		listed = []
		for row in members[group]:
			# The magic group column only shapes equipment; it carries the group's
			# own id here. Equipment members never reach the written groups
			# (drop_waiting), so the column is never owed a reading.
			if row["item"] is None:
				raise ValueError(f"unsupported reward group member in group {group}")
			listed.append({"Codename": row["item"], "Probability": checked_chance(row["ratio"], f"group {group} member")})
		rules["Groups"][str(GROUP_BASE + group)] = listed
	rules["Fixed"].sort(key=lambda rule: (rule["Monster"], rule["Item"]))
	rules["Random"].sort(key=lambda rule: (rule["Monster"], rule["Group"]))
	return rules


# ================
# reward_items
# ================
def reward_items(rules):
	named = {rule["Item"] for rule in rules["Fixed"]}
	for listed in rules["Groups"].values():
		named.update(member["Codename"] for member in listed)
	return sorted(named)


# ================
# select_imports
#
# The later client's rows for the reward items the native table lacks,
# the reward items this step does not carry, and the ones no client has.
# A native row wins. An item in neither client is absent: the export is a
# private server's database, whose custom gear (the Pharaoh Tomb bosses'
# 91 *_RARE_ACTIVE pieces) no client can show, so its rules leave as a
# waiting item's do and the marker names it; the native server likewise
# skips a drop whose item has no object row. A switched-off item still
# refuses. An item of a kind other than an
# alchemy material or token waits instead (native or not): this step
# imports no equipment, so its rules are left out (drop_waiting) for a
# step that installs the items, the Roc rewards' posture (#3399).
# ================
def select_imports(named, later, native):
	selected, waiting, absent = [], set(), set()
	for code in named:
		row = native.get(code) or later.get(code)
		if row is None:
			absent.add(code)
			continue
		if row[items.SERVICE] != "1":
			raise ValueError("reward item is switched off: " + code)
		if tuple(row[items.TYPE_FIRST:items.TYPE_FOURTH + 1]) not in ITEM_KINDS:
			waiting.add(code)
			continue
		if code in native:
			continue
		# The parameter columns of a material hold its alchemy elements, a count
		# and a native element item each, beside text labels. A link to an item
		# the native table lacks would dangle, so it refuses.
		for column in range(items.PARAM_FIRST, items.PARAM_LAST, items.PARAM_STRIDE):
			link = row[column + 1]
			if link.startswith("ITEM_") and link not in native:
				raise ValueError(f"reward item links an item the native table lacks: {code} -> {link}")
		selected.append(row)
	return selected, waiting, absent


# ================
# drop_waiting
#
# The rules naming a waiting item leave the projection, listed as
# monster/item (a random rule as monster/group): a fixed rule goes, a
# group keeps the members it carries at their authored weights, and a
# group the drop empties - or leaves too small for its distinct roll -
# takes its random rule with it (the server refuses an empty group,
# and a shortened distinct roll is a different reward than authored).
# ================
def drop_waiting(rules, waiting):
	kept = {"Version": rules["Version"], "Fixed": [], "Random": [], "Groups": {}}
	left = []
	for rule in rules["Fixed"]:
		if rule["Item"] in waiting:
			left.append(rule["Monster"] + "/" + rule["Item"])
			continue
		kept["Fixed"].append(rule)
	for rule in rules["Random"]:
		authored = rules["Groups"][str(rule["Group"])]
		members = [member for member in authored if member["Codename"] not in waiting]
		if not members or (len(members) != len(authored) and rule["Distinct"] and len(members) < rule["Max"]):
			left.append(rule["Monster"] + "/group " + str(rule["Group"] - GROUP_BASE))
			continue
		kept["Groups"][str(rule["Group"])] = members
		kept["Random"].append(rule)
	return kept, left


# ================
# convert_rows
#
# Fresh identities, retained across rebuilds through the marker. Source
# identities from the later client never become runtime identities.
# ================
def convert_rows(selected, occupied, previous):
	targets = published_ids.allocate(published_ids.OBJECTS, occupied, [row[items.CODENAME] for row in selected], previous)
	converted = []
	for row in selected:
		copy = list(row)
		copy[items.IDENTITY], copy[items.PLACEHOLDER_NAME] = str(targets[row[items.CODENAME]]), items.UNUSED
		converted.append(copy)
	return converted


# ================
# occupied_identities
#
# Items, characters and teleport buildings share one reference space; every
# table of the output and of the later client is reserved, except the caller's
# own shard (ours by default; another importer passes its shard so a rebuild
# does not reserve the identities it is about to retain).
# ================
def occupied_identities(tree, later_rows, own_shard=OUTPUT_SHARD):
	return {int(row[items.IDENTITY]) for row in later_rows} | published_ids.occupied_objects(tree, (own_shard,))


# ================
# population_codes
#
# The monsters this build installed: the field and, when asked, the
# tomb and the qinshi family (#1800 step 2). A family's nest file is
# present exactly when its switch built it, so presence is the ask.
# ================
def population_codes(variant):
	codes = set()
	for name in (monsters.POPULATION_FILE, monsters.TOMB_FILE, monsters.QINSHI_FILE):
		if variant.exists(variant_tables.text_path(name)):
			codes.update(row["Codename"] for row in json.loads(variant.read(variant_tables.text_path(name)))["Rows"])
	return codes


# ================
# remove_owned
# ================
def remove_owned(variant, prior):
	variant_tables.remove_file(variant, REWARDS_FILE)
	variant_tables.remove_shard(variant, ITEM_INDEX, OUTPUT_SHARD)
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("nameSymbols", [])))


# ================
# add_rewards
# ================
def add_rewards(vsro_root, native, output, source_root=None):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("reward overlay must be separate from native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		variant_tables.refuse_changed_shard(variant, OUTPUT_SHARD, marker, prior.get("shardSha256"))
		if not build_env.switch(monsters.FLAG):
			if marker.exists():
				remove_owned(variant, prior)
				marker.unlink()
			return {"enabled": False}
		named = source_root or build_env.setting(monsters.SOURCE_ENV)
		if not named:
			return client_only_rewards(variant, marker, prior)
		return stage_rewards(variant, vsro_root, Path(named), marker, prior)


# ================
# client_only_rewards
#
# A client-only build (#3246): no database rewards exist to carry, so
# this step imports no items and writes no rewards file; the server
# keeps its native consumables while the file is absent
# (loot/cap110.go). What an export build owned here leaves with it, and
# the population check is the export path's own order.
# ================
def client_only_rewards(variant, marker, prior):
	population = population_codes(variant)
	if not population:
		raise ValueError("no installed Alexandria monster population to reward")
	remove_owned(variant, prior)
	summary = {"enabled": True, "format": "opensro-cap110-rewards-v1", "portOnly": True,
		"source": "client", "fixed": 0, "random": 0, "groups": 0,
		"monsters": sorted(population), "imported": 0, "nameSymbols": []}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
	return summary


# ================
# open_later_archives
#
# The later client's archives and their identities, open for stack.
# ================
def open_later_archives(stack, vsro_root):
	archives, identities = {}, {}
	for name in item_import.FOLDERS:
		handle = stack.enter_context(open(Path(vsro_root) / f"{name}.pk2", "rb"))
		data = stack.enter_context(mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ))
		archives[name] = (data, {item_import.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)})
		identities[name] = tables.sha256_of(data)
	return archives, identities


# ================
# merged_names
#
# The variant's name table with the later client's texts for converted
# merged in: (table bytes, authored descriptions absent, symbols added).
# ================
def merged_names(variant, read_later, converted):
	later_texts = [row for name in LATER_TEXT_TABLES for row in read_later.rows(name)]
	base_text = variant.read(variant_tables.text_path(NAME_TABLE))
	merged_text, missing_descriptions = items.merge_texts(base_text, later_texts, converted)
	known = {row[1] for row in characters.translation_rows(base_text) if len(row) > 1}
	added_names = sorted({row[1] for row in characters.translation_rows(merged_text) if len(row) > 1} - known)
	return merged_text, missing_descriptions, added_names


# ================
# stage_rewards
#
# The export path; see add_rewards.
# ================
def stage_rewards(variant, vsro_root, source_root, marker, prior):
	monsters.require_pinned_export(source_root)
	read_export = lambda name: json.loads((source_root / name).read_text(encoding="utf-8"))
	export_hashes = {name: sro_pk2.digest((source_root / name).read_bytes()) for name in (
		"vsro-assigned-fixed.json", "vsro-assigned-random.json", "vsro-assigned-groups.json")}
	population = population_codes(variant)
	if not population:
		raise ValueError("no installed Alexandria monster population to reward")
	rules = project_rewards(read_export("vsro-assigned-fixed.json"), read_export("vsro-assigned-random.json"),
		read_export("vsro-assigned-groups.json"), population)
	if not rules["Fixed"] and not rules["Random"]:
		raise ValueError("the installed monsters have no database rewards")
	with ExitStack() as stack:
		archives, identities = open_later_archives(stack, vsro_root)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		later_rows = item_import.read_item_tables(read_later)
		later = items.index_items(later_rows)
		native_items = items.index_items(item_import.read_item_tables(later_tables.Archive.game(variant.native)))
		native_codes = set(native_items)
		selected, waiting, absent = select_imports(reward_items(rules), later, native_items)
		rules, left_waiting = drop_waiting(rules, waiting | absent)
		if not rules["Fixed"] and not rules["Random"]:
			# Every rule waited: no rewards file, as a client-only build
			# writes none - the monsters keep their native drops.
			remove_owned(variant, prior)
			summary = {"enabled": True, "format": "opensro-cap110-rewards-v1", "portOnly": True,
				"source": "export", "fixed": 0, "random": 0, "groups": 0,
				"monsters": sorted(population), "imported": 0, "nameSymbols": [],
				"waiting": sorted(left_waiting), "absent": sorted(absent), "exportHashes": export_hashes}
			write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
			return summary
		converted = convert_rows(selected, occupied_identities(variant, later_rows),
			{code: entry["target"] for code, entry in prior.get("idMap", {}).items()})
		merged_text, missing_descriptions, added_names = merged_names(variant, read_later, converted)
		assets = item_import.copy_asset_closure(converted, variant, archives, worn=False)
	raw_shard = variant_tables.UTF16_MARK + characters.table_text(converted).encode("utf-16-le")
	variant.write(variant_tables.text_path(OUTPUT_SHARD), raw_shard)
	variant.write(variant_tables.text_path(NAME_TABLE), merged_text)
	variant_tables.list_shard(variant, ITEM_INDEX, OUTPUT_SHARD)
	variant.write(variant_tables.text_path(REWARDS_FILE), (json.dumps(rules) + "\n").encode("utf-8"))
	summary = {"enabled": True, "format": "opensro-cap110-rewards-v1", "portOnly": True,
		"fixed": len(rules["Fixed"]), "random": len(rules["Random"]), "groups": len(rules["Groups"]),
		"monsters": sorted({rule["Monster"] for rule in rules["Fixed"] + rules["Random"]}),
		"imported": len(converted), "alreadyNative": sorted(set(reward_items(rules)) & native_codes),
		"waiting": sorted(left_waiting), "absent": sorted(absent),
		"idMap": {row[items.CODENAME]: {"source": int(later[row[items.CODENAME]][items.IDENTITY]),
			"target": int(row[items.IDENTITY])} for row in converted},
		"nameSymbols": sorted(set(prior.get("nameSymbols", [])) | set(added_names)),
		"absentAuthoredDescriptions": missing_descriptions, "assets": assets,
		"laterArchiveHashes": identities, "shardSha256": sro_pk2.digest(raw_shard),
		"exportHashes": export_hashes}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode("utf-8"))
	return summary


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", required=True)
	parser.add_argument("--native-root", required=True)
	parser.add_argument("--output", required=True)
	parser.add_argument("--source-root",
		help=f"the monster database export (else {monsters.SOURCE_ENV}, else the client alone)")
	args = parser.parse_args()
	# Off, add_rewards only removes its owned outputs and reads no archive.
	if build_env.switch(monsters.FLAG):
		tables.require_vsro_pin(args.vsro_root, tuple(item_import.FOLDERS))
	summary = add_rewards(args.vsro_root, args.native_root, args.output, args.source_root)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("assets", "idMap")}, indent=2))
