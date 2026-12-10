"""
===========================================================================

test_quest_marker_import.py - the v1.696 quest marker art layer

Port-only, later-native (v1.696). The layer seeds the eight coloured
marker resources (quest_mark_* "?", ex_mark_* "!") into the resource
closure walk whenever the v1.696 client root is set, records what the
walk laid, drops what a later build no longer names and removes all of
it without the root. Resource bytes and pin checking belong to their
own suites (the closure walk's and pin_file's).

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)

import pk2_fixture
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import quest_marker_import as markers

# What a closure walk records for one laid file.
LAID = "Data/res/etc/quest_mark_b.bsr"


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
# QuestMarkerImportTest
# ================
class QuestMarkerImportTest(unittest.TestCase):
	# ================
	# patched
	#
	# The archive boundary: no pin check, no archive, and a closure walk
	# that lays each named file through the variant writer.
	# ================
	def patched(self, laid):
		for patch in (
			mock.patch.object(markers.pin_file, "require_pinned_archives"),
			mock.patch.object(markers.avatars, "open_archives", return_value=({}, {"Data": "h"})),
		):
			patch.start()
			self.addCleanup(patch.stop)

		def walk(seeds, variant, archives, posture=None):
			for game_path in laid:
				variant.write(game_path, b"later")
			return [record(game_path) for game_path in laid]
		closure = mock.patch.object(markers.shared, "copy_resource_closure", side_effect=walk)
		self.addCleanup(closure.stop)
		return closure.start()

	# ================
	# test_seeds_the_eight_markers
	# ================
	def test_seeds_the_eight_markers(self):
		with tempfile.TemporaryDirectory() as temp:
			native, output = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			closure = self.patched([LAID])
			summary = markers.add_quest_markers(native, output, {markers.build_env.V1696_ROOT_ENV: temp})
			seeds = closure.call_args.args[0]
			self.assertEqual(seeds, {("Data", f"res/etc/{glyph}_{colour}.bsr")
				for glyph in ("quest_mark", "ex_mark") for colour in "ybgr"})
			self.assertTrue(summary["enabled"])
			self.assertEqual(summary["assets"], [record(LAID)])
			self.assertTrue((output / markers.MARKER).exists())

	# ================
	# test_rebuild_drops_and_off_removes
	#
	# A rebuild that no longer lays a file removes it; a build without
	# the client root removes every recorded file and the marker, and
	# opens no archive.
	# ================
	def test_rebuild_drops_and_off_removes(self):
		with tempfile.TemporaryDirectory() as temp:
			native, output = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			on = {markers.build_env.V1696_ROOT_ENV: temp}
			dropped = "Particles/npc/question_mark_b.efp"
			self.patched([LAID, dropped])
			markers.add_quest_markers(native, output, on)
			self.assertTrue(laid(output, dropped).exists())

			self.patched([LAID])
			markers.add_quest_markers(native, output, on)
			self.assertFalse(laid(output, dropped).exists())
			self.assertTrue(laid(output, LAID).exists())

			with mock.patch.object(markers.avatars, "open_archives") as opened:
				self.assertFalse(markers.add_quest_markers(native, output, {})["enabled"])
			opened.assert_not_called()
			self.assertFalse(laid(output, LAID).exists())
			self.assertFalse((output / markers.MARKER).exists())


if __name__ == "__main__":
	unittest.main()
