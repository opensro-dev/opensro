"""
===========================================================================

test_achievement_import.py - the achievement table cut's contract
(#3502 slice C).

Only in-service rows ride. RefAchievement rows keep their codename,
unlock level, category, dates and English name; conditions carry the
detail their kind reads (monster, item code or packed item type,
level); reward titles join by achievement; every row sorts into table
order, and a row that does not resolve refuses the cut.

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
	"13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\t70\t2\t0\t2012-01-01 00:00:00\t2037-12-31 00:00:00\t0\t1",
	"3\tACHIEVE_NORMAL_GOLD_USE\t1\t0\t0\t2012-01-01 00:00:00\t2037-12-31 00:00:00\t0\t1",
	"1\tACHIEVE_NORMAL_ITEM_POTION_HP_01\t1\t0\t0\t2012-01-01 00:00:00\t2037-12-31 00:00:00\t0\t1",
	"11\tACHIEVE_NORMAL_LEVEL_120\t1\t0\t0\t2012-01-01 00:00:00\t2037-12-31 00:00:00\t0\t1",
])

# 31 and 32 belong to the achievement out of service; 27 is a condition
# out of service of an achievement in service.
CONDITION_TEXT = "\n".join([
	"32\t22\t10\t10\t0",
	"5\t3\t100000000\t1\t1",
	"26\t13\t1\t10\t1",
	"27\t13\t1\t10\t0",
	"31\t22\t10\t10\t0",
	"18\t1\t20\t6\t1",
	"24\t11\t1\t8\t1",
])

ITEM_TEXT = "18\t0\t3\t3\t1\t1"
LEVEL_TEXT = "24\t120"

MONSTER_TEXT = "\n".join([
	"31\t42388\t255",
	"32\t42389\t255",
	"26\t1950\t255",
	"27\t1951\t255",
])

REWARD_TEXT = "\n".join([
	"13\t5",
	"3\t1",
	"22\t137",
])

NAME_TEXT = "\n".join([
	"ACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\tSN_ACHIEVE_UNIQUE_MOB_SNAKE_SLAYER",
	"ACHIEVE_NORMAL_GOLD_USE\tSN_ACHIEVE_NORMAL_GOLD_USE",
])

# Speech&Name rows: 1, id, code, Korean, fillers, English tenth.
SPEECH_TEXT = "\n".join([
	"1\t6474\tSN_ACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\tko\t0\t0\t0\t0\t0\tSnake Slayer",
	"1\t6475\tSN_ACHIEVE_NORMAL_GOLD_USE\tko\t0\t0\t0\t0\t0\tBig Spender",
])

# 2012-01-01 and 2037-12-31 00:00:00 UTC.
START = 1325376000
END = 2145830400


# ================
# tables
# ================
def tables(**overrides):
	base = {
		achievements.REF_ACHIEVEMENT_TABLE: ACHIEVEMENT_TEXT,
		achievements.REF_CONDITION_TABLE: CONDITION_TEXT,
		achievements.REF_CONDITION_ITEM_TABLE: ITEM_TEXT,
		achievements.REF_CONDITION_LEVEL_TABLE: LEVEL_TEXT,
		achievements.REF_CONDITION_MONSTER_TABLE: MONSTER_TEXT,
		achievements.REF_REWARD_TITLE_TABLE: REWARD_TEXT,
		achievements.REF_TEXT_TABLE: NAME_TEXT,
	}
	base.update(overrides)
	return base


class AchievementImportTest(unittest.TestCase):
	# ================
	# test_rows_join_and_sort
	# ================
	def test_rows_join_and_sort(self):
		found, conditions, rewards = achievements.build_rows(tables(), [SPEECH_TEXT], {1950: "Tomb Stone Ghost"})
		# Out of service (22) is left out; an unnamed achievement keeps
		# its codename as its name.
		self.assertEqual(found, [
			(1, "ACHIEVE_NORMAL_ITEM_POTION_HP_01", 1, 0, START, END, "ACHIEVE_NORMAL_ITEM_POTION_HP_01"),
			(3, "ACHIEVE_NORMAL_GOLD_USE", 1, 0, START, END, "Big Spender"),
			(11, "ACHIEVE_NORMAL_LEVEL_120", 1, 0, START, END, "ACHIEVE_NORMAL_LEVEL_120"),
			(13, "ACHIEVE_UNIQUE_MOB_SNAKE_SLAYER", 70, 2, START, END, "Snake Slayer"),
		])
		# (achieveId, conditionId, kind, required, detail, label): the potion's
		# item type packs TypeID1-4, the level kind reads its level, the
		# gold kind reads none, and condition 27 is out of service. The
		# label names the potion type and the monster.
		self.assertEqual(conditions, [
			(1, 18, 6, 20, 0x03030101, "HP Recovery Potion"),
			(3, 5, 1, 100000000, 0, ""),
			(11, 24, 8, 1, 120, ""),
			(13, 26, 10, 1, 1950, "Tomb Stone Ghost"),
		])
		self.assertEqual(rewards, [(3, 1), (13, 5)])

	# ================
	# test_render_shape
	# ================
	def test_render_shape(self):
		rows = achievements.build_rows(tables(), [SPEECH_TEXT])
		body = achievements.render(*rows).decode("utf-8")
		lines = body.splitlines()
		self.assertTrue(lines[0].startswith("# opensro-achievements-v2"))
		self.assertEqual(lines[2], f"A\t3\tACHIEVE_NORMAL_GOLD_USE\t1\t0\t{START}\t{END}\tBig Spender")
		self.assertEqual(lines[6], "C\t3\t5\t1\t100000000\t0\t")
		self.assertEqual(lines[9], "R\t3\t1")
		self.assertTrue(body.endswith("\n"))

	# ================
	# test_monster_names_read_characterdata
	# ================
	def test_monster_names_read_characterdata(self):
		characters = [["1", "1950", "MOB_CH_TOMBSTONE_CLON", "ko", "MOB_CH_TOMBSTONE", "SN_MOB_CH_TOMBSTONE_CLON"]]
		objects = [["1", "19", "SN_MOB_CH_TOMBSTONE_CLON", "ko", "0", "0", "0", "0", "0", "Tomb Stone Ghost"]]
		self.assertEqual(achievements.monster_names(characters, objects), {1950: "Tomb Stone Ghost"})

	# ================
	# test_unresolved_rows_refuse
	# ================
	def test_unresolved_rows_refuse(self):
		with self.assertRaises(ValueError):
			achievements.parse_ref_conditions("26\t13\t0\t10\t1", {13})
		with self.assertRaises(ValueError):
			achievements.build_rows(tables(**{achievements.REF_CONDITION_MONSTER_TABLE: ""}), [])
		with self.assertRaises(ValueError):
			achievements.build_rows(tables(**{achievements.REF_CONDITION_ITEM_TABLE: ""}), [])
		with self.assertRaises(ValueError):
			achievements.parse_ref_achievements(
				"13\tA\t1\t0\t0\t2012-01-01 00:00:00\t2037-12-31 00:00:00\t0\t1\n"
				"13\tB\t1\t0\t0\t2012-01-01 00:00:00\t2037-12-31 00:00:00\t0\t1")
		with self.assertRaises(ValueError):
			achievements.parse_ref_achievements("13\tA\t1\t0\t0\tnot a date\t2037-12-31 00:00:00\t0\t1")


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
