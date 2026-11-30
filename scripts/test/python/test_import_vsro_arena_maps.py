"""
===========================================================================

test_import_vsro_arena_maps.py - the arena pages and their signs

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import unittest

import import_vsro_arena_maps as importer


def page_line(page_id, caption):
	"""One later mapinfo row: the v1.150 cells, then the caption code."""
	cells = [str(page_id), "1", "name", "interface\\worldmap\\map\\map_war_star.ddj"] + ["0"] * 15
	return "\t".join(cells + [caption, "1", "xxx", ""])


def sign_line(sign_id, page_id):
	"""One later localinfo row: the service column, then the v1.150 cells."""
	cells = ["1", str(sign_id), "2", "interface\\worldmap\\map\\map_war_icon_flag.ddj", "a", "b", "c", "0", str(page_id)]
	return "\t".join(cells + ["-1"] * 2 + ["0"] * 9 + ["1", ""])


class ArenaPagesTest(unittest.TestCase):
	def test_reads_the_six_arena_pages_and_their_captions(self):
		lines = ["// header", page_line(5, "UIIT_STT_CONSTANTINOPLE")]
		lines += [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 12)]
		lines.append(page_line(12, "UIIT_STT_ALEX"))
		rows, captions = importer.arena_pages(lines)
		self.assertEqual([row[0] for row in rows], ["6", "7", "8", "9", "10", "11"])
		self.assertTrue(all(len(row) == importer.MAP_ROW_CELLS for row in rows))
		self.assertEqual(captions["9"], "UIIT_STT_BATTLE_ARENA_MAP_9")

	def test_a_missing_page_stops_the_import(self):
		lines = [page_line(page, f"UIIT_STT_BATTLE_ARENA_MAP_{page}") for page in range(6, 11)]
		with self.assertRaises(SystemExit):
			importer.arena_pages(lines)

	def test_signs_drop_the_service_column_and_keep_the_arena_pages_only(self):
		signs = importer.arena_signs([sign_line(97001, 10), sign_line(95002, 1001)], {"10"})
		self.assertEqual(len(signs), 1)
		self.assertEqual(signs[0][0], "97001")
		self.assertEqual(len(signs[0]), importer.SIGN_ROW_CELLS)


if __name__ == "__main__":
	unittest.main()
