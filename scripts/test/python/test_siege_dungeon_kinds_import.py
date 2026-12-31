"""
===========================================================================

test_siege_dungeon_kinds_import.py - the Cave of Discipline's kinds layer

On, the monsters, the generals and the exit NPC stage in the layer's own shard
with their skills, names and characterinfo rows, and the exit's greeting
joins the talk tables. A kind the client lacks
refuses by name. Off removes what the marker enrolled. The kinds the
layer names are the ones the server's population file places.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import json
import pk2_fixture
import later_fixtures
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import siege_dungeon_import as cave
from content import siege_dungeon_kinds_import as kinds
from core.sro_paths import REPO_ROOT
from test_hunting2_import import archive_bytes, later_row, skill_row, utf16
from vsro import import_vsro_alexandria as tables

POPULATION = REPO_ROOT / "apps/server/internal/game/world/monster/data/siege_dungeon_population.json"
NATIVE_CODE = "MOB_KK_YETI"
# One general, and the fortress guard the later client names it by.
GENERAL = "MOB_SIEGE_DUNGEON_MUJIGI_060"
GUARD = "MOB_FW_MUJIGI_060"
SKILL_ID = 7201
SKILL_CODE = "MSKILL_EVE_STRONG_KK_YETI_CLON_ATTACK01"
SKILLED_KIND = "MOB_EVE_STRONG_KK_YETI_CLON"
SKILL_COLUMN = 89
LEVEL = 60
FIRST_LATER_ID = 9000
GREETING = "You will be teleported to the fortress before entering."
NATIVE_CHAT = ["1", "NPC_CH_POTION", "SN_NPC_CH_POTION_BS", "xxx"]


# ================
# media
#
# The later client's Media tables, carrying the given kinds of ours under
# its own codenames.
# ================
def media(codes):
	codes = [kinds.source_code(code) for code in codes]
	rows = [later_row(code, "SN_" + code, LEVEL, identity=FIRST_LATER_ID + at) for at, code in enumerate(codes)]
	for row in rows:
		if row[2] == SKILLED_KIND:
			row[SKILL_COLUMN] = str(SKILL_ID)
	return archive_bytes({
		**later_fixtures.sharded("characterdata.txt", {"characterdata_6000.txt": rows}),
		"skilldata.txt": later_fixtures.index("skilldata_6000.txt"),
		"skilldata_6000.txt": utf16([skill_row(SKILL_ID, SKILL_CODE)]),
		"npcchat.txt": utf16([["1", kinds.EXIT_NPC, kinds.EXIT_SPEECH, "SN_NPC_SIEGE_DUNGEON_TELEPORT_PS"]]),
		"textquest_speech&name.txt": utf16([later_fixtures.speech_row(335, kinds.EXIT_SPEECH, GREETING)]),
		"textquest_queststring.txt": utf16([]),
		"textquest_otherstring.txt": utf16([]),
		"textdata_object.txt": utf16([[str(at), "SN_" + code, "x", "x", code, "f", "x", "a", "Kind", "c"]
			for at, code in enumerate(codes)]),
		"skilleffect.txt": utf16([["#section", "characterinfo"]]
			+ [[code] + ["0"] * 12 for code in codes] + [["#section", "skillaniset"]]),
	})


# ================
# SiegeDungeonKindsImportTest
# ================
class SiegeDungeonKindsImportTest(unittest.TestCase):
	# ================
	# setUp
	#
	# A scratch variant holding one native kind.
	# ================
	def setUp(self):
		temp = tempfile.TemporaryDirectory()
		self.addCleanup(temp.cleanup)
		self.native, self.output = Path(temp.name) / "native", Path(temp.name) / "out"
		self.text = pk2_fixture.variant_text(self.output)
		self.text.mkdir(parents=True)
		row = ["0"] * 104
		row[1], row[2], row[5] = "100", NATIVE_CODE, "SN_" + NATIVE_CODE
		later_fixtures.write_sharded(self.text, "characterdata.txt", {"characterdata_5000.txt": [row]})
		later_fixtures.write_sharded(self.text, "skilldata.txt", {"skilldata_5000.txt": []})
		(self.text / "textdataname.txt").write_bytes(utf16([["1", "SN_" + NATIVE_CODE, "Yeti"]]))
		(self.text / "skilleffect.txt").write_bytes(utf16([
			["#section", "characterinfo"], [NATIVE_CODE] + ["0"] * 12, ["#section", "skillaniset"]]))
		(self.text / "npcchat.txt").write_bytes(utf16([NATIVE_CHAT]))
		(self.text / "textquest.txt").write_bytes(utf16([]))
		pk2_fixture.native_client(self.native, {})

	# ================
	# run_import
	#
	# One import over the given client kinds, with no pin check and no
	# model walk: those belong to their own suites.
	# ================
	def run_import(self, flag="on", codes=kinds.KINDS):
		raw = media(codes)
		archives = {"Media": (raw, tables.archive_index(raw))}
		with mock.patch.object(kinds.pin_file, "require_pinned_archives"), \
			mock.patch.object(kinds.avatars, "open_archives", return_value=(archives, {"Media": "h"})), \
			mock.patch.object(kinds.shared, "copy_resource_closure", return_value=[]):
			return kinds.add_siege_dungeon_kinds(self.native, self.output, {cave.FLAG: flag})

	# ================
	# test_on_stages_every_kind
	# ================
	def test_on_stages_every_kind(self):
		summary = self.run_import()
		self.assertEqual(sorted(summary["characters"]), sorted(kinds.KINDS))
		self.assertEqual(list(summary["skills"]), [SKILL_CODE])
		rows = tables.table_rows((self.text / kinds.CHARACTER_SHARD).read_bytes())
		self.assertEqual({row[2] for row in rows if len(row) > 2}, set(kinds.KINDS))
		self.assertIn(kinds.CHARACTER_SHARD.encode("utf-16-le"), (self.text / "characterdata.txt").read_bytes())

	# ================
	# test_the_generals_stand_beside_the_guards
	#
	# The fortress keeps its guard's row; the general's carries the cave's
	# codename and the later client's name string, on a rebuild too.
	# ================
	def test_the_generals_stand_beside_the_guards(self):
		guard = ["0"] * 104
		guard[1], guard[2], guard[5] = "101", GUARD, "SN_" + GUARD
		later_fixtures.write_sharded(self.text, "characterdata.txt", {"characterdata_5000.txt": [guard]})
		for _build in range(2):
			self.run_import()
			rows = {row[2]: row for row in tables.table_rows((self.text / kinds.CHARACTER_SHARD).read_bytes()) if len(row) > 5}
			self.assertNotIn(GUARD, rows)
			self.assertEqual(rows[GENERAL][5], "SN_" + GUARD)

	# ================
	# talk
	#
	# The variant's chat rows and speech keys.
	# ================
	def talk(self):
		chat, speech = (tables.table_rows((self.text / name).read_bytes()) for name in ("npcchat.txt", "textquest.txt"))
		return chat, {row[1]: row for row in speech if len(row) > 1}

	# ================
	# test_the_exit_greets
	#
	# A rebuild keeps one greeting and off removes it. The later client's
	# talk row never joins: it would shut the exit's menu.
	# ================
	def test_the_exit_greets(self):
		for _build in range(2):
			self.run_import()
			chat, speech = self.talk()
			self.assertEqual(chat, [NATIVE_CHAT])
			self.assertEqual(speech[kinds.EXIT_SPEECH][8], GREETING)
		self.run_import(flag="off")
		self.assertEqual(self.talk(), ([NATIVE_CHAT], {}))

	# ================
	# test_a_missing_kind_refuses
	# ================
	def test_a_missing_kind_refuses(self):
		with self.assertRaisesRegex(ValueError, kinds.EXIT_NPC):
			self.run_import(codes=kinds.MONSTERS)

	# ================
	# test_off_removes_what_it_staged
	# ================
	def test_off_removes_what_it_staged(self):
		self.run_import()
		self.assertEqual(self.run_import(flag="off"), {"enabled": False})
		self.assertFalse((self.text / kinds.CHARACTER_SHARD).exists())
		self.assertFalse((self.text / kinds.SKILL_SHARD).exists())
		self.assertFalse((self.output / kinds.MARKER).exists())
		names = (self.text / "textdataname.txt").read_bytes().decode("utf-16")
		self.assertIn(NATIVE_CODE, names)
		self.assertNotIn(kinds.EXIT_NPC, names)

	# ================
	# test_the_kinds_are_the_servers
	#
	# The server refuses to boot on a nest whose kind was not staged, so
	# the two lists may not drift.
	# ================
	def test_the_kinds_are_the_servers(self):
		placed = {row["Codename"] for row in json.loads(POPULATION.read_text(encoding="utf-8"))["Rows"]}
		self.assertEqual(placed, set(kinds.KINDS) - {kinds.EXIT_NPC})


if __name__ == "__main__":
	unittest.main()
