"""
===========================================================================

gears_stone_import.py - the later client's gears magic stones (port-only).

Port-only, not native. On unless SRO_MALL_CATEGORIES is "0", "off" or
"false" (the same switch the server's mall layout reads, standing by
default since #3916; an off build is byte-identical to the shipped data).

The Item Mall no longer lists the sixteen kinds of leveled magic
stone, ITEM_ETC_ARCHEMY_LEVEL_MAGICSTONE_<kind>_<degree> at
degrees 1-7 (112 rows). v1.150 has no such rows, but the stones need
nothing new to work: each is a native magic stone (type 3/3/11/1)
whose Descriptions[0] names a shipped magicoption (MATTR_STR and its
kin, degrees 1-12 on the shipped table) at its degree, so the native
alchemy stone path (alchemy Stone) admits them unchanged once the
rows stand in itemdata. This import stages exactly those rows from
the pinned v1.696 client (SRO_V1696_ROOT, v1696_archive_pins.json),
byte for byte except their identities: the later client's numeric
ids are its own, so each row takes a fresh identity above every
published row, remembered in the marker so a rebuild never moves an
item. The import keeps these rows so stones already bought stay
valid in alchemy. The owner dropped their mall listing on 2026-11-28
(#3257): the v1.696 client has no shop or package row selling them.

A switch off removes exactly what the marker records: the shard, its
manifest line, the name rows it added and the marker itself. Each
stone's SN_/SD_ symbols come from the later client's text tables into
textdataname.txt (cap110_items.merge_texts, the Nasrun import's path):
no other merge stages them, and the variant's item-name check refuses
an item without a title. A missing name refuses; a missing description
is reported in the marker.

===========================================================================
"""
import json
import mmap

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from core import published_ids
from vsro import import_vsro_alexandria as tables
from content import later_world_import
from avatars import mall_avatar_import as avatars
from content import nasrun_import as nasrun
from content import later_tables
from content import variant_tables
from core.atomic_write import write_atomically
from core import build_env
from core import pin_file

FLAG = "SRO_MALL_CATEGORIES"
MARKER = ".opensro-gears-stones.json"
ITEM_SHARD = "itemdata_190000.txt"
NAME_TABLE = "textdataname.txt"
# The item index the shard is listed in.
ITEM_INDEX = "itemdata.txt"

# KINDS and DEGREES own the imported rows' option kinds and degree
# span; the alchemy path serves them even though the mall no longer lists them.
KINDS = (
	"STR", "INT", "HP", "MP", "HR", "DUR", "ER", "SOLID",
	"BURN", "POISON", "FROSTBITE", "ZOMBIE", "ESHOCK",
	"EVADE_BLOCK", "EVADE_CRITICAL", "LUCK",
)
DEGREES = tuple(range(1, 8))
PREFIX = "ITEM_ETC_ARCHEMY_LEVEL_MAGICSTONE_"
ITEM_COLUMNS = 160

# The rows' stone family: the two magic-stone types the native
# alchemy path admits (3/3/11/1 and 3/3/11/7; the solid kind rides 7).
STONE_TYPES = (["3", "3", "11", "1"], ["3", "3", "11", "7"])


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""Whether the stones stand: SRO_MALL_CATEGORIES, on unless it names
	an off value; unset follows the registry default (on, #3916)."""
	return build_env.switch(FLAG, env)


# ================
# stone_codenames
#
# The 112 admitted codenames, in kind then degree order.
# ================
def stone_codenames():
	return [f"{PREFIX}{kind}_{degree:02d}" for kind in KINDS for degree in DEGREES]


# ================
# is_gears_stone
#
# True for a gears magic stone's codename, whatever its kind or
# degree. The owner's 2026-11-28 decision (#4836) keeps every one of
# them out of the silk mall: a stat stone for silk is pay to win, and
# the native tablets and alchemy craft them. later_mall_goods asks
# here, so the one prefix stays this module's.
# ================
def is_gears_stone(code):
	return code.startswith(PREFIX)


# ================
# select_stones
#
# The admitted rows of the later item tables: exactly the 112 gears
# stones, each a magic-stone row naming its kind's option at its
# degree. A missing, miscast or mislabelled row refuses: a partial
# import would leave owned stones without the row that makes them
# usable.
# ================
def select_stones(later_rows):
	by_code = {}
	for row in later_rows:
		if len(row) > 2 and row[0] == "1":
			by_code.setdefault(row[2], row)
	selected = []
	for code in stone_codenames():
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"the later client has no gears stone {code}")
		if len(row) != ITEM_COLUMNS or row[9:13] not in STONE_TYPES:
			raise ValueError(f"gears stone {code} is not a magic-stone row")
		kind, _, degree = code[len(PREFIX):].rpartition("_")
		if int(row[118]) != int(degree):
			raise ValueError(f"gears stone {code} names degree {row[118]}, want {degree}")
		if not row[119].startswith("MATTR_"):
			raise ValueError(f"gears stone {code} names no magic option ({row[119]!r})")
		selected.append(row)
	return selected


# ================
# add_stones
#
# The item pass: stage the 112 rows in their shard under marker-kept
# identities, or (switch off, or no later client) reap a previous
# import. The variant-side entry the Alexandria builder calls.
# ================
def add_stones(native, output, v1696_root=None):
	with later_world_import.open_variant("gears stone", native, output) as variant:
		return stage_stones(variant, v1696_root)


# ================
# stage_stones
# ================
def stage_stones(variant, v1696_root):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	# A rebuild, and the off path, start from the table without this
	# import's own name rows.
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	if not flag_enabled():
		variant_tables.remove_shard(variant, ITEM_INDEX, ITEM_SHARD)
		marker.unlink(missing_ok=True)
		return {"enabled": False}
	v1696_root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, v1696_root, ("Media",))
	with open(v1696_root / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		read = later_tables.Archive.media(media, tables.archive_index(media))
		later_rows = read.rows(ITEM_INDEX)
		later_texts = [row for name in nasrun.LATER_TEXT_TABLES for row in avatars.later_text_rows(read, name)]
	stones = select_stones(later_rows)
	stone_codes = {stone[2] for stone in stones}
	shared.refuse_standing_items(variant, ITEM_SHARD, stone_codes, "gears stone")
	# Identities stand above every object row of the tree, items and
	# characters alike: the stones once took the fox pets' ids (#3994).
	occupied = published_ids.occupied_objects(variant, (ITEM_SHARD,))
	allocated = published_ids.allocate(published_ids.OBJECTS, occupied, [stone[2] for stone in stones], prior.get("items", {}))
	rows = sorted(([stone[0], str(allocated[stone[2]]), *stone[2:]] for stone in stones), key=lambda row: int(row[1]))
	name_path = variant_tables.text_path(NAME_TABLE)
	base_names = variant.read(name_path)
	merged_names, absent_descriptions = items.merge_texts(base_names, later_texts, rows)
	known = {row[1] for row in tables.table_rows(base_names) if len(row) > 1}
	added_texts = sorted({row[1] for row in tables.table_rows(merged_names) if len(row) > 1} - known)
	variant.write(variant_tables.text_path(ITEM_SHARD), cap110.encode_rows(rows))
	variant.write(name_path, merged_names)
	variant_tables.list_shard_last(variant, ITEM_INDEX, ITEM_SHARD)
	summary = {"enabled": True, "format": "opensro-gears-stones-v1", "portOnly": True,
		"items": {row[2]: int(row[1]) for row in rows}, "degrees": list(DEGREES),
		"kinds": list(KINDS), "source": "v1696",
		"texts": added_texts, "absentDescriptions": absent_descriptions,
		"limits": [
			"Not listed in the Item Mall (dropped 2026-11-28, #3257); the rows stay so stones already bought stay valid.",
			"No drop or event reward is added; new stones arrive by GM grant alone.",
		]}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
