"""
===========================================================================
test_styria_import.py - the Styria Clash arena map layer (#3272).

Port-only, not native. The layer is the later-world engine's region
merge over the four RN_ARENA_JOB_WAR regions, with no population: these
tests pin what is its own - which regions it admits, the marker its
empty monster pass writes, and the off path that reaps what an on build
enrolled and reads no archive.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import later_world_import
from content import styria_import as styria


# ================
# region_rows
#
# regioncode rows (service, id, code) for the given ids under one code.
# ================
def region_rows(ids, code=styria.REGION_CODE):
	return [["1", str(region_id), code] for region_id in ids]


# ================
# StyriaImportTest
# ================
class StyriaImportTest(unittest.TestCase):
	def test_admits_exactly_the_four_arena_regions(self):
		rows = region_rows(styria.ARENA_REGIONS) + region_rows([25000], "RN_OTHER")
		self.assertEqual(styria.arena_regions(rows), list(styria.ARENA_REGIONS))

	def test_refuses_a_client_with_another_region_set(self):
		with self.assertRaisesRegex(ValueError, "not"):
			styria.arena_regions(region_rows(styria.ARENA_REGIONS[:3]))

	def test_refuses_a_dungeon_region(self):
		with self.assertRaisesRegex(ValueError, "dungeon"):
			styria.arena_regions(region_rows(list(styria.ARENA_REGIONS) + [0x8000 | 5]))

	def test_off_reaps_what_the_marker_enrolled_and_reads_no_archive(self):
		with tempfile.TemporaryDirectory() as temp:
			native, out = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			out.mkdir()
			record = {"files": [], "sectors": [], "regions": list(styria.ARENA_REGIONS), "prefixes": []}
			(out / styria.MARKER).write_text(json.dumps({"enabled": True, "regionMerge": record}))
			# The engine's own reaps are later_world_import's tests; this pins
			# that the layer hands them its spec and the enrolled record.
			with mock.patch.dict(os.environ, {styria.FLAG: ""}), \
				mock.patch.object(later_world_import, "reap_regions") as reap, \
				mock.patch.object(later_world_import, "reap_monsters") as reap_kinds, \
				mock.patch.object(later_world_import, "merge_world") as merge:
				self.assertEqual(styria.add_styria(native, out, v1696_root=None), {"enabled": False})
			reap.assert_called_once()
			self.assertEqual(reap.call_args.args[1], record)
			reap_kinds.assert_called_once()
			self.assertIs(reap_kinds.call_args.args[0], styria.SPEC)
			merge.assert_not_called()

	def test_the_map_path_reads_the_arena_regions_from_regioncode(self):
		with mock.patch.object(later_world_import, "open_variant") as opened, \
				mock.patch.object(later_world_import, "add_map_world", return_value={"enabled": True}) as add:
			self.assertEqual(styria.add_styria("n", "o", v1696_root="r"), {"enabled": True})
		opened.assert_called_once_with(styria.SPEC.label, "n", "o")
		spec, variant, root, rule = add.call_args.args
		self.assertIs(spec, styria.SPEC)
		self.assertIs(variant, opened.return_value.__enter__.return_value)
		self.assertEqual(root, "r")
		tables = {"regioncode.txt": region_rows(styria.ARENA_REGIONS)}
		self.assertEqual(rule(tables.__getitem__), list(styria.ARENA_REGIONS))

if __name__ == "__main__":
	unittest.main()
