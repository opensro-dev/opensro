"""
===========================================================================

test_field_sectors_import.py - the ground under the cap-110 field population

field_sectors_import.py: the layer stages the world-1 sectors the staged
cap-110 field population stands in and the variant's availability bitmap
does not enable, from the pinned v1.696 client. These tests pin what is
its own - the sector rule and the switch it rides. The merge is the
later-world engine's (test_later_world_import).

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import json
import struct
import unittest
from unittest import mock

import pk2_fixture
from content import field_sectors_import as field_sectors
from content import later_world_import
from content import variant_tables
from variant import variant_files
from variant import variant_later_layers

MFO_SIZE = variant_files.MFO_HEADER_BYTES + 0x100 * 0x80 // 8


# ================
# mapinfo
#
# An availability bitmap enabling the given sectors, as
# navmesh/mapinfo.mfo holds it.
# ================
def mapinfo(*sectors):
	files = {
		"Data/navmesh/mapinfo.mfo":
			variant_files.MFO_SIGNATURE + struct.pack("<HH", 0x100, 0x80) + bytes(MFO_SIZE - len(variant_files.MFO_SIGNATURE) - 4)
	}
	base = variant_files.MFO_SIGNATURE + struct.pack("<HH", 0x100, 0x80)
	data = base + bytes(MFO_SIZE - len(base))
	return variant_files.enable_regions(data, sectors)


# ================
# population
#
# A cap-110 field population naming the given regions.
# ================
def population(*regions):
	rows = [{"Codename": "MOB_SD_BAST", "NestID": index, "WorldID": 1, "RegionID": region}
		for index, region in enumerate(regions, 1)]
	return (json.dumps({"Version": 2, "Rows": rows}) + "\n").encode()


# ================
# FieldSectorsImportTest
# ================
class FieldSectorsImportTest(unittest.TestCase):
	def test_the_layer_rides_the_population_switch(self):
		self.assertEqual(field_sectors.SPEC.flag, "SRO_CAP110_MONSTERS")

	def test_no_population_has_no_sector(self):
		variant = pk2_fixture.scratch_variant(self, {"Data/navmesh/mapinfo.mfo": mapinfo()})
		self.assertEqual(field_sectors.field_regions(variant), [])

	def test_a_sector_the_bitmap_enables_is_not_staged_again(self):
		variant = pk2_fixture.scratch_variant(self, {"Data/navmesh/mapinfo.mfo": mapinfo((0xC0, 0x72))})
		variant.write(variant_tables.text_path("cap110-monsters.txt"), population(0x72C0, 0x72C1))
		self.assertEqual(field_sectors.field_regions(variant), [0x72C1])

	def test_every_sector_the_population_names_and_the_map_lacks_is_named(self):
		variant = pk2_fixture.scratch_variant(self, {"Data/navmesh/mapinfo.mfo": mapinfo()})
		variant.write(variant_tables.text_path("cap110-monsters.txt"), population(0x72C0, 0x72C1, 0x72C0))
		self.assertEqual(field_sectors.field_regions(variant), [0x72C0, 0x72C1])

	def test_the_off_path_lays_nothing_and_reaps(self):
		variant = pk2_fixture.scratch_variant(self)
		with mock.patch.object(later_world_import, "map_world_enabled", return_value=False), \
				mock.patch.object(later_world_import, "add_map_world") as add, \
				mock.patch.object(later_world_import, "reap_world") as reap, \
				mock.patch.object(later_world_import, "open_variant") as opened:
			opened.return_value.__enter__.return_value = variant
			self.assertEqual(field_sectors.add_field_sectors("n", "o"), {"enabled": False, "regions": 0})
		reap.assert_called_once_with(field_sectors.SPEC, variant)
		add.assert_not_called()

	def test_no_sector_lays_nothing_even_when_on(self):
		variant = pk2_fixture.scratch_variant(self, {"Data/navmesh/mapinfo.mfo": mapinfo()})
		with mock.patch.object(later_world_import, "map_world_enabled", return_value=True), \
				mock.patch.object(later_world_import, "add_map_world") as add, \
				mock.patch.object(later_world_import, "reap_world") as reap, \
				mock.patch.object(later_world_import, "open_variant") as opened:
			opened.return_value.__enter__.return_value = variant
			self.assertEqual(field_sectors.add_field_sectors("n", "o"), {"enabled": True, "regions": 0})
		reap.assert_called_once_with(field_sectors.SPEC, variant)
		add.assert_not_called()

	def test_the_map_path_stages_the_named_sectors(self):
		variant = pk2_fixture.scratch_variant(self, {"Data/navmesh/mapinfo.mfo": mapinfo()})
		variant.write(variant_tables.text_path("cap110-monsters.txt"), population(0x72C0))
		with mock.patch.object(later_world_import, "map_world_enabled", return_value=True), \
				mock.patch.object(later_world_import, "add_map_world", return_value={"enabled": True}) as add, \
				mock.patch.object(later_world_import, "open_variant") as opened:
			opened.return_value.__enter__.return_value = variant
			self.assertEqual(field_sectors.add_field_sectors("n", "o", v1696_root="r"), {"enabled": True})
		spec, given, root, rule = add.call_args.args
		self.assertIs(spec, field_sectors.SPEC)
		self.assertIs(given, variant)
		self.assertEqual(root, "r")
		self.assertEqual(rule(mock.Mock()), [0x72C0])

	def test_the_variant_build_runs_the_layer(self):
		self.assertIn(("fieldSectors", field_sectors.add_field_sectors), variant_later_layers.LATER_LAYERS)


if __name__ == "__main__":
	unittest.main()
