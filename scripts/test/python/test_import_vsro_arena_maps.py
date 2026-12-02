"""
===========================================================================

test_import_vsro_arena_maps.py - the later regional M pages and their signs

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import unittest

import import_vsro_arena_maps as importer


def page_line(page_id, caption, picture="interface\\worldmap\\map\\map_war_star.ddj"):
	"""One later mapinfo row: the v1.150 cells, then the caption code."""
	cells = [str(page_id), "1", "name", picture] + ["0"] * 15
	return "\t".join(cells + [caption, "1", "xxx", ""])


def sign_line(sign_id, page_id, picture="interface\\worldmap\\map\\map_war_icon_flag.ddj"):
	"""One later localinfo row: the service column, then the v1.150 cells."""
	cells = ["1", str(sign_id), "2", picture, "a", "b", "c", "0", str(page_id)]
	return "\t".join(cells + ["-1"] * 2 + ["0"] * 9 + ["1", ""])


def zone_line(label_id, page_id, code):
	"""One later localinfo zone label: the service column, then its cells."""
	cells = ["1", str(label_id), "1", code, "map", "name", "label", "0", str(page_id)]
	cells += ["-1", "-1", "411", "291", "0", "0", "255", "255", "255"]
	return "\t".join(cells + ["1", "1", "1", ""])


class ArenaPageSetTests(unittest.TestCase):
	def test_reads_the_six_arena_pages_and_their_captions(self):
		lines = ["// header", page_line(5, "UIIT_STT_CONSTANTINOPLE")]
		lines += [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 12)]
		lines.append(page_line(12, "UIIT_STT_ALEX"))
		rows, captions = importer.local_pages(lines, importer.ARENA_PAGES)
		self.assertEqual([row[0] for row in rows], ["6", "7", "8", "9", "10", "11"])
		self.assertTrue(all(len(row) == importer.MAP_ROW_CELLS for row in rows))
		self.assertEqual(captions["9"], "UIIT_STT_BATTLE_ARENA_MAP_9")

	def test_a_missing_page_stops_the_import(self):
		lines = [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 11)]
		with self.assertRaises(SystemExit):
			importer.local_pages(lines, importer.ARENA_PAGES)

	def test_a_duplicate_page_stops_the_import(self):
		lines = [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 12)]
		lines.append(page_line(9, "UIIT_STT_BATTLE_ARENA_MAP_9"))
		with self.assertRaises(SystemExit):
			importer.local_pages(lines, importer.ARENA_PAGES)

	def test_a_row_with_another_sets_caption_stops_the_import(self):
		lines = [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 11)]
		lines.append(page_line(11, "UIIT_STT_GOD_TOGUI"))
		with self.assertRaises(SystemExit):
			importer.local_pages(lines, importer.ARENA_PAGES)

	def test_signs_drop_the_service_column_and_keep_the_arena_pages_only(self):
		signs = importer.page_signs([sign_line(97001, 10), sign_line(95002, 1001)], {"10"})
		self.assertEqual(len(signs), 1)
		self.assertEqual(signs[0][0], "97001")
		self.assertEqual(len(signs[0]), importer.SIGN_ROW_CELLS)


class ForgottenWorldPageSetTests(unittest.TestCase):
	def pages(self):
		lines = ["// header"]
		lines += [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 12)]
		lines.append(page_line(12, "UIIT_STT_ALEX"))
		lines += [
			page_line(13, "UIIT_STT_GOD_WRECK", "interface\\worldmap\\map\\map_ship_in.ddj"),
			page_line(14, "UIIT_STT_GOD_WRECK", "interface\\worldmap\\map\\map_ship_out.ddj"),
			page_line(15, "UIIT_STT_GOD_TOGUI", "interface\\worldmap\\map\\map_togui.ddj"),
		]
		lines.append(page_line(16, "UIIT_STT_GOD_OTHER"))
		return lines

	def test_takes_its_three_rows_and_no_other(self):
		rows, captions = importer.local_pages(self.pages(), importer.FORGOTTEN_WORLD_PAGES)
		self.assertEqual([row[0] for row in rows], ["13", "14", "15"])
		self.assertEqual(captions["13"], "UIIT_STT_GOD_WRECK")
		self.assertEqual(captions["14"], "UIIT_STT_GOD_WRECK")
		self.assertEqual(captions["15"], "UIIT_STT_GOD_TOGUI")
		self.assertTrue(all(len(row) == importer.MAP_ROW_CELLS for row in rows))

	def test_its_signs_keep_the_labels_and_the_gate(self):
		signs = importer.page_signs([
			zone_line(27000, 15, "SN_ZONE_32737_1"),
			sign_line(99100, 15, "interface\\worldmap\\dungeon\\map_world_iconwf.ddj"),
			sign_line(99101, 13),
			sign_line(97001, 10),
		], {"13", "14", "15"})
		self.assertEqual([(sign[0], sign[1]) for sign in signs], [("27000", "1"), ("99100", "2"), ("99101", "2")])
		self.assertTrue(all(len(sign) == importer.SIGN_ROW_CELLS for sign in signs))

	def test_a_caption_and_a_label_code_reach_the_strings(self):
		signs = [["27000", "1", "SN_ZONE_32737_1"] + ["0"] * 17]
		strings = importer.page_strings(
			{"15": "UIIT_STT_GOD_TOGUI"},
			signs,
			{"UIIT_STT_GOD_TOGUI": "Togui village"},
			{"SN_ZONE_32737_1": "Togui 1st camp"}
		)
		self.assertEqual(
			strings,
			{"UIIT_STT_GOD_TOGUI": "Togui village", "SN_ZONE_32737_1": "Togui 1st camp"}
		)

	def test_a_missing_caption_or_label_text_stops_the_import(self):
		signs = [["27000", "1", "SN_ZONE_32737_1"] + ["0"] * 17]
		with self.assertRaises(SystemExit):
			importer.page_strings({"15": "UIIT_STT_GOD_TOGUI"}, signs, {}, {"SN_ZONE_32737_1": "Togui 1st camp"})
		with self.assertRaises(SystemExit):
			importer.page_strings(
				{"15": "UIIT_STT_GOD_TOGUI"},
				signs,
				{"UIIT_STT_GOD_TOGUI": "Togui village"},
				{}
			)

	def test_only_a_page_picture_and_a_kind_2_signs_picture_are_published(self):
		rows = [["15", "1", "togui", "interface\\worldmap\\map\\map_togui.ddj"]]
		signs = [
			["27000", "1", "SN_ZONE_32737_1"],
			["99100", "2", "interface\\worldmap\\dungeon\\map_world_iconwf.ddj"],
			["99101", "2", "icon/etc/macro.ddj"],
		]
		self.assertEqual(
			importer.page_pictures(rows, signs),
			{"interface/worldmap/map/map_togui.ddj", "interface/worldmap/dungeon/map_world_iconwf.ddj"}
		)


if __name__ == "__main__":
	unittest.main()
