"""
===========================================================================

siege_dungeon_import.py - the Cave of Discipline's map (region 0x8011)

PORT-ONLY, NOT NATIVE. Off unless SRO_SIEGE_DUNGEON is "1", "on" or
"true", the switch the server reads (game/world/siegedungeon). v1.150 has
no Cave of Discipline: the later server's world 61 (INS_SIEGE_DUNGEON)
opens its fortress holder an instance whose region is 32785 (0x8011,
dungeon 17), and v1.150 ships no map for that region, so a build that
did not import one has no cave to open.

The map is the v1.696 client's Data.pk2 files, staged into the variant:

	Data/dungeon/wchina/fortress_dungeon.dof  the ground (JMXVDOF 0101,
	                                          its embedded general region
	                                          id is 0x8011), the file the
	                                          later dungeoninfo.txt binds
	                                          to dungeon index 17.
	Data/navmesh/ainavdata_32785.dat          the region's AINavData.
	dungeonInfo.mjs's own row (dungeon 17 -> the DOF) joins the table
	                                          while the DOF stands in
	                                          the tree.

The DOF's blocks are the Dunhwang cave's clone folder
(res/dun/wchina/donhwang_cv_clone/floor_1/*.bsr): twelve of the
thirteen ride the v1.150 tree already, and the entrance room
(entroom_fortress.bsr) is a v1.696 file only, so the block list is a
seed of the shared resource closure walk that lays its meshes,
materials and lightmaps. The walk writes only files the tree lacks; the
marker records what it laid, and off removes exactly those. The nine
tiles of the floor's minimap ride the same walk, and the region's code and
area name join regioncode.txt and textzonename.txt.

The Go server's counterpart is internal/game/world/siegedungeon: the
same region and the switch, kept in step by a test on each side.

===========================================================================
"""
import json
from contextlib import ExitStack

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_monsters as cap110
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env
from core import pin_file
from core.atomic_write import write_atomically

FLAG = "SRO_SIEGE_DUNGEON"
LABEL = "Cave of Discipline map"
MARKER = ".opensro-siege-dungeon.json"
FORMAT = "opensro-siege-dungeon-v1"

# The dungeon's region (the later client's dungeoninfo.txt row 17, its
# DOF's embedded general region id, and siegedungeon.Region).
REGION_ID = 32785
# The dungeoninfo index the region's low 15 bits name.
DUNGEON_ID = REGION_ID & 0x7FFF

# The later Data.pk2 names (the archive index's folded keys).
DOF_ARCHIVE = "dungeon/wchina/fortress_dungeon.dof"
NAV_ARCHIVE = f"navmesh/ainavdata_{REGION_ID}.dat"

# The DOF's blocks, as its block section names them (JMXVDOF 0101). The
# entrance room ships only in the v1.696 archive; the rest are the
# Dunhwang cave's clone blocks the v1.150 tree holds.
BLOCK_SEEDS = (
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_01.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_02.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_03.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_04.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_05.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_06.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_07.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_08.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passage01_09.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/room101.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/room102.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/passent01.bsr",
	"res/dun/wchina/donhwang_cv_clone/floor_1/entroom_fortress.bsr",
)

# The nine minimap tiles of the DOF's one floor (FORT_DUNGEON01), which the
# minimap build finds by that name.
MINIMAP_PREFIX = "minimap_d/fort_dungeon/fort_dungeon01_"

# The ground and the navmesh are seeds of the walk too: it lays them (the
# v1.150 tree lacks both), and it refuses none of the closure's own gaps -
# the file list is the archives' own answer, recorded in the marker.
SEEDS = frozenset({("Data", DOF_ARCHIVE), ("Data", NAV_ARCHIVE)}
	| {("Data", path) for path in BLOCK_SEEDS})


# ================
# siege_dungeon_enabled
# ================
def siege_dungeon_enabled(env=None):
	"""True when SRO_SIEGE_DUNGEON is on for this build."""
	return build_env.switch(FLAG, env)


# ================
# add_siege_dungeon
#
# The variant layer's entry point (variant_later_layers.py).
# ================
def add_siege_dungeon(native, out, env=None):
	with later_world_import.open_variant(LABEL, native, out) as variant:
		return stage_siege_dungeon(variant, env)


# ================
# stage_siege_dungeon
#
# Off: the marker's files leave. On: the closure walk lays the map and
# its blocks' resources, a file the previous build laid and this one no
# longer names goes, and the marker records the walk. The two source
# files are checked in the archive index first: a missing DOF or navmesh
# would otherwise be a recorded gap, and the dungeon would open on
# nothing.
# ================
def stage_siege_dungeon(variant, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	# On too: the merge names only the rows it adds, so a rebuild over its own
	# rows would record none and a later off would leave them.
	drop_names(variant, prior)
	if not siege_dungeon_enabled(env):
		variant_tables.remove_later_assets(variant, prior.get("assets", []))
		marker.unlink(missing_ok=True)
		return {"enabled": False, "region": REGION_ID}
	root = build_env.v1696_input_root(env)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	with ExitStack() as stack:
		archives, hashes = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		require_source_files(archives["Data"][1])
		tiles = {("Media", name) for name in archives["Media"][1] if name.startswith(MINIMAP_PREFIX)}
		assets = shared.copy_resource_closure(SEEDS | tiles, variant, archives, posture=shared.WALK_EVERYTHING)
		prefixes = add_names(variant, later_tables.Archive.media(*archives["Media"]))
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)
	summary = {"enabled": True, "format": FORMAT, "region": REGION_ID, "dungeon": DUNGEON_ID,
		"source": "v1696", "archiveHashes": hashes, "namePrefixes": prefixes, "assets": assets}
	write_atomically(marker, (json.dumps(summary, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	return summary


# ================
# add_names
#
# The region's code and its area name, for the minimap's caption. Returns
# the code prefixes the name rows were found by, which drop_names needs.
# ================
def add_names(variant, read):
	tables = later_world_import.REGION_TABLES
	current = {name: variant.read(variant_tables.text_path(name)) for name in tables}
	merged, _summary, prefixes = later_world_import.merge_region_tables_record(current, read.snapshot(tables), {REGION_ID})
	for name, content in merged.items():
		variant.write(variant_tables.text_path(name), content)
	return sorted(prefixes)


# ================
# drop_names
# ================
def drop_names(variant, prior):
	if "namePrefixes" not in prior:
		return
	ids = {str(REGION_ID)}
	later_world_import.restore_region_codes(variant, ids)
	later_world_import.strip_zone_names(variant, ids, tuple(prior["namePrefixes"]))


# ================
# require_source_files
#
# The two Data.pk2 files the map is: a source that does not hold one is
# a break, refused by name.
# ================
def require_source_files(data_index):
	for name in (DOF_ARCHIVE, NAV_ARCHIVE):
		if name not in data_index:
			raise ValueError(f"v1.696 Data.pk2 has no {name}")
