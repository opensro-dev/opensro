"""
===========================================================================

test_res_ui_layout.py - the later client's .2dt layouts and their art (#4245)

Builds .2dt files record by record, the way the archive's questlist and
questminilist are laid out, and checks the tree the reader keys from
them, the fields it carries, the files it refuses, and the art the
importer asks the archive for.

===========================================================================
"""

import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import struct
import unittest

from vsro import import_vsro_res_layouts as importer
from vsro import res_ui_layout as layout


"""
================
record

One 976-byte control record: its id path runs from the control up to the root.
================
"""
def record(
	path, type_, rect, class_name="", texture="", frame="", text="", color=0xFFFFFFFF, flags=0x10100,
	text_key="", uv=None,
):
	data = bytearray(layout.RECORD_BYTES)
	data[layout.TEXT_KEY_OFFSET:layout.TEXT_KEY_OFFSET + len(text_key)] = text_key.encode("latin-1")
	data[layout.CLASS_OFFSET:layout.CLASS_OFFSET + len(class_name)] = class_name.encode("latin-1")
	data[layout.FRAME_OFFSET:layout.FRAME_OFFSET + len(frame)] = frame.encode("latin-1")
	data[layout.TEXTURE_OFFSET:layout.TEXTURE_OFFSET + len(texture)] = texture.encode("latin-1")
	encoded = text.encode(layout.TEXT_CODEC)
	data[layout.TEXT_OFFSET:layout.TEXT_OFFSET + len(encoded)] = encoded
	struct.pack_into("<i", data, layout.TYPE_OFFSET, type_)
	struct.pack_into(f"<{len(path)}i", data, layout.PATH_OFFSET, *path)
	struct.pack_into("<I", data, layout.COLOR_OFFSET, color)
	struct.pack_into("<4i", data, layout.RECT_OFFSET, *rect)
	if uv is not None:
		struct.pack_into("<8f", data, layout.UV_OFFSET, *uv)
	struct.pack_into("<I", data, layout.FLAGS_OFFSET, flags)
	return bytes(data)


def file_of(*records):
	return struct.pack("<I", len(records)) + b"".join(records)


# The tracker's shape: a root, two slots, each slot's fold button and text.
TRACKER = file_of(
	record([173], 18, [702, 267, 324, 93], "CNIFMiniQuestWnd"),
	record([115, 173], 8, [702, 267, 324, 30], "CNIFMiniQuestSlot", "interface\\quest\\qst_list_background.ddj"),
	record(
		[56, 115, 173], 4, [750, 275, 12, 12], texture="interface\\Quest\\qst_list_close_button.ddj",
		text_key="UIIS_CTL_CANCEL"
	),
	record([57, 115, 173], 5, [768, 274, 251, 16], text="진행중", color=0xFFFFF9BA, flags=0x10000),
	record([121, 173], 8, [702, 327, 324, 30], "CNIFMiniQuestSlot", "interface\\quest\\qst_list_background.ddj"),
	record([56, 121, 173], 4, [750, 335, 12, 12], texture="interface\\Quest\\qst_list_close_button.ddj"),
)


class ReadLayoutTest(unittest.TestCase):
	# ================
	# test_controls_key_by_their_path_below_the_root - preserve the control tree.
	# ================
	def test_controls_key_by_their_path_below_the_root(self):
		read = layout.read_layout("questminilist", TRACKER)
		self.assertEqual((read["format"], read["version"], read["root"]), ("res-ui-layout", 2, "173"))
		controls = {control["key"]: control for control in read["controls"]}
		self.assertEqual(list(controls), ["173", "115", "115/56", "115/57", "121", "121/56"])
		self.assertEqual(controls["173"]["children"], ["115", "121"])
		self.assertEqual(controls["115"]["children"], ["115/56", "115/57"])
		self.assertEqual((controls["121/56"]["parent"], controls["121/56"]["id"]), ("121", 56))
		self.assertIsNone(controls["173"]["parent"])

	def test_fields_carry_the_record(self):
		controls = {control["key"]: control for control in layout.read_layout("questminilist", TRACKER)["controls"]}
		text = controls["115/57"]
		self.assertEqual((text["type"], text["rect"], text["text"]), (5, [768, 274, 251, 16], "진행중"))
		self.assertEqual((text["color"], text["flags"]), (0xFFFFF9BA, 0x10000))
		self.assertEqual(controls["115"]["className"], "CNIFMiniQuestSlot")
		# Archive paths fold to the published tree's slashes and case.
		self.assertEqual(controls["115/56"]["texture"], "interface/quest/qst_list_close_button.ddj")
		# The caption's text key sits after the texture slot, apart from it.
		self.assertEqual(controls["115/56"]["textKey"], "UIIS_CTL_CANCEL")
		self.assertEqual(controls["115/57"]["textKey"], "")

	def test_refuses_a_broken_file(self):
		root = record([173], 18, [0, 0, 1, 1])
		cases = {
			"size": file_of(root)[:-1],
			"orphan": file_of(root, record([56, 115, 173], 4, [0, 0, 1, 1])),
			"second root": file_of(root, record([174], 18, [0, 0, 1, 1])),
			"other root": file_of(root, record([115, 174], 8, [0, 0, 1, 1])),
			"twice": file_of(root, record([115, 173], 8, [0, 0, 1, 1]), record([115, 173], 8, [0, 0, 1, 1])),
			"no id": file_of(root, record([], 8, [0, 0, 1, 1])),
		}
		for name, data in cases.items():
			with self.subTest(name), self.assertRaises(ValueError):
				layout.read_layout("broken", data)

	def test_art_lists_textures_and_frames_once(self):
		read = layout.read_layout("questminilist", TRACKER)
		self.assertEqual(layout.layout_art(read), ([
			"interface/quest/qst_list_background.ddj",
			"interface/quest/qst_list_close_button.ddj",
		], []))

	# ================
	# test_comma_separated_art - tree-view pieces publish separately without changing the raw field.
	# ================
	def test_comma_separated_art(self):
		frame = "interface/making/folder.ddj, interface/making/plus.ddj, interface/making/minus.ddj"
		texture = "interface/a.ddj, interface/b.ddj,  "
		data = file_of(record([1], 23, [0, 0, 1, 1], texture=texture, frame=frame))
		read = layout.read_layout("tree", data)
		self.assertEqual(read["controls"][0]["frame"], frame)
		self.assertEqual(read["controls"][0]["texture"], texture)
		self.assertEqual(layout.layout_art(read), (
			["interface/a.ddj", "interface/b.ddj"],
			["interface/making/folder.ddj", "interface/making/minus.ddj", "interface/making/plus.ddj"],
		))

	# ================
	# test_a_short_ancestor_path_completes_from_its_parent - resolve a truncated path.
	# ================
	def test_a_short_ancestor_path_completes_from_its_parent(self):
		root = record([173], 18, [0, 0, 1, 1])
		slot = record([115, 173], 8, [0, 0, 1, 1])
		# A control nested below the slot whose own path stops at the slot:
		# the five-cell field has no room for the root, as the Collection
		# Book's item slots lay theirs out.
		deep = record([900, 115], 4, [0, 0, 1, 1])
		controls = {
			control["key"]: control for control in layout.read_layout("short", file_of(root, slot, deep))["controls"]
		}
		self.assertEqual(list(controls), ["173", "115", "115/900"])
		self.assertEqual(controls["115/900"]["parent"], "115")
		self.assertEqual(controls["115"]["children"], ["115/900"])

	# ================
	# test_a_deep_control_completes_a_nested_ancestor - preserve nested ancestry.
	# ================
	def test_a_deep_control_completes_a_nested_ancestor(self):
		# Six levels under a slot: the record's five-cell path stops at 56,
		# whose own key is "115/56" (not a root child), so the ancestor is
		# resolved by its key's last segment.
		parts = [
			record([173], 18, [0, 0, 1, 1]),
			record([115, 173], 8, [0, 0, 1, 1]),
			record([56, 115, 173], 8, [0, 0, 1, 1]),
			record([57, 56, 115, 173], 8, [0, 0, 1, 1]),
			record([58, 57, 56, 115], 8, [0, 0, 1, 1]),
			record([59, 58, 57, 56], 8, [0, 0, 1, 1]),
		]
		controls = {
			control["key"]: control for control in layout.read_layout("deep", file_of(*parts))["controls"]
		}
		self.assertEqual(controls["115/56/57/58/59"]["parent"], "115/56/57/58")
		self.assertEqual(controls["115/56/57/58"]["parent"], "115/56/57")

	def test_an_ambiguous_ancestor_id_refuses(self):
		# The same control id 56 under two slots: a path that stops at 56
		# cannot say which one, so it refuses instead of guessing.
		parts = [
			record([173], 18, [0, 0, 1, 1]),
			record([115, 173], 8, [0, 0, 1, 1]),
			record([116, 173], 8, [0, 0, 1, 1]),
			record([56, 115, 173], 8, [0, 0, 1, 1]),
			record([56, 116, 173], 8, [0, 0, 1, 1]),
			record([59, 56], 8, [0, 0, 1, 1]),
		]
		with self.assertRaisesRegex(ValueError, "ambiguous"):
			layout.read_layout("ambiguous", file_of(*parts))

	# ================
	# test_versions_and_uv - v2 adds UVs while v1 keeps its legacy fields.
	# ================
	def test_versions_and_uv(self):
		uv = [0.1, 0.5, 0.75, 0.5, 0.75, 1, 0.25, 1]
		data = file_of(record([1], 1, [0, 0, 1, 1], text_key="UIIT_TEST", uv=uv))
		read = layout.read_layout("uv", data)
		self.assertEqual((read["version"], read["reparented"]), (2, []))
		self.assertEqual((read["controls"][0]["uv"], read["controls"][0]["textKey"]), (uv, "UIIT_TEST"))
		legacy = layout.read_layout("tracker", TRACKER, version=1)
		self.assertEqual(list(legacy), ["format", "version", "name", "root", "controls"])
		self.assertEqual(list(legacy["controls"][0]), [
			"key", "id", "parent", "children", "type", "className", "rect", "frame", "texture", "text",
			"textKey", "color", "flags", "rootWord",
		])
		self.assertEqual(legacy["version"], 1)
		for version, lenient in ((1, True), (3, False)):
			with self.assertRaises(ValueError):
				layout.read_layout("bad", data, version=version, lenient=lenient)

	# ================
	# test_lenient_tree_repairs - preserve and record misplaced controls.
	# ================
	def test_lenient_tree_repairs(self):
		rect = [0, 0, 1, 1]
		parts = [record(path, 1, rect) for path in (
			[1], [2], [3, 99], [4, 1], [5, 4, 1], [6, 1], [5, 6, 1],
			[7, 5], [4, 1], [8, 3], [9, 10, 1], [10, 1],
		)]
		with self.assertRaises(ValueError):
			layout.read_layout("strict", file_of(*parts))
		read = layout.read_layout("lenient", file_of(*parts), lenient=True)
		self.assertEqual(read["reparented"], ["2", "3", "7", "4@8", "9"])
		self.assertEqual(len(read["controls"]), len(parts))
		controls = {control["key"]: control for control in read["controls"]}
		self.assertEqual(controls["3/8"]["parent"], "3")
		self.assertEqual(controls["4@8"]["parent"], "1")
		self.assertEqual(controls["9"]["parent"], "1")
		for key in read["reparented"]:
			self.assertIn(key, controls["1"]["children"])
		for broken in (file_of(), file_of(record([], 1, rect)), file_of(parts[0])[:-1]):
			with self.assertRaises(ValueError):
				layout.read_layout("broken", broken, lenient=True)


class ArtEntriesTest(unittest.TestCase):
	NAMES = {
		"interface/quest/qst_world_button.ddj",
		"interface/quest/qst_world_button_focus.ddj",
		"interface/quest/qst_world_button_press.ddj",
		"interface/frame/mframe_wnd_1.ddj",
		"interface/frame/mframe_wnd_2.ddj",
		"interface/frame/other.ddj",
		"interface/ifcommon/bg_tile/com_bg_tile_a.ddj",
	}

	def test_faces_and_frame_pieces_come_along(self):
		wanted = importer.art_entries(
			self.NAMES,
			["interface/quest/qst_world_button.ddj"],
			["interface/frame/mframe_wnd_", "interface/ifcommon/bg_tile/com_bg_tile_a.ddj"],
		)
		self.assertEqual(wanted, sorted([
			"interface/quest/qst_world_button.ddj",
			"interface/quest/qst_world_button_focus.ddj",
			"interface/quest/qst_world_button_press.ddj",
			"interface/frame/mframe_wnd_1.ddj",
			"interface/frame/mframe_wnd_2.ddj",
			"interface/ifcommon/bg_tile/com_bg_tile_a.ddj",
		]))

	def test_missing_art_refuses(self):
		for textures, frames in ((["interface/quest/none.ddj"], []), ([], ["interface/frame/none_"])):
			with self.subTest(textures + frames), self.assertRaises(SystemExit):
				importer.art_entries(self.NAMES, textures, frames)

	def test_public_image_is_the_extraction_layout(self):
		self.assertEqual(
			importer.public_image("interface/quest/qst_sub_window.ddj"),
			"assets/images/Media_extracted/interface/quest/qst_sub_window.texture",
		)

	def test_the_collection_book_windows_and_their_code_art_are_listed(self):
		for name in ("nifcollectionwnd", "nifcollectionitemstory", "nifcollectionmsgbox"):
			self.assertIn(name, importer.LAYOUTS)
		for path in (
			"interface/ifcommon/com_collection_deco_window.ddj",
			"interface/ifcommon/com_collection_effect.ddj",
		):
			self.assertIn(path, importer.SWAPPED_ART)

	def test_the_recall_roster_window_and_its_selected_row_art_are_listed(self):
		self.assertIn("nifsummonpartyuserwnd", importer.LAYOUTS)
		self.assertIn("interface/ifcommon/com_bar01select_", importer.SWAPPED_FRAMES)


if __name__ == "__main__":
	unittest.main()
