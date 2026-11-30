"""
===========================================================================

temple_entry_import.py - the v1.188 Forgotten World entry content

SRO_FORGOTTEN_WORLD_ENTRY (requires SRO_CAP110_TEMPLE) stages 21 pillar kinds,
seven summon skills and 22 Holes from the pinned VSRO client. No nests.
The existing asset closure publishes the models, names, descriptions and
icons to both catalogues. The marker owns all removals on a reused tree.
Native values: forgotten-world-entry-v1188.md claims 2-4, 0x596e9b/0x4a08e0.

===========================================================================
"""
import json
import os
from contextlib import ExitStack
from pathlib import Path

import alexandria_npcs as characters
import cap110_item_import as shared
import cap110_items as items
import cap110_monsters as cap110
import god_import
import import_vsro_alexandria as tables
import later_tables
import later_world_import
import mall_avatar_import as avatars
import nasrun_import as nasrun
import published_ids
import sro_pk2
import later_items_import as item_assets
from prepare_client_resources import write_atomically
from sro_paths import trees_overlap

FLAG = "SRO_FORGOTTEN_WORLD_ENTRY"
MARKER = ".opensro-temple-entry.json"
# The 380000 band, after the Battle Arena's 360000 and the temple
# triggers' 370000: one importer owns one shard file
# (test_later_shard_bands.py). The arena took 360000 on main while
# this entry layer was in flight, so the entry layer moves.
CHARACTER_SHARD = "characterdata_380000.txt"
SKILL_SHARD = "skilldata_380000.txt"
ITEM_SHARD = "itemdata_380000.txt"
REWARDS_FILE = "temple-entry-rewards.txt"
TEXT_ROOT = later_world_import.TEXT_ROOT
SOURCE = Path(__file__).with_name("data") / "temple-entry-source.json"
SUMMON_TAG = 0x73736f75
SUMMON_SLOTS = 9
HOLE_TYPE = ["3", "3", "12", "7"]
# The later client's own text for the Hole's instance-world refusal (result
# word 0x1C37, which arrives with the party recall slice).
UI_SYMBOLS = {"UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_TOWN"}
BANDS = (("TOGUI", "35_50", 2), ("TOGUI", "51_60", 2), ("TOGUI", "61_70", 2),
	("FLAME", "71_80", 4), ("FLAME", "81_90", 4), ("WRECK", "91_100", 4), ("WRECK", "100_110", 4))
KINDS = tuple(f"MOB_GOD_PILLAR_{family}_{band}" for family, band, _ in BANDS) + tuple(
	f"MOB_GOD_PILLAR_{family}_{band}" for family in ("ENVY", "ENVY_DROP") for _, band, _ in BANDS)
HOLES = tuple(f"ITEM_ETC_TELEPORT_HOLE_{family}_{band}_LEVEL_{grade}"
	for family, band, grades in BANDS for grade in range(1, grades + 1))
SPEC = later_world_import.WorldImport(label="Forgotten World entry", flag=FLAG,
	root_env=tables.ROOT_ENV, character_shard=CHARACTER_SHARD, skill_shard=SKILL_SHARD,
	marker=MARKER, pin_file=tables.PIN_FILE, population_files=(),
	pin_sentence="Entry content uses the pinned v1.188 client.", region_label="Forgotten World entry")


# ================
# enabled
# ================
def enabled(env=os.environ):
	return env.get(FLAG, "").strip().lower() in tables.FLAG_ON


# ================
# select_kinds
# ================
def select_kinds(later):
	refs = {}
	for code in KINDS:
		row = later.get(code)
		if row is None or not 36034 <= int(row[1]) <= 36054:
			raise ValueError("missing v1.188 pillar row: " + code)
		refs[code] = characters.convert_character(row)
	return refs


# ================
# select_holes
# ================
def select_holes(rows):
	by_code = {row[items.CODENAME]: row for row in rows if row[items.SERVICE] == "1"}
	selected = []
	for code in HOLES:
		row = by_code.get(code)
		if row is None or not 35883 <= int(row[1]) <= 35904 or row[9:13] != HOLE_TYPE:
			raise ValueError("missing v1.188 Hole row: " + code)
		if row[133] != "INS_QUEST_TELEPORT" or int(row[136]) != 18000000 or row[137] != "COOLTIME:0x00000071":
			raise ValueError("Hole parameters disagree with claim 4.2: " + code)
		selected.append(row)
	return selected


# ================
# remap_summons
#
# stage_kinds renumbers objects. ssou operands must follow the same map;
# only nine four-word records following the tag are references (claim 2.2).
# ================
def remap_summons(rows, identities):
	for row in rows:
		for at in range(69, len(row)):
			if row[at] != str(SUMMON_TAG):
				continue
			if len(row) < at + 1 + SUMMON_SLOTS * 4:
				raise ValueError("truncated pillar summon")
			for slot in range(SUMMON_SLOTS):
				column = at + 1 + slot * 4
				identity = int(row[column])
				if identity:
					if identity not in identities:
						raise ValueError("pillar summons an unimported reference")
					row[column] = str(identities[identity])
			break


# ================
# remove_items
# ================
def remove_items(output, prior):
	text_root = output / TEXT_ROOT
	(text_root / ITEM_SHARD).unlink(missing_ok=True)
	(text_root / REWARDS_FILE).unlink(missing_ok=True)
	(text_root / "temple-entry-tactics.txt").unlink(missing_ok=True)
	cap110.unlist_shard(text_root, "itemdata.txt", ITEM_SHARD)
	nasrun.strip_texts(text_root / "textdataname.txt", set(prior.get("texts", [])))
	nasrun.strip_texts(text_root / "textuisystem.txt", set(prior.get("uiTexts", [])))
	item_assets.remove_assets(output, prior.get("assets", []))


# ================
# stage_holes
# ================
def stage_holes(read, archives, native, output, prior):
	text_root = output / TEXT_ROOT
	rows = select_holes(shared.read_item_tables(read))
	shared.refuse_standing_items(text_root, ITEM_SHARD, HOLES, "Dimension Hole")
	occupied = published_ids.occupied_objects(text_root, (ITEM_SHARD,))
	allocated = published_ids.allocate(published_ids.OBJECTS, occupied, HOLES, prior.get("items", {}))
	staged = []
	for source in rows:
		row = list(source)
		row[items.IDENTITY] = str(allocated[row[items.CODENAME]])
		row[items.PLACEHOLDER_NAME] = items.UNUSED
		staged.append(row)
	texts = [row for name in item_assets.LATER_TEXT_TABLES for row in avatars.later_text_rows(read, name)]
	name_path = text_root / "textdataname.txt"
	base = name_path.read_bytes()
	merged, absent = items.merge_texts(base, texts, staged)
	known = {row[1] for row in tables.table_rows(base) if len(row) > 1}
	added = sorted({row[1] for row in tables.table_rows(merged) if len(row) > 1} - known)
	assets = shared.copy_asset_closure(staged, native, output, archives, worn=False)
	write_atomically(text_root / ITEM_SHARD, cap110.encode_rows(staged))
	write_atomically(name_path, merged)
	ui_path = text_root / "textuisystem.txt"
	ui_base = ui_path.read_bytes() if ui_path.exists() else (native / TEXT_ROOT / "textuisystem.txt").read_bytes()
	ui, ui_added = items.merge_ui_texts(ui_base, read.rows("textuisystem.txt"), UI_SYMBOLS)
	if not UI_SYMBOLS.issubset({row[1] for row in tables.table_rows(ui) if len(row) > 1}):
		raise ValueError("missing Dimension Hole instance-refusal text")
	write_atomically(ui_path, ui)
	cap110.list_shard(text_root, "itemdata.txt", ITEM_SHARD)
	return {"items": allocated, "texts": added, "uiTexts": ui_added, "absentDescriptions": absent, "assets": assets}


# ================
# add_temple_entry
# ================
def add_temple_entry(vsro_root, native, output, env=os.environ):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("Forgotten World entry output must be separate from native extraction")
	marker = output / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	text_root = output / TEXT_ROOT
	if not enabled(env):
		remove_items(output, prior)
		later_world_import.reap_monsters(SPEC, output, prior)
		return {"enabled": False}
	if env.get(god_import.TEMPLE_FLAG, "").strip().lower() not in tables.FLAG_ON:
		raise ValueError(f"{FLAG} requires {god_import.TEMPLE_FLAG}")
	if not vsro_root:
		raise ValueError(f"{FLAG} requires the pinned VSRO client")
	tables.require_vsro_pin(Path(vsro_root), tuple(shared.FOLDERS))
	# Rebuild texts from the preceding layers, retaining marker-owned ids.
	nasrun.strip_texts(text_root / "textdataname.txt", set(prior.get("texts", [])))
	nasrun.strip_texts(text_root / "textuisystem.txt", set(prior.get("uiTexts", [])))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, vsro_root, avatars.VSRO_SOURCE)
		media, index = archives["Media"]
		read = later_tables.Archive.media(media, index)
		refs = select_kinds(later_tables.characters(read))
		source_ids = {code: int(row[1]) for code, row in refs.items()}
		staged = later_world_import.stage_kinds("Forgotten World pillars", read, refs, text_root, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in KINDS)
		skills = tables.table_rows((text_root / SKILL_SHARD).read_bytes())
		remap_summons(skills, {source_ids[code]: int(row[1]) for code, row in refs.items()})
		write_atomically(text_root / SKILL_SHARD, cap110.encode_rows(skills))
		holes = stage_holes(read, archives, native, output, prior)
		# Models join the same resource closure as ordinary later monsters.
		model_assets = shared.copy_resource_closure(
			{("Data", shared.normalized_path(row[characters.MODEL_COLUMN])) for row in refs.values()},
			native, output, archives, posture=shared.WALK_EVERYTHING)

	evidence = json.loads(SOURCE.read_text(encoding="utf-8"))
	rewards = {"Version": 1, "Fixed": evidence["fixed"], "Random": [], "Groups": {}}
	write_atomically(text_root / REWARDS_FILE, (json.dumps(rewards) + "\n").encode())
	write_atomically(text_root / "temple-entry-tactics.txt", (json.dumps(evidence["tactics"]) + "\n").encode())
	summary = {"enabled": True, **staged, **holes, "assets": holes["assets"] + model_assets,
		"archiveHashes": hashes, "sourceSHA256": evidence["sourceSHA256"]}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
