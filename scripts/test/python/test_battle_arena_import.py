"""
===========================================================================

test_battle_arena_import.py - the Battle Arena maps layer (#3910).

Port-only, not native. The layer is the later-world engine's region
merge over the Score, Flag and Occupy arena regions, with no population:
these tests pin what is its own - which regions it admits, the codes it
leaves to other layers, the off path that reaps what an on build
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

from content import battle_arena_import as arena
from content import later_world_import


# ================
# region_rows
#
# regioncode rows (service, id, code) for the given ids under one code.
# ================
def region_rows(ids, code):
	return [["1", str(region_id), code] for region_id in ids]


# ================
# authored_rows
#
# Every arena code's pinned regions, as the pinned client authors them.
# ================
def authored_rows():
	rows = []
	for code, ids in arena.ARENA_REGIONS.items():
		rows += region_rows(ids, code)
	return rows


# ================
# every_region
# ================
def every_region():
	return sorted(region for ids in arena.ARENA_REGIONS.values() for region in ids)


# ================
# BattleArenaImportTest
# ================
class BattleArenaImportTest(unittest.TestCase):
	def test_admits_the_score_flag_and_occupy_regions(self):
		self.assertEqual(arena.arena_regions(authored_rows()), every_region())
		self.assertEqual(len(every_region()), 25)

	def test_leaves_the_gngwc_hall_and_the_job_war_to_others(self):
		# GNGWC has no terrain in the v1.696 Map.pk2; the job war is the
		# Styria Clash layer's.
		rows = authored_rows() + region_rows([28115, 28116], "RN_ARENA_GNGWC") + region_rows([31985], "RN_ARENA_JOB_WAR")
		self.assertEqual(arena.arena_regions(rows), every_region())

	def test_refuses_a_client_missing_a_region(self):
		rows = [row for row in authored_rows() if row[1] != "29910"]
		with self.assertRaisesRegex(ValueError, "RN_ARENA_SCORE"):
			arena.arena_regions(rows)

	def test_refuses_a_client_with_an_extra_region(self):
		rows = authored_rows() + region_rows([31190], "RN_ARENA_FLAG")
		with self.assertRaisesRegex(ValueError, "RN_ARENA_FLAG"):
			arena.arena_regions(rows)

	def test_refuses_a_dungeon_region(self):
		rows = authored_rows() + region_rows([arena.DUNGEON_REGION_BIT | 5], "RN_ARENA_OCCUPY")
		with self.assertRaisesRegex(ValueError, "dungeon"):
			arena.arena_regions(rows)

	def test_off_reaps_what_the_marker_enrolled_and_reads_no_archive(self):
		with tempfile.TemporaryDirectory() as temp:
			native, out = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			out.mkdir()
			record = {"files": [], "sectors": [], "regions": every_region(), "prefixes": []}
			(out / arena.MARKER).write_text(json.dumps({"enabled": True, "regionMerge": record}))
			# The engine's own reaps are later_world_import's tests; this pins
			# that the layer hands them its spec and the enrolled record.
			with mock.patch.dict(os.environ, {arena.FLAG: ""}), \
				mock.patch.object(later_world_import, "reap_regions") as reap, \
				mock.patch.object(later_world_import, "reap_monsters") as reap_kinds, \
				mock.patch.object(later_world_import, "merge_world") as merge:
				self.assertEqual(arena.add_battle_arena(native, out, v1696_root=None), {"enabled": False})
			reap.assert_called_once()
			self.assertEqual(reap.call_args.args[1], record)
			reap_kinds.assert_called_once()
			self.assertIs(reap_kinds.call_args.args[0], arena.SPEC)
			merge.assert_not_called()

	def test_the_map_path_reads_the_arena_regions_from_regioncode(self):
		with mock.patch.object(later_world_import, "open_variant") as opened, \
				mock.patch.object(later_world_import, "add_map_world", return_value={"enabled": True}) as add:
			self.assertEqual(arena.add_battle_arena("n", "o", v1696_root="r"), {"enabled": True})
		opened.assert_called_once_with(arena.SPEC.label, "n", "o")
		spec, variant, root, rule = add.call_args.args
		self.assertIs(spec, arena.SPEC)
		self.assertIs(variant, opened.return_value.__enter__.return_value)
		self.assertEqual(root, "r")
		tables = {"regioncode.txt": authored_rows()}
		self.assertEqual(rule(tables.__getitem__), every_region())


if __name__ == "__main__":
	unittest.main()
