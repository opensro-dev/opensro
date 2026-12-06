"""
===========================================================================

cap110_quest_items.py - the Blue Berserk chains' quest items

Port-only, not native. The Alexandria chains of the Blue Berserk line (quests
QNO_SD_HW_002 to QNO_SD_HW_024, levels 105 and 110) hand out and collect 18
quest items (ITEM_QNO_SD_HW_*: fourteen ostracon items and four inscriptions)
that the native v1.150 item table lacks. This tool imports their rows from the
later (VSRO) client into an item shard of their own and merges their names.

The items are plain game data of the cap-110 expansion, so they follow the
item switch and the max level, not the quest switch: they are built when
SRO_CAP110_ITEMS is on and the max level reaches the Alexandria steps
(105 and up, #5013), whether or not the quests themselves are
(SRO_CAP110_QUESTS owns only the availability of the quests).
Off, the tool removes what a previous on build left, so a reused variant
cannot retain it.

A quest item is a type 3/3/9/0 row. Its model (drop_ch_quest.bsr) and icons
(E060411_EGG.ddj, scroll_return_01.ddj) are in the v1.150 tree, so no resource
is copied; a row whose resources are missing would be copied from the later
archives by the shared asset closure. Rows keep no later-client identity: each
takes a fresh one above every known identity, remembered in the marker so a
rebuild never moves an item. Nothing here adds a drop, a shop or a quest.

===========================================================================
"""
import argparse
from contextlib import ExitStack
import json
from pathlib import Path

from content import alexandria_npcs as characters
from variant import variant_gates
from cap110 import cap110_item_import as item_import
from cap110 import cap110_items as items
from cap110 import cap110_rewards as rewards
from vsro import import_vsro_alexandria as tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically

# The first Alexandria chain level these items serve (the Alexandria steps
# open at 105, cap110_quest_tables.py): they import once a character can
# reach it.
FIRST_CHAIN_LEVEL = 105
MARKER = ".opensro-cap110-quest-items.json"
OUTPUT_SHARD = "itemdata_110002.txt"
FORMAT = "opensro-cap110-quest-items-v1"
# The codename prefixes this tool imports, and the one item kind they share.
ITEM_PREFIXES = ("ITEM_QNO_SD_HW_",)
QUEST_ITEM_KIND = ("3", "3", "9", "0")


# ================
# enabled
#
# The item switch and the max level at the Alexandria band; the quest
# switch is not asked.
# ================
def enabled(env=None):
	return item_import.enabled(env) and variant_gates.max_level(env) >= FIRST_CHAIN_LEVEL


# ================
# select_quest_items
#
# The later client's rows of the quest items the native table lacks, in
# codename order. A native row wins. A row of another kind, or a link to an item
# the native table lacks, refuses rather than shipping a different item. An
# empty selection refuses too: the later client is expected to hold them.
# ================
def select_quest_items(later, native):
	selected = []
	for code in sorted(later):
		if not code.startswith(ITEM_PREFIXES) or code in native:
			continue
		row = later[code]
		if row[items.SERVICE] != "1":
			continue
		if tuple(row[items.TYPE_FIRST:items.TYPE_FOURTH + 1]) != QUEST_ITEM_KIND:
			raise ValueError("quest item is not a quest item kind: " + code)
		for column in range(items.PARAM_FIRST, items.PARAM_LAST, items.PARAM_STRIDE):
			link = row[column + 1]
			if link.startswith("ITEM_") and link not in native:
				raise ValueError(f"quest item links an item the native table lacks: {code} -> {link}")
		selected.append(row)
	if not selected:
		raise ValueError("the later client holds none of the Blue Berserk quest items")
	return selected


# ================
# remove_owned
# ================
def remove_owned(variant, prior):
	variant_tables.remove_shard(variant, rewards.ITEM_INDEX, OUTPUT_SHARD)
	variant_tables.strip_records(variant, rewards.NAME_TABLE, set(prior.get("nameSymbols", [])))


# ================
# add_quest_items
# ================
def add_quest_items(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if native == output or native in output.parents or output in native.parents:
		raise ValueError("quest item overlay must be separate from native extraction")
	marker = output / MARKER
	prior = json.loads(marker.read_text(encoding="utf-8")) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		variant_tables.refuse_changed_shard(variant, OUTPUT_SHARD, marker, prior.get("shardSha256"))
		if not enabled():
			if marker.exists():
				remove_owned(variant, prior)
				marker.unlink()
			return {"enabled": False}
		return stage_quest_items(variant, vsro_root, marker, prior)


# ================
# stage_quest_items
#
# The on path; see add_quest_items.
# ================
def stage_quest_items(variant, vsro_root, marker, prior):
	with ExitStack() as stack:
		archives, identities = rewards.open_later_archives(stack, vsro_root)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		later_rows = item_import.read_item_tables(read_later)
		later = items.index_items(later_rows)
		native_items = items.index_items(item_import.read_item_tables(later_tables.Archive.game(variant.native)))
		selected = select_quest_items(later, native_items)
		converted = rewards.convert_rows(selected, rewards.occupied_identities(variant, later_rows, OUTPUT_SHARD),
			{code: entry["target"] for code, entry in prior.get("idMap", {}).items()})
		merged_text, missing_descriptions, added_names = rewards.merged_names(variant, read_later, converted)
		assets = item_import.copy_asset_closure(converted, variant, archives, worn=False)
	raw_shard = variant_tables.UTF16_MARK + characters.table_text(converted).encode("utf-16-le")
	variant.write(variant_tables.text_path(OUTPUT_SHARD), raw_shard)
	variant.write(variant_tables.text_path(rewards.NAME_TABLE), merged_text)
	variant_tables.list_shard(variant, rewards.ITEM_INDEX, OUTPUT_SHARD)
	summary = {"enabled": True, "format": FORMAT, "portOnly": True,
		"imported": len(converted), "codenames": [row[items.CODENAME] for row in converted],
		"idMap": {row[items.CODENAME]: {"source": int(later[row[items.CODENAME]][items.IDENTITY]),
			"target": int(row[items.IDENTITY])} for row in converted},
		"nameSymbols": sorted(set(prior.get("nameSymbols", [])) | set(added_names)),
		"absentAuthoredDescriptions": missing_descriptions, "assets": assets,
		"laterArchiveHashes": identities, "shardSha256": sro_pk2.digest(raw_shard)}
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
	args = parser.parse_args()
	# Off, add_quest_items only removes its owned outputs and reads no archive.
	if enabled():
		tables.require_vsro_pin(args.vsro_root, tuple(item_import.FOLDERS))
	summary = add_quest_items(args.vsro_root, args.native_root, args.output)
	print(json.dumps({key: value for key, value in summary.items() if key not in ("assets", "idMap")}, indent=2))
