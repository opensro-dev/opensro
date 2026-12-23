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
from contextlib import ExitStack
from pathlib import Path

from content import alexandria_npcs as characters
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from content import god_import
from vsro import import_vsro_alexandria as tables
from content import later_tables
from content import later_world_import
from avatars import mall_avatar_import as avatars
from core import published_ids
from content import later_items_import as item_assets
from content import variant_tables
from core.atomic_write import write_atomically
from core.sro_paths import SCRIPTS_DATA
from core import build_env

FLAG = "SRO_FORGOTTEN_WORLD_ENTRY"
COOLDOWN_FLAG = "SRO_FORGOTTEN_WORLD_COOLDOWN_MINUTES"
# The Hole rows' COOLTIME column and its native length in milliseconds
# (claim 4.2): the pinned rows carry 300 minutes.
COOLTIME_COLUMN = 136
NATIVE_COOLTIME_MS = 300 * 60 * 1000
# The bounds of a named re-entry length (#5690): whole minutes from one
# to the native 300.
MIN_COOLDOWN_MINUTES = 1
MAX_COOLDOWN_MINUTES = 300
MARKER = ".opensro-temple-entry.json"
# The 380000 band, after the Battle Arena's 360000 and the temple
# triggers' 370000: one importer owns one shard file
# (test_later_shard_bands.py). The arena took 360000 on main while
# this entry layer was in flight, so the entry layer moves.
CHARACTER_SHARD = "characterdata_380000.txt"
SKILL_SHARD = "skilldata_380000.txt"
ITEM_SHARD = "itemdata_380000.txt"
REWARDS_FILE = "temple-entry-rewards.txt"
# The tables and files the import lays.
ITEM_INDEX = "itemdata.txt"
NAME_TABLE = "textdataname.txt"
UI_TABLE = "textuisystem.txt"
TACTICS_FILE = "temple-entry-tactics.txt"
SOURCE = SCRIPTS_DATA / "temple-entry-source.json"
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
	root_env=build_env.VSRO_ROOT_ENV, character_shard=CHARACTER_SHARD, skill_shard=SKILL_SHARD,
	marker=MARKER, pin_file=tables.PIN_FILE, population_files=(),
	pin_sentence="Entry content uses the pinned v1.188 client.", region_label="Forgotten World entry")


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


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
		if row[133] != "INS_QUEST_TELEPORT" or int(row[COOLTIME_COLUMN]) != NATIVE_COOLTIME_MS or row[137] != "COOLTIME:0x00000071":
			raise ValueError("Hole parameters disagree with claim 4.2: " + code)
		selected.append(row)
	return selected


# ================
# cooldown_ms
#
# The COOLTIME the staged Hole rows carry (#5690): the setting's whole
# minutes while it names one in range, the native length otherwise.
# The keeper reads the same setting on the server
# (temple.EntryCooldownMs), so the client's reuse clock, the server's
# item gate and the keeper keep one length.
# ================
def cooldown_ms(env=None):
	try:
		minutes = int(build_env.setting(COOLDOWN_FLAG, env))
	except ValueError:
		return NATIVE_COOLTIME_MS
	if not MIN_COOLDOWN_MINUTES <= minutes <= MAX_COOLDOWN_MINUTES:
		return NATIVE_COOLTIME_MS
	return minutes * 60 * 1000


# ================
# remove_items
# ================
def remove_items(variant, prior):
	variant_tables.remove_shard(variant, ITEM_INDEX, ITEM_SHARD)
	variant_tables.remove_file(variant, REWARDS_FILE)
	variant_tables.remove_file(variant, TACTICS_FILE)
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	variant_tables.strip_records(variant, UI_TABLE, set(prior.get("uiTexts", [])))
	variant_tables.remove_later_assets(variant, prior.get("assets", []))


# ================
# stage_holes
# ================
def stage_holes(read, archives, variant, prior, env):
	rows = select_holes(shared.read_item_tables(read))
	shared.refuse_standing_items(variant, ITEM_SHARD, HOLES, "Dimension Hole")
	occupied = published_ids.occupied_objects(variant, (ITEM_SHARD,))
	allocated = published_ids.allocate(published_ids.OBJECTS, occupied, HOLES, prior.get("items", {}))
	cooltime = str(cooldown_ms(env))
	staged = []
	for source in rows:
		row = list(source)
		row[items.IDENTITY] = str(allocated[row[items.CODENAME]])
		row[items.PLACEHOLDER_NAME] = items.UNUSED
		row[COOLTIME_COLUMN] = cooltime
		staged.append(row)
	texts = [row for name in item_assets.LATER_TEXT_TABLES for row in avatars.later_text_rows(read, name)]
	name_path = variant_tables.text_path(NAME_TABLE)
	base = variant.read(name_path)
	merged, absent = items.merge_texts(base, texts, staged)
	known = {row[1] for row in tables.table_rows(base) if len(row) > 1}
	added = sorted({row[1] for row in tables.table_rows(merged) if len(row) > 1} - known)
	assets = shared.copy_asset_closure(staged, variant, archives, worn=False)
	variant.write(variant_tables.text_path(ITEM_SHARD), cap110.encode_rows(staged))
	variant.write(name_path, merged)
	ui_path = variant_tables.text_path(UI_TABLE)
	ui, ui_added = items.merge_ui_texts(variant.read(ui_path), read.rows(UI_TABLE), UI_SYMBOLS)
	if not UI_SYMBOLS.issubset({row[1] for row in tables.table_rows(ui) if len(row) > 1}):
		raise ValueError("missing Dimension Hole instance-refusal text")
	variant.write(ui_path, ui)
	variant_tables.list_shard(variant, ITEM_INDEX, ITEM_SHARD)
	return {"items": allocated, "texts": added, "uiTexts": ui_added, "absentDescriptions": absent, "assets": assets}


# ================
# add_temple_entry
# ================
def add_temple_entry(vsro_root, native, output, env=None):
	with later_world_import.open_variant(SPEC.label, native, output) as variant:
		return stage_temple_entry(vsro_root, variant, env)


# ================
# stage_temple_entry
# ================
def stage_temple_entry(vsro_root, variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	if not enabled(env):
		remove_items(variant, prior)
		later_world_import.reap_monsters(SPEC, variant, prior)
		return {"enabled": False}
	god_import.require_entry_pairing(env)
	if not vsro_root:
		raise ValueError(f"{FLAG} requires the pinned VSRO client")
	tables.require_vsro_pin(Path(vsro_root), tuple(shared.FOLDERS))
	# Rebuild texts from the preceding layers, retaining marker-owned ids.
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	variant_tables.strip_records(variant, UI_TABLE, set(prior.get("uiTexts", [])))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, vsro_root, avatars.VSRO_SOURCE)
		media, index = archives["Media"]
		read = later_tables.Archive.media(media, index)
		refs = select_kinds(later_tables.characters(read))
		staged = later_world_import.stage_kinds("Forgotten World pillars", read, refs, variant, prior,
			CHARACTER_SHARD, SKILL_SHARD, lambda code: code in KINDS)
		holes = stage_holes(read, archives, variant, prior, env)
		# Models join the same resource closure as ordinary later monsters.
		model_assets = shared.copy_resource_closure(
			shared.character_model_seeds(refs.values(), characters.MODEL_COLUMN),
			variant, archives, posture=shared.WALK_EVERYTHING)
	evidence = json.loads(SOURCE.read_text(encoding="utf-8"))
	rewards = {"Version": 1, "Fixed": evidence["fixed"], "Random": [], "Groups": {}}
	variant.write(variant_tables.text_path(REWARDS_FILE), (json.dumps(rewards) + "\n").encode())
	variant.write(variant_tables.text_path(TACTICS_FILE), (json.dumps(evidence["tactics"]) + "\n").encode())
	summary = {"enabled": True, **staged, **holes, "assets": holes["assets"] + model_assets,
		"archiveHashes": hashes, "sourceSHA256": evidence["sourceSHA256"]}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary

