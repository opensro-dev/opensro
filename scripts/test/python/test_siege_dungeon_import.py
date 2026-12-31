"""
===========================================================================

test_siege_dungeon_import.py - the Cave of Discipline map layer

Port-only, not native. SRO_SIEGE_DUNGEON (the server's own switch) stages
region 0x8011's ground and its AINavData out of the v1.696 archive and
seeds the DOF's blocks into the resource closure walk. The switch off
removes exactly what the marker recorded; a source archive without the
DOF or the navmesh is refused by name. Resource bytes and pin checking
belong to their own suites.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)

import later_fixtures
import pk2_fixture
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import siege_dungeon_import as siege
from test_hunting2_import import archive_bytes, utf16
from vsro import import_vsro_alexandria as tables

# What a closure walk records for one laid file.
LAID = "Data/dungeon/wchina/fortress_dungeon.dof"
REGION = str(siege.REGION_ID)
AREA = "Cave of Meditation"
TILE = siege.MINIMAP_PREFIX + "127x126.ddj"
# A v1.150 row the import must leave alone.
NATIVE_AREA = "Donwhang Stone Cave"


# ================
# native_tree
#
# A client whose region tables know another cave and not this one.
# ================
def native_tree(native):
	folder = "Media/server_dep/silkroad/textdata/"
	pk2_fixture.native_client(native, {
		folder + "regioncode.txt": utf16([["1", "32769", "RN_DH", "x"]]),
		folder + "textzonename.txt": utf16([["1", "32769", NATIVE_AREA]]),
	})


# ================
# record
#
# One closure-walk record for a later file.
# ================
def record(game_path):
	archive, path = game_path.split("/", 1)
	return {"archive": archive, "path": path, "source": "later"}


# ================
# laid
#
# Where the variant tree lays a game path (<Archive>_extracted/<path>).
# ================
def laid(output, game_path):
	archive, path = game_path.split("/", 1)
	return output / f"{archive}_extracted" / path


# ================
# source_archives
#
# The archive boundary's stand-in: a Data index naming both the ground and
# the navmesh, and a Media archive holding one minimap tile and the
# region's rows.
# ================
def source_archives():
	index = {siege.DOF_ARCHIVE: object(), siege.NAV_ARCHIVE: object()}
	media = archive_bytes({
		"regioncode.txt": utf16([["1", REGION, "RN_FORT_DUNGEON01", "x"]]),
		**later_fixtures.sharded("textzonename.txt", {"textzonename_1.txt": [
			["1", str(at), key, "x", "0", "0", "0", "0", "0", AREA, *["0"] * 7]
			for at, key in enumerate((REGION, "RN_FORT_DUNGEON01_01"))]}),
	})
	names = dict(tables.archive_index(media))
	names[TILE] = object()
	return {"Data": (b"", index), "Media": (media, names)}, {"Data": "h"}


# ================
# zone_names
#
# The variant's area name table, as text.
# ================
def zone_names(output):
	return (pk2_fixture.variant_text(output) / "textzonename.txt").read_bytes().decode("utf-16")


# ================
# SiegeDungeonImportTest
# ================
class SiegeDungeonImportTest(unittest.TestCase):
	# ================
	# patched
	#
	# The archive boundary: no pin check, the stand-in archives, and a
	# closure walk that lays each named file through the variant writer.
	# ================
	def patched(self, laid):
		for patch in (
			mock.patch.object(siege.pin_file, "require_pinned_archives"),
			mock.patch.object(siege.avatars, "open_archives", return_value=source_archives()),
		):
			patch.start()
			self.addCleanup(patch.stop)

		def walk(seeds, variant, archives, posture=None):
			for game_path in laid:
				variant.write(game_path, b"later")
			return [record(game_path) for game_path in laid]
		closure = mock.patch.object(siege.shared, "copy_resource_closure", side_effect=walk)
		self.addCleanup(closure.stop)
		return closure.start()

	# ================
	# test_seeds_the_map_and_its_blocks
	# ================
	def test_seeds_the_map_and_its_blocks(self):
		with tempfile.TemporaryDirectory() as temp:
			native, output = Path(temp) / "native", Path(temp) / "out"
			native_tree(native)
			closure = self.patched([LAID])
			summary = siege.add_siege_dungeon(native, output, {siege.FLAG: "on"})
			self.assertEqual(closure.call_args.args[0], siege.SEEDS | {("Media", TILE)})
			self.assertIn(AREA, zone_names(output))
			self.assertIn(("Data", siege.DOF_ARCHIVE), siege.SEEDS)
			self.assertIn(("Data", siege.NAV_ARCHIVE), siege.SEEDS)
			self.assertEqual(summary["region"], 32785)
			self.assertEqual(summary["dungeon"], 17)
			self.assertTrue(summary["enabled"])
			self.assertEqual(summary["assets"], [record(LAID)])
			self.assertTrue((output / siege.MARKER).exists())

	# ================
	# test_switch_reads_the_server_flag
	#
	# Off is the native build, on stages the map, and anything else is
	# refused rather than read as off.
	# ================
	def test_switch_reads_the_server_flag(self):
		self.assertFalse(siege.siege_dungeon_enabled({}))
		self.assertTrue(siege.siege_dungeon_enabled({siege.FLAG: "on"}))
		with self.assertRaises(ValueError):
			siege.siege_dungeon_enabled({siege.FLAG: "maybe"})

	# ================
	# test_source_without_the_map_refuses
	#
	# A source archive that lacks the DOF or its navmesh is a break named
	# by the missing file, not a recorded gap.
	# ================
	def test_source_without_the_map_refuses(self):
		with self.assertRaisesRegex(ValueError, siege.DOF_ARCHIVE):
			siege.require_source_files({})
		with self.assertRaisesRegex(ValueError, siege.NAV_ARCHIVE):
			siege.require_source_files({siege.DOF_ARCHIVE: object()})

	# ================
	# test_rebuild_drops_and_off_removes
	#
	# A rebuild that no longer lays a file removes it; a build with the
	# switch off removes every recorded file and the marker, and opens no
	# archive.
	# ================
	def test_rebuild_drops_and_off_removes(self):
		with tempfile.TemporaryDirectory() as temp:
			native, output = Path(temp) / "native", Path(temp) / "out"
			native_tree(native)
			on = {siege.FLAG: "on"}
			dropped = "Particles/prim/mesh/dun/wchina/old.bms"
			self.patched([LAID, dropped])
			siege.add_siege_dungeon(native, output, on)
			self.assertTrue(laid(output, dropped).exists())

			self.patched([LAID])
			siege.add_siege_dungeon(native, output, on)
			self.assertFalse(laid(output, dropped).exists())
			self.assertTrue(laid(output, LAID).exists())

			with mock.patch.object(siege.avatars, "open_archives") as opened:
				self.assertFalse(siege.add_siege_dungeon(native, output, {})["enabled"])
			opened.assert_not_called()
			self.assertFalse(laid(output, LAID).exists())
			self.assertFalse((output / siege.MARKER).exists())
			# The area names too, also after the rebuild over its own rows.
			self.assertNotIn(AREA, zone_names(output))
			self.assertIn(NATIVE_AREA, zone_names(output))


if __name__ == "__main__":
	unittest.main()
