r"""
===========================================================================

later_gate_ground.py - level ground under a later fortress's field gates

The gate building has no foundation: its foot is flat, 164 units wide. The
later client levelled the land it stands on, along with the hills around;
v1.150's land falls up to 23 units over the same width, and a gate placed
there as it is hangs in the air on one side. This brings the land under
each building level with its foot and lets it run out into the slope around, in both copies of the ground: the drawn one (.m) and
the walked one (.nvm). What stands on the moved land moves with it.

The rest of the later land stays out: it reaches past the borders of the
region and under houses and trees the port keeps from v1.150.

No other import writes the ground of these regions, so taking it back means
v1.150's heights for the whole region.

Port-only, not native to v1.150, as the fortresses are.

===========================================================================
"""
import math
import struct
from collections import namedtuple

from content import later_sectors, world_layer_import
from vsro import import_vsro_alexandria as tables

# Half the side of the level square: fort_gate_00_04.bms, the widest part
# that touches the ground, reaches 82 by 84 units from the middle, and the
# ground bends only at its corners, up to a tile's diagonal farther out.
LEVEL_REACH = 84.0 + later_sectors.NVM_GROUND_TILE * math.sqrt(2.0)
# How far beyond it the land runs out into the slope around.
SLOPE_WIDTH = 110.0
# No corner farther from a building's middle than this moves.
GROUND_REACH = math.hypot(LEVEL_REACH, LEVEL_REACH) + SLOPE_WIDTH
# A region's side.
REGION_SIZE = 1920.0
NAVMESH_ARCHIVE = "Data"

# JMXVMAPM1000: blocks of 17x17 corners, 16 tiles apart, neighbours sharing
# their edge; a corner starts with its height. The block's highest and
# lowest height follow its corners, water and tile flags.
BLOCK_CORNERS = 17
BLOCK_TILES = BLOCK_CORNERS - 1
BLOCKS_PER_AXIS = 6
BLOCK_RANGE_OFFSET = 2547
BLOCK_RANGE = struct.Struct("<2f")
HEIGHT = struct.Struct("<f")
# An object's id, place, kind, heading and uid in its navmesh record, and
# where its height stands there and in its .o2 record.
NVM_OBJECT_HEAD = struct.Struct("<I3fHfH")
NVM_HEIGHT_OFFSET = 8
NVM_HEIGHT, O2_HEIGHT = 2, 2

# A building in one region's frame: its middle, its heading and its foot.
Site = namedtuple("Site", "x z heading foot")


# ================
# site_in
#
# A placement's site as a region sees it; its place is given in the frame
# of the region that owns it.
# ================
def site_in(region, record):
	owner = record[-1]
	right, down = (owner & 0xFF) - (region & 0xFF), (owner >> 8) - (region >> 8)
	return Site(record[1] + right * REGION_SIZE, record[3] + down * REGION_SIZE, record[5], record[O2_HEIGHT])


# ================
# reached_regions
#
# The regions whose ground a building may level.
# ================
def reached_regions(record):
	owner, steps = record[-1], (-1, 0, 1)
	around = [owner + (down << 8) + right for down in steps for right in steps]
	return [region for region in around if touches(site_in(region, record))]


# ================
# touches
# ================
def touches(site):
	return all(-GROUND_REACH < place < REGION_SIZE + GROUND_REACH for place in (site.x, site.z))


# ================
# moved
#
# How far the ground moves at a place: onto the building's foot under
# it, less and less over the slope, nothing beyond.
# ================
def moved(site, x, z, height):
	east, south = x - site.x, z - site.z
	if abs(east) > GROUND_REACH or abs(south) > GROUND_REACH:
		return 0.0
	across = abs(east * math.cos(site.heading) - south * math.sin(site.heading))
	along = abs(east * math.sin(site.heading) + south * math.cos(site.heading))
	away = math.hypot(max(0.0, across - LEVEL_REACH), max(0.0, along - LEVEL_REACH)) / SLOPE_WIDTH
	if away >= 1.0:
		return 0.0
	return (site.foot - height) * (1.0 - away * away * (3.0 - 2.0 * away))


# ================
# ground_offset
#
# Where a navmesh's grid of heights starts.
# ================
def ground_offset(navmesh):
	return len(navmesh) - later_sectors.NVM_SURFACE_BYTES - later_sectors.NVM_GROUND.size


# ================
# ground_of
# ================
def ground_of(navmesh):
	return list(later_sectors.NVM_GROUND.unpack_from(navmesh, ground_offset(navmesh)))


# ================
# levelled
#
# A region's grid of heights with every site level.
# ================
def levelled(ground, sites):
	heights = list(ground)
	for site in sites:
		for corner, height in enumerate(heights):
			row, column = divmod(corner, later_sectors.NVM_GROUND_CORNERS)
			x, z = column * later_sectors.NVM_GROUND_TILE, row * later_sectors.NVM_GROUND_TILE
			heights[corner] = height + moved(site, x, z, height)
	return heights


# ================
# navmesh_on
#
# The navmesh with this ground. height_of gives an object's height from its
# id, place and uid as the record holds them.
# ================
def navmesh_on(navmesh, heights, height_of):
	data = bytearray(navmesh)
	later_sectors.NVM_GROUND.pack_into(data, ground_offset(navmesh), *heights)
	for start in later_sectors.nvm_object_offsets(navmesh):
		held = NVM_OBJECT_HEAD.unpack_from(navmesh, start)
		HEIGHT.pack_into(data, start + NVM_HEIGHT_OFFSET, height_of(held))
	return bytes(data)


# ================
# lifted
#
# An object's height once the ground under it has moved.
# ================
def lifted(navmesh, sites, x, height, z):
	if not sites or not (0 <= x < REGION_SIZE and 0 <= z < REGION_SIZE):
		return height
	ground = later_sectors.nvm_ground_height(navmesh, x, z)
	return height + sum(moved(site, x, z, ground) for site in sites)


# ================
# terrain_on
#
# The drawn terrain with this ground, each block's height range with it. A
# block the ground leaves as it was keeps its bytes.
# ================
def terrain_on(terrain, heights):
	data = bytearray(terrain)
	for block in range(BLOCKS_PER_AXIS * BLOCKS_PER_AXIS):
		row, column = divmod(block, BLOCKS_PER_AXIS)
		first = (row * later_sectors.NVM_GROUND_CORNERS + column) * BLOCK_TILES
		own = [heights[first + down * later_sectors.NVM_GROUND_CORNERS + right]
			for down in range(BLOCK_CORNERS) for right in range(BLOCK_CORNERS)]
		write_block(data, tables.MAPM_SIGNATURE_BYTES + block * tables.MAPM_BLOCK_BYTES, own)
	return bytes(data)


# ================
# write_block
# ================
def write_block(data, start, heights):
	places = [start + tables.MAPM_BLOCK_HEAD_BYTES + corner * tables.MAPM_VERTEX_BYTES for corner in range(len(heights))]
	if all(HEIGHT.unpack_from(data, place) == HEIGHT.unpack(HEIGHT.pack(height)) for place, height in zip(places, heights)):
		return
	for place, height in zip(places, heights):
		HEIGHT.pack_into(data, place, height)
	BLOCK_RANGE.pack_into(data, start + BLOCK_RANGE_OFFSET, max(heights), min(heights))


# ================
# Region
#
# One region's three files in the variant, by game path.
# ================
Region = namedtuple("Region", "navmesh terrain placements")


# ================
# region_of
# ================
def region_of(region):
	x, y = later_sectors.region_sectors([region])[0]
	sector = f"{world_layer_import.MAP}/{y}/{x}"
	return Region(f"{NAVMESH_ARCHIVE}/{tables.navmesh_path(x, y)}",
		sector + later_sectors.TERRAIN_EXTENSION, sector + later_sectors.PLACEMENT_EXTENSION)


# ================
# write_changed
# ================
def write_changed(variant, game_path, data):
	if variant.read(game_path) != data:
		variant.write(game_path, data)


# ================
# restore_ground
#
# v1.150's own ground and the heights of its own objects again. Everything
# else in the files, another import's objects among it, stays.
# ================
def restore_ground(variant, regions):
	for paths in map(region_of, regions):
		native = variant.native.read(paths.navmesh)
		own = {(*held[:NVM_HEIGHT], *held[NVM_HEIGHT + 1:]): held[NVM_HEIGHT]
			for held in (NVM_OBJECT_HEAD.unpack_from(native, start) for start in later_sectors.nvm_object_offsets(native))}
		write_changed(variant, paths.navmesh, navmesh_on(variant.read(paths.navmesh), ground_of(native),
			lambda held, own=own: own.get((*held[:NVM_HEIGHT], *held[NVM_HEIGHT + 1:]), held[NVM_HEIGHT])))
		write_changed(variant, paths.terrain, terrain_on(variant.read(paths.terrain), ground_of(native)))
		placed = {(record[0], *world_layer_import.record_key(record)): record[O2_HEIGHT]
			for group in world_layer_import.read_o2(variant.native.read(paths.placements)) for record in group}
		move_placements(variant, paths.placements,
			lambda record, placed=placed: placed.get((record[0], *world_layer_import.record_key(record)), record[O2_HEIGHT]))


# ================
# move_placements
# ================
def move_placements(variant, game_path, height_of):
	groups = [[(*record[:O2_HEIGHT], height_of(record), *record[O2_HEIGHT + 1:]) for record in group]
		for group in world_layer_import.read_o2(variant.read(game_path), game_path)]
	write_changed(variant, game_path, world_layer_import.write_o2(groups))


# ================
# level_ground
#
# The ground under these buildings, given as placements the variant does
# not hold yet, brought to their feet in every region they reach.
# ================
def level_ground(variant, records, regions):
	restore_ground(variant, regions)
	before = {region: variant.read(region_of(region).navmesh) for region in {*regions, *(record[-1] for record in records)}}

	def sites(region):
		return [site for site in (site_in(region, record) for record in records) if touches(site)]

	def lifted_placement(record):
		owner = record[-1]
		return lifted(before[owner], sites(owner), *record[1:4]) if owner in before else record[O2_HEIGHT]

	for region in regions:
		paths, own = region_of(region), sites(region)
		heights = levelled(ground_of(before[region]), own)
		write_changed(variant, paths.navmesh, navmesh_on(before[region], heights,
			lambda held, region=region, own=own: lifted(before[region], own, *held[1:4])))
		write_changed(variant, paths.terrain, terrain_on(variant.read(paths.terrain), heights))
		move_placements(variant, paths.placements, lifted_placement)
