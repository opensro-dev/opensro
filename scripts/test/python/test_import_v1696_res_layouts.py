"""
===========================================================================

test_import_v1696_res_layouts.py - interface art selection and the index

Synthetic archive names and bytes exercise publication without retail data.

===========================================================================
"""
import script_paths  # noqa: F401
import json
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from vsro import import_v1696_res_layouts as importer


class InterfaceArtTest(unittest.TestCase):
	"""The authored layouts and curated art select only available files."""

	# ================
	# test_layouts - the executable list has no duplicate or dead tournament data.
	# ================
	def test_layouts(self):
		self.assertEqual(len(importer.LAYOUTS), 102)
		self.assertEqual(len(set(importer.LAYOUTS)), 102)
		self.assertFalse(any(name.startswith("tournament_") for name in importer.LAYOUTS))

	# ================
	# test_art_selection - authored art includes existing faces and frame pieces.
	# ================
	def test_art_selection(self):
		names = {"a.ddj", "a_focus.ddj", "prefix_1.ddj", "frame_1.ddj", "tile.ddj"}
		wanted, missing = importer.art_entries(
			names, ["a.ddj", "prefix_", "missing.ddj"], ["frame_", "tile.ddj"], (),
		)
		self.assertEqual(wanted, sorted(names))
		self.assertEqual(missing, ["missing.ddj"])
		with self.assertRaises(SystemExit):
			importer.art_entries(names, [], [], ("none*.ddj",))

	# ================
	# test_tab_faces - either authored state includes the available sibling faces.
	# ================
	def test_tab_faces(self):
		names = {"tab_off.ddj", "tab_off_focus.ddj", "tab_on.ddj", "tab_on_press.ddj"}
		for authored in ("tab_off.ddj", "tab_on.ddj"):
			with self.subTest(authored=authored):
				wanted, missing = importer.art_entries(names, [authored], [], ())
				self.assertEqual(wanted, sorted(names))
				self.assertEqual(missing, [])

	# ================
	# test_attendance_art - the exe-formatted digits and months are selected
	# without any layout naming them (0xd4b450 / 0xd27090 formats them).
	# ================
	def test_attendance_art(self):
		names = {"interface/event/summer_day_7.ddj", "interface/event/summer_holiday_9.ddj"}
		wanted, missing = importer.art_entries(names, [], (), importer.ATTENDANCE_ART)
		self.assertEqual(wanted, sorted(names))
		self.assertEqual(missing, [])

	# ================
	# test_tab_faces - either authored state includes the available sibling faces.
	# ================
	def test_tab_faces(self):
		names = {"tab_off.ddj", "tab_off_focus.ddj", "tab_on.ddj", "tab_on_press.ddj"}
		for authored in ("tab_off.ddj", "tab_on.ddj"):
			with self.subTest(authored=authored):
				wanted, missing = importer.art_entries(names, [authored], [], ())
				self.assertEqual(wanted, sorted(names))
				self.assertEqual(missing, [])

	# ================
	# test_worldmap_chrome - exact names are allowed while expansions refuse.
	# ================
	def test_worldmap_chrome(self):
		names = {"interface/worldmap/x.ddj", "interface/worldmap/x_focus.ddj"}
		wanted, missing = importer.art_entries(names, ["interface/worldmap/x.ddj"], [], ())
		self.assertEqual(wanted, sorted(names))
		self.assertEqual(missing, [])
		for textures, frames, patterns in (
			(["interface/worldmap/"], [], ()),
			([], ["interface/worldmap/"], ()),
			([], [], ("interface/worldmap/*.ddj",)),
			([], [], ("interface/*.ddj",)),
		):
			with self.subTest(textures=textures, frames=frames, patterns=patterns), self.assertRaises(SystemExit):
				importer.art_entries(names, textures, frames, patterns)
		loading = {"interface/loading_screen.ddj"}
		self.assertEqual(importer.art_entries(loading, list(loading), [], ())[0], sorted(loading))
		with self.assertRaises(SystemExit):
			importer.art_entries(loading, ["interface/loading"], [], ())

	# ================
	# test_curated_patterns - each HUD pattern selects its representative art.
	# ================
	def test_curated_patterns(self):
		names = {
			"interface/underbar/a.ddj", "interface/minimap/a.ddj", "interface/ifcommon/window_all.ddj",
			"interface/ifcommon/com_job_hunter_icon.ddj", "interface/ifcommon/com_job_teaf_icon.ddj",
			"interface/ifcommon/com_kindred_china16.ddj", "interface/ifcommon/com_kindred_europe16.ddj",
			"interface/quick_slot/a.ddj", "icon/etc/summer_event_calendar.ddj", "icon/etc/mecro_0.ddj",
			"icon/etc/mail_box_black1.ddj", "icon/etc/itemmall_0.ddj", "icon/etc/location_1.ddj",
			"icon/item/etc/mall_buff_01.ddj", "icon/item/etc/moon_buff1.ddj", "icon/etc/green_battery_buff.ddj",
			"icon/etc/red_battery_buff.ddj", "icon/etc/event_probability_up.ddj", "interface/pet/a.ddj",
			"interface/title/a.ddj", "interface/macro/a.ddj", "interface/making/a.ddj", "interface/event/summer_day_7.ddj",
			"interface/ifcommon/com_orange_grad_gage.ddj",
		}
		wanted, missing = importer.art_entries(names, [], [])
		self.assertEqual(set(wanted), names)
		self.assertEqual(missing, [])

	# ================
	# test_shared_stems_stay_below_interface - a v1.150 twin outside interface/
	# is decoded under v1.696, never named in the index the client refuses.
	# ================
	def test_shared_stems_stay_below_interface(self):
		entries = ["interface/a/same.ddj", "icon/skillmastery/europe/eu_bard.ddj"]
		with mock.patch.object(importer.art, "is_twin", return_value=True):
			decode, shared = importer.art.split_twins(lambda entry: b"", entries, (), importer.interface_twin)
		self.assertEqual(decode, ["icon/skillmastery/europe/eu_bard.ddj"])
		self.assertEqual(shared, ["interface/a/same"])

	# ================
	# test_index_names_shared_stems - the index lists the set's twins and no cache.
	# ================
	def test_index_names_shared_stems(self):
		with tempfile.TemporaryDirectory() as folder:
			root = Path(folder)
			layout = {"name": "minimap", "controls": []}
			importer.publish_layouts([layout], ["/assets/images/v1696/a.png"], [], ["interface/same"], root)
			index = json.loads((root / importer.LAYOUT_ROOT / importer.INDEX_FILE).read_text(encoding="utf-8"))
			self.assertEqual(index["shared"], ["interface/same"])
			self.assertEqual(index["published"], ["/assets/data/res-ui-v1696/minimap.json", "/assets/images/v1696/a.png"])
			self.assertNotIn("sources", index)
