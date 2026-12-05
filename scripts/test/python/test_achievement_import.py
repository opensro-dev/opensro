"""
===========================================================================

test_achievement_import.py - the achievement table cut's contract
(#3502 slice C).

RefAchievement rows keep their codenames, conditions join their
monster detail (0 while the kind reads none), reward titles join by
achievement, every row sorts into table order, and a row that does
not resolve refuses the cut.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import tempfile
import unittest
from pathlib import Path

from content import achievement_import as achievements

ACHIEVEMENT_TEXT = "\n".join([
	"22\tACHIEVE_REQ_BOSS_DUNGEON_02\t300\t3\t0\t2012-01-01 00:00:00\t2037-12-31 23:59:59\t0\t0",
	"13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\t20\t2\t0\t2012-01-01 00:00:00\t2037-12-31 23:59:59\t0\t1",
	"3\tACHIEVE_NORMAL_GOLD_USE\t1\t0\t0\t2012-01-01 00:00:00\t2037-12-31 23:59:59\t0\t1",
])

CONDITION_TEXT = "\n".join([
	"32\t22\t10\t10\t0",
	"5\t3\t100000000\t1\t1",
	"26\t13\t1\t10\t1",
	"31\t22\t10\t10\t0",
])

MONSTER_TEXT = "\n".join([
	"31\t42388\t255",
	"32\t42389\t255",
	"26\t1950\t255",
])

REWARD_TEXT = "\n".join([
	"13\t5",
	"3\t1",
])


class AchievementImportTest(unittest.TestCase):
	# ================
	# test_rows_join_and_sort
	# ================
	def test_rows_join_and_sort(self):
		found, conditions, rewards = achievements.build_rows(
			ACHIEVEMENT_TEXT, CONDITION_TEXT, MONSTER_TEXT, REWARD_TEXT)
		self.assertEqual(found, [
			(3, "ACHIEVE_NORMAL_GOLD_USE"),
			(13, "ACHIEVE_UNIQUE_MOB_SNAKE_SLAYER"),
			(22, "ACHIEVE_REQ_BOSS_DUNGEON_02"),
		])
		# (achieveId, conditionId, kind, required, detail): the gold
		# condition reads no detail here and carries 0.
		self.assertEqual(conditions, [
			(3, 5, 1, 100000000, 0),
			(13, 26, 10, 1, 1950),
			(22, 31, 10, 10, 42388),
			(22, 32, 10, 10, 42389),
		])
		self.assertEqual(rewards, [(3, 1), (13, 5)])

	# ================
	# test_render_shape
	# ================
	def test_render_shape(self):
		rows = achievements.build_rows(ACHIEVEMENT_TEXT, CONDITION_TEXT, MONSTER_TEXT, REWARD_TEXT)
		body = achievements.render(*rows).decode("utf-8")
		lines = body.splitlines()
		self.assertTrue(lines[0].startswith("# opensro-achievements-v1"))
		self.assertEqual(lines[1], "A\t3\tACHIEVE_NORMAL_GOLD_USE")
		self.assertEqual(lines[4], "C\t3\t5\t1\t100000000\t0")
		self.assertEqual(lines[8], "R\t3\t1")
		self.assertTrue(body.endswith("\n"))

	# ================
	# test_unresolved_rows_refuse
	# ================
	def test_unresolved_rows_refuse(self):
		with self.assertRaises(ValueError):
			achievements.parse_ref_conditions("26\t99\t1\t10\t1", {13})
		with self.assertRaises(ValueError):
			achievements.parse_ref_conditions("26\t13\t0\t10\t1", {13})
		with self.assertRaises(ValueError):
			achievements.parse_ref_condition_monsters("99\t1950\t255", {26})
		with self.assertRaises(ValueError):
			achievements.parse_ref_reward_titles("99\t5", {13})
		with self.assertRaises(ValueError):
			achievements.parse_ref_achievements("13\tA\n13\tB")


class AchievementBuildTest(unittest.TestCase):
	# ================
	# test_plan_skips_when_no_client_named
	# ================
	def test_plan_skips_when_no_client_named(self):
		with tempfile.TemporaryDirectory() as scratch:
			run, root = achievements.achievement_plan({}, default_root=Path(scratch) / "absent")
		self.assertFalse(run)
		self.assertIsNone(root)

	# ================
	# test_plan_runs_for_a_named_client_with_its_archive
	# ================
	def test_plan_runs_for_a_named_client_with_its_archive(self):
		with tempfile.TemporaryDirectory() as scratch:
			root = Path(scratch)
			(root / "Media.pk2").write_bytes(b"pk2")
			run, named = achievements.achievement_plan({"SRO_V1696_ROOT": str(root)})
		self.assertTrue(run)
		self.assertEqual(named, root)

	# ================
	# test_plan_refuses_a_named_client_without_its_archive
	# ================
	def test_plan_refuses_a_named_client_without_its_archive(self):
		with tempfile.TemporaryDirectory() as scratch:
			with self.assertRaises(SystemExit):
				achievements.achievement_plan({"SRO_V1696_ROOT": scratch})

	# ================
	# test_add_achievements_skip_reaps_a_stale_table
	# ================
	def test_add_achievements_skip_reaps_a_stale_table(self):
		with tempfile.TemporaryDirectory() as scratch:
			out = Path(scratch) / "variant"
			target = pk2_fixture.variant_text(out) / "achievements.txt"
			target.parent.mkdir(parents=True)
			target.write_bytes(b"stale")
			summary = achievements.add_achievements(Path(scratch), out, {}, default_root=Path(scratch) / "absent")
			self.assertEqual(summary, {"enabled": False, "achievements": 0, "conditions": 0, "rewards": 0})
			self.assertFalse(target.exists())


if __name__ == "__main__":
	unittest.main()
