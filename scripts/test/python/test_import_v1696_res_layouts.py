"""
===========================================================================

test_import_v1696_res_layouts.py - interface art selection and cache

Synthetic archive names and bytes exercise publication without retail data.

===========================================================================
"""
import script_paths  # noqa: F401
import tempfile
import unittest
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
		self.assertTrue(importer.public_image("a.ddj").startswith("/assets/images/v1696/"))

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
			"interface/quick_slot/a.ddj", "icon/etc/summer_event_calendar.ddj", "icon/etc/mecro_0.ddj",
			"icon/etc/mail_box_black1.ddj", "icon/etc/itemmall_0.ddj", "icon/etc/location_1.ddj",
			"icon/item/etc/mall_buff_01.ddj", "icon/item/etc/moon_buff1.ddj", "icon/etc/green_battery_buff.ddj",
			"icon/etc/red_battery_buff.ddj", "icon/etc/event_probability_up.ddj", "interface/pet/a.ddj",
			"interface/title/a.ddj", "interface/macro/a.ddj", "interface/event/summer_day_7.ddj",
		}
		wanted, missing = importer.art_entries(names, [], [])
		self.assertEqual(set(wanted), names)
		self.assertEqual(missing, [])

	# ================
	# test_cache - a matching digest and PNG avoid another decode.
	# ================
	def test_cache(self):
		with tempfile.TemporaryDirectory() as folder:
			root = Path(folder)
			decoded = []
			# ================
			# decode - record a decode and stand in for the PNG writer.
			# ================
			def decode(data, target):
				decoded.append(data)
				target.parent.mkdir(parents=True, exist_ok=True)
				target.write_bytes(data)
			paths, cache, count = importer.publish_art(lambda _: b"a", ["a.ddj"], {}, decode, root)
			self.assertEqual(count, 1)
			self.assertEqual(decoded, [b"a"])
			self.assertEqual(importer.publish_art(lambda _: b"a", ["a.ddj"], cache, decode, root)[2], 0)
			self.assertEqual(decoded, [b"a"])
			self.assertEqual(importer.publish_art(lambda _: b"b", ["a.ddj"], cache, decode, root)[2], 1)
			self.assertEqual(decoded, [b"a", b"b"])
			old_cache = {paths[0]: "old-version:" + cache[paths[0]].split(":", 1)[1]}
			self.assertEqual(importer.publish_art(lambda _: b"a", ["a.ddj"], old_cache, decode, root)[2], 1)
			self.assertEqual(decoded, [b"a", b"b", b"a"])
			target = root / paths[0].lstrip("/")
			target.unlink()
			self.assertEqual(importer.publish_art(lambda _: b"a", ["a.ddj"], cache, decode, root)[2], 1)
			self.assertEqual(decoded, [b"a", b"b", b"a", b"a"])
			self.assertEqual(target.read_bytes(), b"a")
