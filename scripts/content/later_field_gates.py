r"""
===========================================================================

later_field_gates.py - the gate buildings that stand outside a later fortress

A fortress's field gates stand on land the port keeps from v1.150. The
teleport rows alone (later_fortress_gates.py) give a gate a name to click
and nothing to see: the later client draws the building as an ordinary
map placement, which v1.150's map lacks. This adds that one placement per
gate to the variant's own region files, the .o2 the client draws and the
navmesh both sides walk by, and takes exactly those out again.

The building keeps its height above the ground, as the gate's rows do:
v1.188 reshaped the land near Hotan. The ground under it is made level
(later_gate_ground.py).

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
import struct

from content import later_gate_ground, later_sectors, world_layer_import
from core import sro_pk2
from variant import variant_files, variant_gates
from vsro import import_vsro_alexandria as tables

# The building every fortress's field gate shows, Jangan's of v1.150 too.
FIELD_GATE_MODEL = r"res\artifact\guild\gate_4\fort_gate.bsr"
DATA_FOLDER = "Data"
MAP_FOLDER = world_layer_import.MAP
CATALOG = f"{MAP_FOLDER}/{world_layer_import.OBJECT_CATALOG}"
# Where a building's row names its region.
BUILDING_REGION_COLUMN = 41
# A building may stand just over the border of the region its row names.
NEIGHBOUR_STEPS = (-1, 0, 1)
# How far the building's own mesh reaches from its place. A navmesh cell
# lists every object that may touch it; one listed in vain costs a look.
GATE_REACH = 150.0
# JMXVNVM 1000: after the objects, a count of cells and of open cells,
# then per cell its rectangle, how many objects it lists and their indices.
CELL_COUNTS = struct.Struct("<II")
CELL_RECT = struct.Struct("<4fB")
INDEX_BYTES = 2
# An object record: id, place, kind, heading, uid, flags, region, links.
NVM_OBJECT = struct.Struct("<I3fHfHHHHH")


# ================
# region_paths
#
# A region's placement file and navmesh, by archive path.
# ================
def region_paths(region):
	x, y = later_sectors.region_sectors([region])[0]
	return f"{y}/{x}{later_sectors.PLACEMENT_EXTENSION}", tables.navmesh_path(x, y)


# ================
# model_id
#
# The gate building's id in one client's object catalogue.
# ================
def model_id(catalog_raw, label):
	_head, rows = variant_files.catalog_lines(catalog_raw)
	found = world_layer_import.catalog_paths(rows).get(FIELD_GATE_MODEL.lower())
	if found is None:
		raise ValueError(f"{label} object catalogue has no {FIELD_GATE_MODEL}")
	return found


# ================
# field_gates
#
# The later map's gate buildings around the spec's gates outside the
# fortress: {region: [(group index, record)]}, a record once for every map
# block it shows in. Each outside gate must find its own.
# ================
def field_gates(spec, read, map_archive, codes, fortress_regions):
	if not codes:
		return {}
	rows = [row for row in tables.table_rows(read(variant_gates.TELEPORT_BUILDING))
		if len(row) > BUILDING_REGION_COLUMN and row[variant_gates.OBJECT_CODE_COLUMN] in codes]
	outside = [int(row[BUILDING_REGION_COLUMN]) for row in rows if int(row[BUILDING_REGION_COLUMN]) not in fortress_regions]
	around = {region + (down << 8) + right for region in outside for down in NEIGHBOUR_STEPS for right in NEIGHBOUR_STEPS}
	gate = model_id(sro_pk2.payload(map_archive.data, map_archive.index[world_layer_import.OBJECT_CATALOG]), spec.source_label)
	found = {}
	for region in sorted(around - set(fortress_regions)):
		placed = placements_of(map_archive, region, gate)
		if placed:
			found[region] = placed
	standing = {world_layer_import.record_key(record) for placed in found.values() for _group, record in placed}
	if len(standing) != len(outside):
		raise ValueError(f"{spec.source_label} map shows {len(standing)} gate buildings for {len(outside)} field gates")
	return found


# ================
# placements_of
# ================
def placements_of(map_archive, region, gate):
	entry = map_archive.index.get(region_paths(region)[0])
	if entry is None:
		return []
	groups = world_layer_import.read_o2(sro_pk2.payload(map_archive.data, entry), entry.path)
	return [(group, record) for group, records in enumerate(groups) for record in records if record[0] == gate]


# ================
# split_navmesh
#
# A region navmesh as (object records, cell rectangles with their object
# indices, the untouched rest).
# ================
def split_navmesh(data):
	offsets = later_sectors.nvm_object_offsets(data)
	records, at = [], later_sectors.NVM_SIGNATURE_BYTES + INDEX_BYTES
	for start in offsets:
		(links,) = struct.unpack_from("<H", data, start + later_sectors.NVM_LINK_COUNT_OFFSET)
		at = start + later_sectors.NVM_OBJECT_BYTES + links * later_sectors.NVM_LINK_EDGE_BYTES
		records.append(data[start:at])
	count, open_count = CELL_COUNTS.unpack_from(data, at)
	at += CELL_COUNTS.size
	cells = []
	for _cell in range(count):
		*rect, held = CELL_RECT.unpack_from(data, at)
		at += CELL_RECT.size
		cells.append((tuple(rect), list(struct.unpack_from(f"<{held}H", data, at))))
		at += held * INDEX_BYTES
	return records, open_count, cells, data[at:]


# ================
# join_navmesh
# ================
def join_navmesh(records, open_count, cells, rest):
	parts = [later_sectors.NVM_SIGNATURE, struct.pack("<H", len(records)), *records, CELL_COUNTS.pack(len(cells), open_count)]
	for rect, held in cells:
		parts.append(CELL_RECT.pack(*rect, len(held)))
		parts.append(struct.pack(f"<{len(held)}H", *held))
	return b"".join([*parts, rest])


# ================
# navmesh_without
#
# The navmesh without the objects of one id; the cells' indices of the
# objects behind them move down.
# ================
def navmesh_without(data, gate):
	records, open_count, cells, rest = split_navmesh(data)
	kept = [index for index, record in enumerate(records) if NVM_OBJECT.unpack_from(record)[0] != gate]
	if len(kept) == len(records):
		return data
	moved = {old: new for new, old in enumerate(kept)}
	cells = [(rect, [moved[index] for index in held if index in moved]) for rect, held in cells]
	return join_navmesh([records[index] for index in kept], open_count, cells, rest)


# ================
# navmesh_with
#
# The navmesh with one more object, listed by every cell it may touch.
# ================
def navmesh_with(data, record):
	records, open_count, cells, rest = split_navmesh(data)
	_id, x, _height, z = record[:4]
	for (left, near, right, far), held in cells:
		if left <= x + GATE_REACH and right >= x - GATE_REACH and near <= z + GATE_REACH and far >= z - GATE_REACH:
			held.append(len(records))
	return join_navmesh([*records, NVM_OBJECT.pack(*record)], open_count, cells, rest)


# ================
# remove_field_gates
#
# The off path: v1.150 shows no gate building in these regions, so every
# one found there is the import's. The ground is v1.150's again.
# ================
def remove_field_gates(variant, regions):
	if not regions:
		return
	gate = model_id(variant.read(CATALOG), "the variant's")
	for region in regions:
		placement, navmesh = region_paths(region)
		game_path = f"{MAP_FOLDER}/{placement}"
		groups = world_layer_import.read_o2(variant.read(game_path), placement)
		kept = [[record for record in records if record[0] != gate] for records in groups]
		if kept != groups:
			variant.write(game_path, world_layer_import.write_o2(kept))
		held = variant.read(f"{DATA_FOLDER}/{navmesh}")
		cleared = navmesh_without(held, gate)
		if cleared != held:
			variant.write(f"{DATA_FOLDER}/{navmesh}", cleared)
	later_gate_ground.restore_ground(variant, regions)


# ================
# changed_regions
#
# Every region whose files the buildings change: the ones that show them
# and the ones whose ground they level.
# ================
def changed_regions(found):
	records = {record for placed in found.values() for _group, record in placed}
	return sorted({*found, *(region for record in records for region in later_gate_ground.reached_regions(record))})


# ================
# used_uids
#
# Every placement uid the regions' files hold, per owning region.
# ================
def used_uids(groups_by_region):
	taken = {}
	records = [record for groups in groups_by_region.values() for held in groups for record in held]
	for record in records:
		owner, uid = world_layer_import.record_key(record)
		taken.setdefault(owner, set()).add(uid)
	return taken


# ================
# seat
#
# A later gate record as the variant places it: its own object and uid,
# and its height moved by what the owning region's ground differs.
# ================
def seat(record, gate, taken, grounds):
	owner, wanted = world_layer_import.record_key(record)
	theirs, ours = (later_sectors.nvm_ground_height(ground, record[1], record[3]) for ground in grounds(owner))
	uid = world_layer_import.allocate_uid(taken, owner, wanted)
	signed = uid - 2 * world_layer_import.UID_LIMIT if uid >= world_layer_import.UID_LIMIT else uid
	return (gate, record[1], record[2] + ours - theirs, record[3], *record[4:6], signed, *record[7:])


# ================
# navmesh_record
#
# A placement as a region's navmesh holds it: the .o2 gives its place in
# the owning region, the navmesh in its own.
# ================
def navmesh_record(record, region):
	gate, _x, height, _z, kind, heading, uid, flag, *_draw, owner = record
	site = later_gate_ground.site_in(region, record)
	return (gate, site.x, height, site.z, kind & 0xFFFF, heading, uid & 0xFFFF, flag & 0xFFFF,
		0, owner, 0)


# ================
# placed_groups
# ================
def placed_groups(variant, paths):
	return {region: world_layer_import.read_o2(variant.read(f"{MAP_FOLDER}/{placement}")) for region, (placement, _navmesh) in paths.items()}


# ================
# stage_field_gates
#
# The gate buildings join the variant's regions: in every map block the
# later client shows one in, and once in the navmesh of every region that
# lists it. Returns how many buildings were placed.
# ================
def stage_field_gates(variant, found, grounds):
	regions = changed_regions(found)
	remove_field_gates(variant, regions)
	if not found:
		return 0
	gate = model_id(variant.read(CATALOG), "the variant's")
	paths = {region: region_paths(region) for region in found}
	taken, seated = used_uids(placed_groups(variant, paths)), {}
	for record in sorted({record for placed in found.values() for _group, record in placed}):
		seated[record] = seat(record, gate, taken, grounds)
	later_gate_ground.level_ground(variant, list(seated.values()), regions)
	groups = placed_groups(variant, paths)
	for region, placed in found.items():
		for group, record in placed:
			groups[region][group].append(seated[record])
		variant.write(f"{MAP_FOLDER}/{paths[region][0]}", world_layer_import.write_o2(groups[region]))
		navmesh = variant.read(f"{DATA_FOLDER}/{paths[region][1]}")
		for record in sorted({record for _group, record in placed}):
			navmesh = navmesh_with(navmesh, navmesh_record(seated[record], region))
		variant.write(f"{DATA_FOLDER}/{paths[region][1]}", navmesh)
	return len(seated)
