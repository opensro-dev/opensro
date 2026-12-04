"""
===========================================================================

test_socket_stone_skills_import.py - the socket stones' granted skills.

Behind SRO_SOCKET_ALCHEMY the import stages exactly the passive skill
rows the 54 stones' params grant (never the later client's ungranted
socket skills) in their own skill shard, under marker-kept identities
above the tree's skills and one fresh group per kind, with the skills'
tooltip texts merged. A granted skill the later skilldata lacks, or a
name no text table holds, refuses. A switch off reaps exactly what it
added.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import pin_file
from cap110 import cap110_items as items
from cap110 import cap110_skills as skills
from content import socket_stone_items_import as socket_items
from content import socket_stone_skills_import as socket_skills
from test_nasrun_import import archive_bytes, utf16
from test_styria_items_import import later_row, text_row

ON = {socket_skills.FLAG: "on"}
OFF = {socket_skills.FLAG: ""}
NATIVE_SKILL_ID = 4000
NATIVE_GROUP = 7
# A socket skill the later client authors but no stone grants: authored
# for grades/kinds without a stone, so it never stages.
UNGRANTED = "SKILL_ITEM_ETC_SOCKET_STONE_EXP_F_01"
# The granted skill the missing-row test takes away.
DROPPED = "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_01"
# The stone whose name text the nameless test takes away.
UNNAMED = "ITEM_ETC_SOCKET_STONE_HR_F"


# ================
# stone_skills
#
# The two skills a fixture stone grants: its own kind and grade at
# tiers 1 and 2.
# ================
def stone_skills(code):
	base = "SKILL_" + code
	return [base + "_01", base + "_02"]


# ================
# grant_row
#
# A stone as the later client authors it, granting its two skills.
# ================
def grant_row(code, identity):
	row = later_row(code, identity, socket_items.STONE_TYPE, "socket_stone.ddj")
	label = "SOCKET_STONE_" + code[len("ITEM_ETC_SOCKET_STONE_"):]
	cells = [("40", label), ("1", "weapon")] + [("0", granted) for granted in stone_skills(code)]
	for i, (value, text) in enumerate(cells):
		row[items.PARAM_FIRST + 2 * i] = value
		row[items.PARAM_FIRST + 2 * i + 1] = text
	return row


# ================
# passive_row
#
# A granted socket skill as the later client authors it: a flat passive
# (no chain, no prerequisite) whose tooltip names the stone's SN key
# and its kind's description key.
# ================
def passive_row(code, identity, group, level):
	row = ["0"] * skills.SKILL_COLUMNS
	row[skills.SERVICE] = "1"
	row[skills.IDENTITY] = str(identity)
	row[skills.GROUP] = str(group)
	row[skills.CODENAME] = code
	row[5] = code.rsplit("_", 1)[0]
	row[skills.LEVEL] = str(level)
	row[14] = "60000"
	row[61] = "item\\etc\\socket_stone.ddj"
	kind_grade = code[len(socket_skills.SKILL_PREFIX):].rsplit("_", 1)[0]
	row[socket_skills.NAME_CELL] = "SN_ITEM_ETC_SOCKET_STONE_" + kind_grade
	row[socket_skills.DESCRIPTION_CELLS[0]] = "SN_ITEM_ETC_SOCKET_STONE_" + socket_skills.kind_of(code) + "_TT_DESC"
	return row


# ================
# SocketStoneSkillsImportTest
# ================
class SocketStoneSkillsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 client root holding a Media.pk2 with every stone
	# granting two skills, every granted skill plus one ungranted one,
	# and their texts; and an output tree with one native skill.
	# ================
	def fixture(self, base, dropped=None, unnamed=None):
		later, native, output = base / "later", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		(later / "Media.pk2").parent.mkdir(parents=True, exist_ok=True)
		pk2_fixture.native_client(native, {})
		stones = [grant_row(code, 26000 + i) for i, (code, _) in enumerate(socket_items.STONES)]
		granted_rows, texts = [], []
		for i, (code, _) in enumerate(socket_items.STONES):
			for tier, granted in enumerate(stone_skills(code)):
				if granted != dropped:
					granted_rows.append(passive_row(granted, 31200 + 2 * i + tier, 922 + i, tier + 1))
			if code != unnamed:
				texts.append(text_row("SN_" + code))
			texts.append(text_row("SN_ITEM_ETC_SOCKET_STONE_" + socket_skills.kind_of(stone_skills(code)[0]) + "_TT_DESC"))
		granted_rows.append(passive_row(UNGRANTED, 31999, 999, 1))
		(later / "Media.pk2").write_bytes(archive_bytes({
			"itemdata.txt": utf16([["itemdata_30000.txt"]]),
			"itemdata_30000.txt": utf16(stones),
			"skilldata.txt": utf16([["skilldata_30000.txt"]]),
			"skilldata_30000.txt": utf16(granted_rows),
			"textdata_equip&skill.txt": utf16(texts),
		}))
		native_row = ["0"] * skills.SKILL_COLUMNS
		native_row[0], native_row[1], native_row[2] = "1", str(NATIVE_SKILL_ID), str(NATIVE_GROUP)
		native_row[3] = "SKILL_NATIVE_THING"
		(text_root / "skilldata.txt").write_bytes(utf16([["skilldata_5000.txt"]]))
		(text_root / "skilldata_5000.txt").write_bytes(utf16([native_row]))
		(text_root / socket_skills.NAME_TABLE).write_bytes(
			utf16([["1", "SN_NATIVE_A", "", "", "", "", "", "", "Native A"]]))
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, later, native, output, env):
		with mock.patch.dict(os.environ, env), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None):
			return socket_skills.add_socket_stone_skills(native, output, later)

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root):
		lines = (text_root / socket_skills.SKILL_SHARD).read_bytes().decode("utf-16").splitlines()
		return [line.split("\t") for line in lines if line]

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		lines = (text_root / "skilldata.txt").read_bytes().decode("utf-16").splitlines()
		return [line.split("\t")[0] for line in lines if line]

	# ================
	# test_on_stages_exactly_the_granted_skills
	# ================
	def test_on_stages_exactly_the_granted_skills(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			self.assertTrue(summary["enabled"])
			want = sorted(g for code, _ in socket_items.STONES for g in stone_skills(code))
			staged = self.shard_rows(text_root)
			self.assertEqual(sorted(r[skills.CODENAME] for r in staged), want)
			self.assertEqual(sorted(summary["skills"]), want)
			self.assertNotIn(UNGRANTED, summary["skills"])
			self.assertTrue(all(int(r[skills.IDENTITY]) > NATIVE_SKILL_ID for r in staged))
			self.assertEqual(len({r[skills.IDENTITY] for r in staged}), len(staged))
			self.assertEqual(self.manifest(text_root), ["skilldata_5000.txt", socket_skills.SKILL_SHARD])

	# ================
	# test_on_groups_one_fresh_group_per_kind
	#
	# Every kind's rows share one staged group, no two kinds share one,
	# and none is the tree's native group or a later client's group.
	# ================
	def test_on_groups_one_fresh_group_per_kind(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, ON)
			staged = self.shard_rows(text_root)
			by_kind = {}
			for row in staged:
				by_kind.setdefault(socket_skills.kind_of(row[skills.CODENAME]), set()).add(row[skills.GROUP])
			self.assertEqual(sorted(len(groups) for groups in by_kind.values()), [1] * len(by_kind))
			self.assertEqual(len(by_kind), 19)
			self.assertEqual({kind: int(next(iter(groups))) for kind, groups in by_kind.items()}, summary["groups"])
			self.assertNotIn(str(NATIVE_GROUP), {row[skills.GROUP] for row in staged})

	# ================
	# test_a_granted_skill_the_later_client_lacks_refuses
	# ================
	def test_a_granted_skill_the_later_client_lacks_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), dropped=DROPPED)
			with self.assertRaisesRegex(ValueError, "grants " + DROPPED):
				self.run_import(later, native, output, ON)

	# ================
	# test_a_skill_without_a_name_text_refuses
	#
	# The later Media text tables hold no socket names; an on-build
	# against a tree that lacks them stops here, never staging a
	# nameless skill (where they are sourced is the epic's open
	# question, shared with the stones' names).
	# ================
	def test_a_skill_without_a_name_text_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), unnamed=UNNAMED)
			with self.assertRaisesRegex(ValueError, "missing socket skill names"):
				self.run_import(later, native, output, ON)

	# ================
	# test_off_reaps_exactly_the_import
	# ================
	def test_off_reaps_exactly_the_import(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			names = (text_root / socket_skills.NAME_TABLE).read_bytes()
			self.run_import(later, native, output, ON)
			self.assertEqual(self.run_import(later, native, output, OFF), {"enabled": False})
			self.assertFalse((text_root / socket_skills.SKILL_SHARD).exists())
			self.assertEqual(self.manifest(text_root), ["skilldata_5000.txt"])
			self.assertFalse((output / socket_skills.MARKER).exists())
			self.assertEqual((text_root / socket_skills.NAME_TABLE).read_bytes(), names)


if __name__ == "__main__":
	unittest.main()
