"""
===========================================================================

magic_cube_import.py - the mall Magic Cube rows (port-only, issue #3906).

Port-only, not native. Off unless SRO_MAGIC_CUBE is "1", "on" or "true";
an unset or off build is byte-identical to today.

v1.150 has no Magic Cube. The later client's sixteen mall rows
(ITEM_PRE_MALL_MAGIC_CUBE_{WEAPON,ARMOR,ACCESSARY,SHIELD} and the _10 /
_20 / _30 sizes — the pinned v1.696 Media.pk2 names; OriDB's
ITEM_MALL_MAGIC_CUBE_* spelling is a different dump) are TID 3/2/3/1 with
Param9 capacity (10/20/30/50) and Param10 category filter (1 weapon /
2 armor / 4 accessory / 8 shield). This import stages exactly those rows
from the pinned v1.696 client (SRO_V1696_ROOT, v1696_archive_pins.json),
byte for byte except their identities: the later client's numeric ids are
its own, so each row takes a fresh identity above every published row,
remembered in the marker so a rebuild never moves an item. Icons come
with the rows (cap110 copy_asset_closure, as the Nasrun and reset-scroll
imports do). Names and descriptions come from the later client's text
tables (cap110_items.merge_texts).

A switch off removes exactly what the marker records: the shard, its
manifest line, the name rows it added, the later icon files and the
marker itself.

===========================================================================
"""
import json
from pathlib import PurePosixPath
from contextlib import ExitStack

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import later_world_import
from avatars import mall_avatar_import as avatars
from content import nasrun_import as nasrun
from core import published_ids
from content import later_tables
from content import variant_tables
from core.atomic_write import write_atomically
from core import build_env
from core import pin_file

FLAG = "SRO_MAGIC_CUBE"
MARKER = ".opensro-magic-cubes.json"
# The 190003 shard sits beside gears (190000), Nasrun (190001) and the
# honor goods (190002); one importer owns one shard file (a layer's off
# path unlinks its shard).
ITEM_SHARD = "itemdata_190003.txt"
NAME_TABLE = "textdataname.txt"
# The item index the shard is listed in.
ITEM_INDEX = "itemdata.txt"
CUBE_TYPE = ["3", "2", "3", "1"]
# Param9 (capacity) and Param10 (category filter) in the itemdata layout.
PARAM_CAPACITY = 134
PARAM_FILTER = 136
CAPACITIES = (10, 20, 30, 50)
# Filter bits the later client authors: one category per cube.
FILTER_WEAPON = 1
FILTER_ARMOR = 2
FILTER_ACCESSARY = 4
FILTER_SHIELD = 8
FILTERS = (FILTER_WEAPON, FILTER_ARMOR, FILTER_ACCESSARY, FILTER_SHIELD)

# (codename, capacity, filter), in the later client's display order:
# the four 50-slot cubes, then 10 / 20 / 30.
CUBES = (
	("ITEM_PRE_MALL_MAGIC_CUBE_WEAPON", 50, FILTER_WEAPON),
	("ITEM_PRE_MALL_MAGIC_CUBE_ARMOR", 50, FILTER_ARMOR),
	("ITEM_PRE_MALL_MAGIC_CUBE_ACCESSARY", 50, FILTER_ACCESSARY),
	("ITEM_PRE_MALL_MAGIC_CUBE_SHIELD", 50, FILTER_SHIELD),
	("ITEM_PRE_MALL_MAGIC_CUBE_WEAPON_10", 10, FILTER_WEAPON),
	("ITEM_PRE_MALL_MAGIC_CUBE_ARMOR_10", 10, FILTER_ARMOR),
	("ITEM_PRE_MALL_MAGIC_CUBE_ACCESSARY_10", 10, FILTER_ACCESSARY),
	("ITEM_PRE_MALL_MAGIC_CUBE_SHIELD_10", 10, FILTER_SHIELD),
	("ITEM_PRE_MALL_MAGIC_CUBE_WEAPON_20", 20, FILTER_WEAPON),
	("ITEM_PRE_MALL_MAGIC_CUBE_ARMOR_20", 20, FILTER_ARMOR),
	("ITEM_PRE_MALL_MAGIC_CUBE_ACCESSARY_20", 20, FILTER_ACCESSARY),
	("ITEM_PRE_MALL_MAGIC_CUBE_SHIELD_20", 20, FILTER_SHIELD),
	("ITEM_PRE_MALL_MAGIC_CUBE_WEAPON_30", 30, FILTER_WEAPON),
	("ITEM_PRE_MALL_MAGIC_CUBE_ARMOR_30", 30, FILTER_ARMOR),
	("ITEM_PRE_MALL_MAGIC_CUBE_ACCESSARY_30", 30, FILTER_ACCESSARY),
	("ITEM_PRE_MALL_MAGIC_CUBE_SHIELD_30", 30, FILTER_SHIELD),
)


# ================
# flag_enabled
#
# True only when SRO_MAGIC_CUBE names an on value; unset is native.
# ================
def flag_enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# resolve_cube_icon
#
# The itemdata icon cell. When the authored Premium\etc\..._50.ddj is
# absent from Media (the pinned archive only ships that glyph under
# icon/item/etc/), rewrite the cell to item\etc\... so copy_asset_closure
# finds it and the client draws the same path.
# ================
def resolve_cube_icon(icon, media_index):
	authored = icon.replace("/", "\\")
	lookup = shared.normalized_path("icon/" + authored.replace("\\", "/"))
	if lookup in media_index:
		return authored
	fallback = "item\\etc\\" + PurePosixPath(authored.replace("\\", "/")).name
	fallback_lookup = shared.normalized_path("icon/" + fallback.replace("\\", "/"))
	if fallback_lookup not in media_index:
		raise ValueError(f"Magic Cube icon missing: {authored} (also tried {fallback})")
	return fallback


# ================
# cube_codenames
# ================
def cube_codenames():
	return [code for code, _, _ in CUBES]


# ================
# select_cubes
#
# The sixteen admitted rows of the later item tables. A missing, miscast
# or mislabelled row refuses: a partial import would list cubes the game
# cannot use.
# ================
def select_cubes(later_rows):
	by_code = {}
	for row in later_rows:
		if len(row) > items.CODENAME and row[items.SERVICE] == "1":
			by_code.setdefault(row[items.CODENAME], row)
	selected = []
	for code, capacity, category in CUBES:
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"the later client has no Magic Cube {code}")
		if len(row) != items.ITEM_COLUMNS or row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] != CUBE_TYPE:
			raise ValueError(f"Magic Cube {code} is not a 3/2/3/1 row")
		if int(row[PARAM_CAPACITY]) != capacity:
			raise ValueError(f"Magic Cube {code} names capacity {row[PARAM_CAPACITY]}, want {capacity}")
		if int(row[PARAM_FILTER]) != category:
			raise ValueError(f"Magic Cube {code} names filter {row[PARAM_FILTER]}, want {category}")
		selected.append(row)
	return selected


# ================
# staged_cube
#
# One cube row under its kept identity. The 50-slot rows author
# Premium\etc\..._50.ddj, but the pinned Media only ships that glyph
# under icon/item/etc/ (premium/etc has 10/20/30 and the bare name, not
# _50).
# ================
def staged_cube(cube, allocated, media_index):
	row = list(cube)
	row[items.IDENTITY] = str(allocated[cube[items.CODENAME]])
	row[items.ICON] = resolve_cube_icon(row[items.ICON], media_index)
	return row


# ================
# remove_import
#
# The off path: the shard, its manifest line, the later icon files the
# marker records and the marker.
# ================
def remove_import(variant, prior, marker):
	variant_tables.remove_shard(variant, ITEM_INDEX, ITEM_SHARD)
	variant_tables.remove_later_assets(variant, prior.get("assets", []))
	marker.unlink(missing_ok=True)


# ================
# add_magic_cubes
#
# Stage the sixteen rows in their shard under marker-kept identities,
# with their icons and texts, or (switch off, or no later client) reap a
# previous import. The variant-side entry the Alexandria builder calls
# through variant_later_layers.
# ================
def add_magic_cubes(native, output, v1696_root=None):
	with later_world_import.open_variant("Magic Cube", native, output) as variant:
		return stage_magic_cubes(variant, v1696_root)


# ================
# stage_magic_cubes
# ================
def stage_magic_cubes(variant, v1696_root):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	# A rebuild, and the off path, start from the table without this
	# import's own name rows.
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	if not flag_enabled():
		remove_import(variant, prior, marker)
		return {"enabled": False}
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	codes = cube_codenames()
	shared.refuse_standing_items(variant, ITEM_SHARD, codes, "Magic Cube")
	name_path = variant_tables.text_path(NAME_TABLE)
	base_names = variant.read(name_path)
	with ExitStack() as stack:
		archives, identities = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		later_rows = [row for row in shared.read_item_tables(read_later)
			if len(row) == items.ITEM_COLUMNS and row[items.SERVICE] == "1"]
		occupied = published_ids.occupied_objects(variant, (ITEM_SHARD,))
		allocated = published_ids.allocate(published_ids.OBJECTS, occupied, codes, prior.get("items", {}))
		rows = [staged_cube(cube, allocated, index) for cube in select_cubes(later_rows)]
		later_texts = [row for name in nasrun.LATER_TEXT_TABLES for row in avatars.later_text_rows(read_later, name)]
		merged_names, absent_descriptions = items.merge_texts(base_names, later_texts, rows)
		assets = shared.copy_asset_closure(rows, variant, archives, worn=False)
	known = {row[1] for row in tables.table_rows(base_names) if len(row) > 1}
	added_texts = sorted({row[1] for row in tables.table_rows(merged_names) if len(row) > 1} - known)
	# A switch turned off since the last build leaves its later icons.
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)
	rows.sort(key=lambda row: int(row[items.IDENTITY]))
	variant.write(variant_tables.text_path(ITEM_SHARD), cap110.encode_rows(rows))
	variant.write(name_path, merged_names)
	variant_tables.list_shard_last(variant, ITEM_INDEX, ITEM_SHARD)
	summary = {
		"enabled": True, "format": "opensro-magic-cubes-v1", "portOnly": True, "source": "v1696",
		"laterArchiveHashes": identities,
		"items": {row[items.CODENAME]: int(row[items.IDENTITY]) for row in rows},
		"texts": added_texts, "absentDescriptions": absent_descriptions, "assets": assets,
		"limits": [
			"Deposit, withdraw, mall listing, sell and consignment refusals need SRO_MAGIC_CUBE on the server too.",
			"No drop or event reward is added; the rows arrive by mall purchase or GM grant alone.",
		],
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
