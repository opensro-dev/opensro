"""
===========================================================================

test_import_vsro_tomb_minimap.py - dungeon tile selection and its catalogue

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import sys
import unittest
from pathlib import Path


from vsro import import_vsro_tomb_minimap as importer


def every_floor():
	"""One archive name for each Ch'in Tomb floor."""
	return [f"minimap_d/jinsi/qt_a01_floor0{floor}_126x125.ddj" for floor in range(1, 7)]


def ctf_tiles():
	return ["minimap_d/donwhang_event/dhe_a01_floor01_127x128.ddj"]


def flame_tiles():
	"""One archive name for Flame Mountain's floor."""
	return ["minimap_d/flame_dungeon/flame_dungeon01_127x126.ddj"]


class DungeonMinimapTests(unittest.TestCase):
	def test_only_the_dungeon_tiles_are_taken(self):
		names = every_floor() + ctf_tiles() + flame_tiles() + [
			"minimap_d/donwhang/dh_a01_floor01_127x126.ddj",
			"minimap_d/jinsi/readme.txt"
		]
		self.assertEqual(len(importer.dungeon_tiles(names, flag_war=True)), 8)

	def test_each_floor_lands_on_its_region(self):
		catalog = importer.dungeon_catalog(importer.dungeon_tiles(every_floor() + ctf_tiles() + flame_tiles(), flag_war=True), flag_war=True)
		self.assertEqual(
			[dungeon["sectorId"] for dungeon in catalog["dungeons"]],
			[0x8007, 0x8006, 0x8005, 0x8004, 0x8003, 0x8002, 0x8009, 0x8012]
		)
		floor = catalog["dungeons"][0]["floors"][0]
		self.assertEqual(floor["floorIndex"], 0)
		self.assertEqual(floor["prefix"], "qt_a01_floor01")
		self.assertEqual(floor["tiles"], ["126x125"])
		self.assertEqual(
			catalog["tilePaths"][0],
			"/assets/images/Media_extracted/minimap_d/jinsi/qt_a01_floor01_126x125.texture"
		)

	def test_default_ignores_event_floor(self):
		for extra in [[], ctf_tiles()]:
			tiles = importer.dungeon_tiles(every_floor() + flame_tiles() + extra)
			self.assertNotIn(0x8009, [d["sectorId"] for d in importer.dungeon_catalog(tiles)["dungeons"]])

	def test_flag_war_uses_the_event_floor(self):
		catalog = importer.dungeon_catalog(importer.dungeon_tiles(every_floor() + ctf_tiles() + flame_tiles(), flag_war=True), flag_war=True)
		floor = next(d for d in catalog["dungeons"] if d["sectorId"] == 0x8009)["floors"][0]
		self.assertEqual(floor["prefix"], "dhe_a01_floor01")
		self.assertEqual(floor["tiles"], ["127x128"])

	def test_flame_mountains_floor_lands_on_its_own_region(self):
		tiles = importer.dungeon_tiles(every_floor() + ctf_tiles() + flame_tiles())
		catalog = importer.dungeon_catalog(tiles)
		self.assertEqual([dungeon["sectorId"] for dungeon in catalog["dungeons"]][-1], 0x8012)
		floor = catalog["dungeons"][-1]["floors"][0]
		self.assertEqual(floor["directory"], "flame_dungeon")
		self.assertEqual(floor["prefix"], "flame_dungeon01")
		self.assertEqual(floor["floorLabel"], "FLAME_DUNGEON01")
		self.assertEqual(floor["tiles"], ["127x126"])
		self.assertIn(
			"/assets/images/Media_extracted/minimap_d/flame_dungeon/flame_dungeon01_127x126.texture",
			catalog["tilePaths"]
		)
		self.assertEqual(len([path for path in catalog["tilePaths"] if "minimap_d/jinsi/" in path]), 6)

	def test_a_missing_floor_stops_the_import(self):
		with self.assertRaises(SystemExit):
			importer.dungeon_catalog(importer.dungeon_tiles(every_floor()[:5] + flame_tiles()))
		with self.assertRaises(SystemExit):
			importer.dungeon_catalog(importer.dungeon_tiles(every_floor()))


if __name__ == "__main__":
	unittest.main()
