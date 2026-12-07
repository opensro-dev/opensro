"""
===========================================================================

test_arabia_map_tiles.py - Arabia's M map and minimap tiles

The import owns the tiles the variant lacks and swaps the ones it holds,
keeping the native bytes so the off path restores them instead of
deleting native map art.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import unittest
from unittest import mock

from content import arabia_map_tiles as arabia
from core import sro_pk2

# Region 0x5a50: x 0x50 = 80, y 0x5a = 90; 0x8001 is a dungeon id.
OUTDOOR, DUNGEON = (90 << 8) | 80, 0x8001
BOX = (78, 92, 81, 89)
TILE = "interface/worldmap/map/map_world_78x92.ddj"


# ================
# later_media
#
# A later Media archive holding files ({path: bytes}) and its index by
# archive path, as the import reads it.
# ================
def later_media(files):
	media = pk2_fixture.archive_bytes(files)
	return media, {entry.path.replace("\\", "/").lower(): entry for entry in sro_pk2.read_directory(media)}


class MapTiles(unittest.TestCase):
	def test_paths_cover_outdoor_regions_only(self):
		paths = arabia.map_tile_paths({OUTDOOR: "a", DUNGEON: "b"}, BOX)
		self.assertEqual(paths, ["minimap/80x90.ddj", TILE])

	def test_owned_replaced_and_restored(self):
		variant = pk2_fixture.scratch_variant(self, {"Media/" + TILE: b"native"})
		media, index = later_media({"minimap/80x90.ddj": b"mini", TILE: b"later"})
		owned, replaced = arabia.import_map_tiles(media, index, variant, list(index))
		# A second on run changes nothing.
		arabia.import_map_tiles(media, index, variant, list(index))
		self.assertEqual(owned, ["Media/minimap/80x90.ddj"])
		self.assertEqual(replaced, ["Media/" + TILE])
		self.assertEqual(variant.read("Media/" + TILE), b"later")
		arabia.restore_map_tiles(variant, {"replacedTiles": replaced})
		self.assertEqual(variant.read("Media/" + TILE), b"native")
		self.assertIsNone(variant.laid_file("Media/" + TILE))

	# ================
	# test_an_earlier_layers_tile_comes_back
	#
	# A tile an earlier layer laid is kept once before Arabia's replaces
	# it, so a rerun keeps the earlier bytes, not the later art, and the
	# off path lays them back.
	# ================
	def test_an_earlier_layers_tile_comes_back(self):
		variant = pk2_fixture.scratch_variant(self)
		variant.write("Media/" + TILE, b"alexandria")
		media, index = later_media({TILE: b"later"})
		_, replaced = arabia.import_map_tiles(media, index, variant, list(index))
		arabia.import_map_tiles(media, index, variant, list(index))
		self.assertEqual(variant.read("Media/" + TILE), b"later")
		arabia.restore_map_tiles(variant, {"replacedTiles": replaced})
		self.assertEqual(variant.read("Media/" + TILE), b"alexandria")

	def test_label_rows_keep_arabia_overview_rows(self):
		def later(key, kind, destination, page, x, y):
			return ["1", key, kind, "SN_ZONE_" + key if kind == "1" else r"interface\worldmap\map\city_bagdad.ddj",
				"", "", "", destination, page, str(x), str(y)] + ["0"] * 13
		npc = later("99644", "2", "0", "0", 80, 90)  # an Arabia field NPC
		npc[3] = r"interface\worldmap\map\xy_npc.ddj"
		rows = [
			later("22010", "1", "0", "0", 80, 90),  # Arabia name on the overview
			later("100000", "2", "18", "0", 80, 90),  # badge to an unpublished page
			later("11001", "1", "0", "1", 80, 90),  # a town page's label
			later("23000", "1", "0", "0", 168, 97),  # not an Arabia region
			later("26000", "1", "0", "0", 80, 90),  # the native table holds it
			npc,
		]
		pins = arabia.map_label_rows(rows, {OUTDOOR: "a"}, {"26000"}, {"0", "1"})
		self.assertEqual([row[0] for row in pins], ["22010", "100000"])
		self.assertTrue(all(len(row) == 20 for row in pins))
		self.assertEqual(pins[1][6], "0", "no page to open, no click")

	def test_baghdad_page_comes_with_its_pins(self):
		def later(key, kind, destination, page, x, y):
			return ["1", key, kind, "SN_ZONE_" + key, "", "", "", destination, page, str(x), str(y)] + ["0"] * 13
		badge = later("100000", "2", "18", "0", 80, 90)
		badge[3] = r"interface\worldmap\map\city_bagdad.ddj"
		npc = later("99600", "2", "0", "18", -1, -1)
		npc[3] = r"interface\worldmap\map\xy_npc.ddj"
		pins = [badge, later("99214", "1", "0", "18", -1, -1), later("99300", "1", "0", "17", -1, -1), npc]
		page = ["18", "1", "Baghdad", r"interface\worldmap\map\map_bagdad.ddj"] + ["1"] * 15 + ["xxx", "TITLE", "1", "xxx", "1.0"]
		other = ["19", "1", "Dungeon", r"interface\worldmap\map\map_bagdad_dungeon.ddj"] + ["1"] * 15
		rows = arabia.map_page_rows([page, other], pins, {OUTDOOR: "a"}, {"0", "1"})
		self.assertEqual(rows, [page[:19]], "only the page an Arabia badge opens, in the v1.150 width")
		kept = arabia.map_label_rows(pins, {OUTDOOR: "a"}, set(), {"0", "1", "18"}, {"18"})
		self.assertEqual([row[0] for row in kept], ["100000", "99214", "99600"])
		self.assertEqual(kept[0][6], "18", "the badge opens the town page")

	def test_import_drops_a_prior_overview_npc_pin(self):
		def later(key, kind, destination, page, x, y):
			return ["1", key, kind, "SN_ZONE_" + key, "", "", "", destination, page, str(x), str(y)] + ["0"] * 13

		def table(rows):
			return b"\xff\xfe" + ("\r\n".join("\t".join(row) for row in rows) + "\r\n").encode("utf-16-le")

		npc = later("99644", "2", "0", "0", 80, 90)
		npc[3] = r"interface\worldmap\map\xy_npc.ddj"
		source = ("\t".join(npc) + "\r\n").encode("utf-16-le")
		native_pin = ["11001", "1", "SN_ZONE_11001"] + ["0"] * 17
		stale_pin = ["99644", "2", r"interface\worldmap\map\xy_npc.ddj"] + ["0"] * 17
		variant = pk2_fixture.scratch_variant(self)
		pk2_fixture.lay_tables(variant, {
			arabia.LOCALINFO: table([native_pin, stale_pin]),
			arabia.TEXT_NAMES: table([["1", "SN_ZONE_11001"] + [""] * 9]),
			arabia.MAPINFO: table([["0", "0", "world"]]),
		})
		archive = arabia.later_tables.Archive.of({arabia.LOCALINFO: source})
		with mock.patch.object(arabia.later_tables.Archive, "media", return_value=archive), \
				mock.patch.object(arabia, "label_texts", return_value=[]):
			pins, _texts, _images, _pages = arabia.import_map_labels(
				None, {}, variant, {OUTDOOR: "a"}, {"99644"})
		rows = arabia.table_rows(variant.read(pk2_fixture.text_path(arabia.LOCALINFO)))
		self.assertEqual(pins, [])
		self.assertEqual([row[0] for row in rows], ["11001"])

	def test_remove_drops_an_added_page(self):
		native = "0\t0\tworld\r\n"
		raw = b"\xff\xfe" + native.encode("utf-16-le")
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({arabia.MAPINFO: raw}))
		game_path = pk2_fixture.text_path(arabia.MAPINFO)
		variant.write(game_path, arabia.append_rows(raw, [["18", "1", "Baghdad"]]))
		arabia.remove_map_labels(variant, {"mapPages": ["18"]})
		self.assertEqual(variant.read(game_path), raw)

	def test_later_text_reads_utf16_without_bom(self):
		line = ["1", "9669", "SN_ZONE_26000_15", "K", "0", "0", "0", "0", "0", "Expeditionary Force Outpost"]
		raw = ("\t".join(line) + "\n").encode("utf-16-le")
		self.assertEqual(arabia.later_rows(raw)[0][arabia.LATER_TEXT_ENGLISH], "Expeditionary Force Outpost")


	def test_labels_keep_a_line_break_inside_a_description(self):
		# A description cell holds a bare LF; rows end in CR LF. Adding and
		# removing the map texts must leave that row's bytes as they were.
		native = "﻿1\tSN_ITEM\tK\t\tline one\nline two\t\t\t\tItem\t\t\r\n"
		raw = native.encode("utf-16-le")
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({arabia.TEXT_NAMES: raw}))
		game_path = pk2_fixture.text_path(arabia.TEXT_NAMES)
		row = ["1", "SN_ZONE_22010"] + ["Arabia"] * 9
		variant.write(game_path, arabia.append_rows(variant.read(game_path), [row]))
		self.assertTrue(variant.read(game_path).startswith(raw))
		arabia.remove_map_labels(variant, {"mapTexts": ["SN_ZONE_22010"]})
		self.assertEqual(variant.read(game_path), raw)

if __name__ == "__main__":
	unittest.main()
