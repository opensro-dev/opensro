r"""
===========================================================================

test_later_field_gates.py - the gate buildings outside a later fortress

Two field regions side by side: the later client shows one building in
the first and one on the border of both. The variant's land lies lower.

===========================================================================
"""
import struct
import sys
import unittest
from collections import namedtuple
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from content import later_field_gates as gates
from content import later_gate_ground as gate_ground
from content import later_sectors, world_layer_import
from variant import variant_gates
from vsro import import_vsro_alexandria as tables

LEFT, RIGHT = 24711, 24712
INSIDE = 15174
LATER_GATE, OWN_GATE, TREE = 1927, 40, 7
LATER_GROUND, OWN_GROUND = 30.0, 10.0
CORNERS = later_sectors.NVM_GROUND_CORNERS ** 2
# One building in LEFT's middle, one at its right edge.
INNER = (LATER_GATE, 400.0, 31.0, 440.0, 0, 0.5, 9220, 0, 0, 0, LEFT)
BORDER = (LATER_GATE, 1900.0, 32.0, 850.0, 0, 0.25, -5, 1, 0, 0, LEFT)
OWN_TREE = (TREE, 100.0, 10.0, 100.0, 0, 0.0, 9220, 0, 0, 0, LEFT)
# The block groups the later map lists them in.
INNER_GROUPS, BORDER_GROUPS, BORDER_GROUP_RIGHT = (26, 30), (70,), 50

Entry = namedtuple("Entry", "path offset size")


# ================
# catalogue / placements / navmesh: the three file kinds, as small as
# their readers accept.
# ================
def catalogue(gate):
	rows = {TREE: "res\\tree.bsr", gate: gates.FIELD_GATE_MODEL}
	lines = ["JMXVOBJI1000", str(len(rows))] + [f'{key:05d} 0x00000000 "{path}"' for key, path in sorted(rows.items())]
	return "\r\n".join(lines).encode("cp949")


def placements(*placed):
	groups = [[] for _ in range(world_layer_import.O2_BLOCKS * world_layer_import.O2_LOD_GROUPS)]
	for group, record in placed:
		groups[group].append(record)
	return world_layer_import.write_o2(groups)


def navmesh(ground, *objects):
	heights = ground if isinstance(ground, list) else [ground] * CORNERS
	cells = [((0.0, 0.0, 960.0, 960.0), list(range(len(objects)))), ((960.0, 0.0, 1920.0, 1920.0), []), ((0.0, 960.0, 960.0, 1920.0), [])]
	tail = b"edges" + struct.pack(f"<{CORNERS}f", *heights) + bytes(later_sectors.NVM_SURFACE_BYTES)
	return gates.join_navmesh([gates.NVM_OBJECT.pack(*record) for record in objects], 2, cells, tail)


def terrain(ground):
	blank = tables.MAPM_SIGNATURE + bytes(tables.MAP_BLOCKS * tables.MAPM_BLOCK_BYTES)
	return gate_ground.terrain_on(blank, ground)


# ================
# sloping
#
# Ground that falls to the east, a unit in ten, at height in the middle of
# a region's west half; the region to the right goes on where it ends.
# ================
def sloping(height, right=0):
	side = later_sectors.NVM_GROUND_CORNERS
	return [height + (400.0 - corner % side * later_sectors.NVM_GROUND_TILE - right * 1920.0) / 10.0 for corner in range(side * side)]


class Variant:
	def __init__(self, left=None, right=None):
		left, right = left or [OWN_GROUND] * CORNERS, right or [OWN_GROUND] * CORNERS
		self.files = {
			"Map/96/135.m": terrain(left), "Map/96/136.m": terrain(right),
			"Map/object.ifo": catalogue(OWN_GATE),
			"Map/96/135.o2": placements((3, OWN_TREE)), "Map/96/136.o2": placements(),
			"Data/navmesh/nv_6087.nvm": navmesh(left, (TREE, 100.0, 10.0, 100.0, 0, 0.0, 9220, 0, 0, LEFT, 0)),
			"Data/navmesh/nv_6088.nvm": navmesh(right),
		}
		self.native = namedtuple("Native", "read")(dict(self.files).__getitem__)

	def read(self, path):
		return self.files[path]

	def write(self, path, data):
		self.files[path] = data


# ================
# archive
#
# A source archive as sro_pk2.payload reads it: one run of bytes and the
# place of each file in it.
# ================
def archive(files):
	data, index = b"", {}
	for path, payload in files.items():
		index[path] = Entry(path, len(data), len(payload))
		data += payload
	return namedtuple("Archive", "data index")(data, index)


class FieldGateTest(unittest.TestCase):
	SPEC = namedtuple("Spec", "source_label")("the later client")

	def setUp(self):
		self.map = archive({
			"object.ifo": catalogue(LATER_GATE),
			"96/135.o2": placements(*[(group, INNER) for group in INNER_GROUPS], *[(group, BORDER) for group in BORDER_GROUPS]),
			"96/136.o2": placements((BORDER_GROUP_RIGHT, BORDER)),
		})

	@staticmethod
	def building(code, region):
		row = ["1", "1", code] + ["0"] * (gates.BUILDING_REGION_COLUMN - 3) + [str(region)]
		return "\t".join(row)

	def read(self, *rows):
		return lambda name: ("\r\n".join(rows) + "\r\n").encode("utf-16") if name == variant_gates.TELEPORT_BUILDING else b""

	def found(self, *extra):
		read = self.read(self.building("STORE_A", LEFT), self.building("STORE_B", LEFT), self.building("STORE_IN", INSIDE), *extra)
		return gates.field_gates(self.SPEC, read, self.map, ["STORE_A", "STORE_B", "STORE_IN", "STORE_C"], {INSIDE})

	@staticmethod
	def grounds(_region):
		return navmesh(LATER_GROUND), navmesh(OWN_GROUND)

	def test_the_buildings_join_the_land_and_leave_it_whole(self):
		variant = Variant()
		before = dict(variant.files)
		found = self.found()
		self.assertEqual(sorted(found), [LEFT, RIGHT])
		self.assertEqual(gates.stage_field_gates(variant, found, self.grounds), 2)

		left = world_layer_import.read_o2(variant.files["Map/96/135.o2"])
		# The tree already holds uid 9220, so the building takes a free one.
		inner = (OWN_GATE, 400.0, 11.0, 440.0, 0, 0.5, 0, 0, 0, 0, LEFT)
		border = (OWN_GATE, 1900.0, 12.0, 850.0, 0, 0.25, -5, 1, 0, 0, LEFT)
		self.assertEqual([left[group] for group in INNER_GROUPS], [[inner], [inner]])
		self.assertEqual([left[group] for group in BORDER_GROUPS], [[border]])
		self.assertEqual(left[3], [OWN_TREE])
		self.assertEqual(world_layer_import.read_o2(variant.files["Map/96/136.o2"])[BORDER_GROUP_RIGHT], [border])

		records, open_count, cells, rest = gates.split_navmesh(variant.files["Data/navmesh/nv_6087.nvm"])
		self.assertEqual([gates.NVM_OBJECT.unpack(record)[0] for record in records], [TREE, OWN_GATE, OWN_GATE])
		placed = {gates.NVM_OBJECT.unpack(record)[1]: index for index, record in enumerate(records)}
		self.assertEqual([held for _rect, held in cells], [[0, placed[400.0]], [placed[1900.0]], []])
		self.assertEqual((open_count, rest[:5]), (2, b"edges"))
		# The neighbour's navmesh gives the border building in its own frame.
		neighbour = gates.split_navmesh(variant.files["Data/navmesh/nv_6088.nvm"])
		self.assertEqual(gates.NVM_OBJECT.unpack(neighbour[0][0]), (OWN_GATE, -20.0, 12.0, 850.0, 0, 0.25, 0xFFFB, 1, 0, LEFT, 0))
		self.assertEqual([held for _rect, held in neighbour[2]], [[0], [], [0]])

		once = dict(variant.files)
		gates.stage_field_gates(variant, found, self.grounds)
		self.assertEqual(variant.files, once, "a second run changes nothing")
		gates.remove_field_gates(variant, [LEFT, RIGHT])
		self.assertEqual(variant.files, before)

	def test_the_ground_comes_up_to_the_building_and_back_down(self):
		variant = Variant(sloping(OWN_GROUND), sloping(OWN_GROUND, right=1))
		before = dict(variant.files)
		found = self.found()
		gates.stage_field_gates(variant, found, lambda region: (navmesh(LATER_GROUND), variant.read(f"Data/navmesh/nv_{region:04x}.nvm")))
		left, right = (variant.files[f"Data/navmesh/nv_{region:04x}.nvm"] for region in (LEFT, RIGHT))
		height = later_sectors.nvm_ground_height

		# INNER stands a unit over ground of height 10; its whole foot does.
		for x, z in ((400.0, 440.0), (318.0, 440.0), (482.0, 440.0), (400.0, 356.0), (400.0, 524.0)):
			self.assertAlmostEqual(height(left, x, z), 11.0, places=4)
		self.assertEqual(height(left, 700.0, 440.0), OWN_GROUND - 30.0, "beyond the slope nothing moves")
		# BORDER's foot reaches over the border, where both regions agree.
		self.assertAlmostEqual(height(right, 40.0, 850.0), height(left, 1900.0, 850.0), places=4)
		side = later_sectors.NVM_GROUND_CORNERS
		self.assertEqual(gate_ground.ground_of(left)[side - 1::side], gate_ground.ground_of(right)[::side])
		# The drawn ground is the walked one.
		for region, sector in ((left, "Map/96/135.m"), (right, "Map/96/136.m")):
			self.assertEqual(gate_ground.terrain_on(variant.files[sector], gate_ground.ground_of(region)), variant.files[sector])

		gates.remove_field_gates(variant, gates.changed_regions(found))
		self.assertEqual(variant.files, before)

	def test_what_stands_on_the_slope_moves_with_it(self):
		variant = Variant(sloping(OWN_GROUND), sloping(OWN_GROUND, right=1))
		placed = (TREE, 540.0, -4.0, 440.0, 0, 0.0, 77, 0, 0, 0, LEFT)
		variant.files["Map/96/135.o2"] = placements((3, placed))
		variant.files["Data/navmesh/nv_6087.nvm"] = navmesh(sloping(OWN_GROUND), (TREE, 540.0, -4.0, 440.0, 0, 0.0, 77, 0, 0, LEFT, 0))
		variant.native = namedtuple("Native", "read")(dict(variant.files).__getitem__)
		gates.stage_field_gates(variant, self.found(), lambda region: (navmesh(LATER_GROUND), variant.read(f"Data/navmesh/nv_{region:04x}.nvm")))

		walked = variant.files["Data/navmesh/nv_6087.nvm"]
		ground = later_sectors.nvm_ground_height(walked, 540.0, 440.0)
		self.assertGreater(ground, -4.0)
		drawn = world_layer_import.read_o2(variant.files["Map/96/135.o2"])[3][0][2]
		self.assertAlmostEqual(drawn, ground, places=4)
		self.assertAlmostEqual(gates.NVM_OBJECT.unpack(gates.split_navmesh(walked)[0][0])[2], ground, places=4)

	def test_a_gate_without_a_building_is_refused(self):
		with self.assertRaisesRegex(ValueError, "2 gate buildings for 3 field gates"):
			self.found(self.building("STORE_C", RIGHT))

	def test_removing_an_object_moves_the_cells_indices(self):
		held = navmesh(OWN_GROUND, *[(identity, 0.0, 0.0, 0.0, 0, 0.0, 1, 0, 0, LEFT, 0) for identity in (TREE, OWN_GATE, TREE)])
		_records, _open, cells, _rest = gates.split_navmesh(gates.navmesh_without(held, OWN_GATE))
		self.assertEqual(cells[0][1], [0, 1])
		self.assertIs(gates.navmesh_without(held, LATER_GATE), held)


if __name__ == "__main__":
	unittest.main()
