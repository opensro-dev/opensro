"""
===========================================================================

test_daily_manager_import.py - the Daily Quest Managers stand and talk (#6137)

Port-only, later-native (v1.696). These tests pin the layer's own
contract through the archive-reader boundary: the seven kinds stage
with stable identities, their chat rows and greeting speech join the
tree, the later npcpos stands are renumbered onto the tree's identities
(a kind the later table never places stands nowhere), the models are
seeded under Data's res/ folder, and the switch off restores every
shared table and removes the layer's own files. The layer stages
whenever the v1.696 client root is set: the switch decides at boot. Resource bytes and pin
checking belong to their own suites.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import later_fixtures
from content import daily_manager_import as daily
from content import later_tables
from test_hunting2_import import later_row

# The later client's identities for the staged managers (characterdata
# 40771-40777) and the five it places (its npcpos rows).
LATER_IDS = {code: 40771 + index for index, code in enumerate(daily.KINDS)}
PLACED = {
	"NPC_CH_DAYMISSION": ["25000", "716.98999", "-33.169998", "1107.1899"],
	"NPC_WC_DAYMISSION": ["26265", "1138.34", "-106.74", "1775.12"],
	"NPC_KT_DAYMISSION": ["23687", "1674.91", "248.42", "559.34003"],
	"NPC_EU_DAYMISSION": ["26959", "897.96002", "83.739998", "721.15997"],
	"NPC_CA_DAYMISSION": ["27500", "239.17999", "180.0", "339.64001"],
}
# A native stand and speech row the layer must leave as they are.
NATIVE_STAND = ["2005", "25000", "1.0", "2.0", "3.0"]
NATIVE_SPEECH = ["1", "SN_NPC_CH_POTION_BS", "k", "0", "0", "0", "0", "0", "Welcome.", "0", ""]
GREETING = "The daily quest is a special type of mission which can only be completed once per day."
# The later client's own greeting goes on to offer dailies nobody ported.
LATER_GREETING = (GREETING + " Level 1-70 players can take the regular Daily Quests and can acquire Skill Points as rewards."
	"\nOn the other hand, Players who are level 71 and above can take the Genie\u2019s Lamp Quest and can receive various rewards.")
MODEL = "npc\\npc\\westchinaetc_soldiereast1.bsr"


# ================
# write_later
#
# The v1.696 textdata the layer reads, as a folder.
# ================
def write_later(later, speech=True):
	kinds, names, chat, speeches = [], [], [], []
	for code, identity in LATER_IDS.items():
		row = later_row(code, "SN_" + code, 1, identity=identity)
		row[0], row[52] = "1", MODEL
		kinds.append(row)
		names.append(["1", "SN_" + code, code, "", "", "", "", "", "", code])
		chat.append(["1", code, f"SN_{code}_BS", f"SN_{code}_QS"])
		speeches += [later_fixtures.speech_row(2 * identity, f"SN_{code}_BS", LATER_GREETING),
			later_fixtures.speech_row(2 * identity + 1, f"SN_{code}_QS", "Come back tomorrow.")]
	later_fixtures.write_sharded(later, "characterdata.txt", {"characterdata_40800.txt": kinds})
	later_fixtures.write_sharded(later, "skilldata.txt", {"skilldata_40000.txt": []})
	(later / "textdata_object.txt").write_bytes(later_fixtures.utf16(names))
	for name in ("textdata_equip&skill.txt", "textdata_new.txt", "textquest_queststring.txt",
		"textquest_otherstring.txt"):
		(later / name).write_bytes(later_fixtures.utf16([]))
	(later / "textquest_speech&name.txt").write_bytes(later_fixtures.utf16(speeches if speech else []))
	(later / "skilleffect.txt").write_bytes(later_fixtures.utf16(
		[["#section", "characterinfo"]] + [[code] + ["0"] * 12 for code in daily.KINDS]
		+ [["#section", "skillaniset"]]))
	(later / "npcchat.txt").write_bytes(later_fixtures.utf16(chat))
	(later / "npcpos.txt").write_bytes(later_fixtures.utf16(
		[[str(LATER_IDS[code]), *cells] for code, cells in PLACED.items()]))


# ================
# write_variant
#
# The tree the earlier layers left: empty shards, one native stand and
# one native speech row. Returns the variant's text folder.
# ================
def write_variant(native, output):
	pk2_fixture.native_client(native, {})
	text = pk2_fixture.variant_text(output)
	text.mkdir(parents=True)
	for table in ("characterdata", "skilldata"):
		later_fixtures.write_sharded(text, table + ".txt", {table + "_5000.txt": []})
	(text / "textdataname.txt").write_bytes(later_fixtures.utf16([]))
	(text / "skilleffect.txt").write_bytes(later_fixtures.utf16([["#section", "characterinfo"], ["#section", "skillaniset"]]))
	(text / "npcchat.txt").write_bytes(later_fixtures.utf16([]))
	(text / "npcpos.txt").write_bytes(later_fixtures.utf16([NATIVE_STAND]))
	(text / "textquest.txt").write_bytes(later_fixtures.utf16([NATIVE_SPEECH]))
	for table in ("questdata.txt", "questcontentsdata.txt"):
		(text / table).write_bytes(later_fixtures.utf16([]))
	return text


# ================
# write_dailies
#
# A daily-quest table (#6167) for the layer to stage beside the managers.
# ================
def write_dailies(path, codes):
	texts = {field: field for field in ("title", "objective", "offer", "complete", "inventoryFull", "countLimit",
		"rewardTitle", "rewardBody")}
	rows = [{"codename": code, "id": 30001 + at, "enabled": True, "npc": "NPC_CH_DAYMISSION", "minLevel": 1,
		"objective": {"kind": "kill", "monsters": ["MOB_CH_MANGNYANG"], "count": 5},
		"rewards": {"exp": 1, "skillPoints": 1, "honor": 1}, "text": texts} for at, code in enumerate(codes)]
	path.write_text(json.dumps({"quests": rows}), encoding="utf-8")
	return path


# ================
# DailyManagerImportTest
# ================
class DailyManagerImportTest(unittest.TestCase):
	# ================
	# patched
	#
	# The archive boundary: the later tables read from a folder, no pin
	# check, no resource bytes.
	# ================
	def patched(self, later, daily_codes=()):
		read = later_tables.Archive.tree(later)
		patches = (
			mock.patch.object(daily.pin_file, "require_pinned_archives"),
			mock.patch.object(daily.avatars, "open_archives", return_value=({"Media": (None, None)}, {})),
			mock.patch.object(daily.later_tables.Archive, "media", return_value=read),
		)
		for patch in patches:
			patch.start()
			self.addCleanup(patch.stop)
		table = mock.patch.object(daily.daily_quest_tables, "TABLE_PATH", write_dailies(later / "daily-quests.json", daily_codes))
		table.start()
		self.addCleanup(table.stop)
		closure = mock.patch.object(daily.shared, "copy_resource_closure", return_value=[])
		self.addCleanup(closure.stop)
		return closure.start()

	# ================
	# test_speech_symbols
	# ================
	def test_speech_symbols(self):
		rows = [["1", "NPC_A", "SN_A_BS", "xxx"], ["1", "NPC_B", "SN_B_BS", "SN_B_QS"], ["1", "NPC_C", "SN_C_BS", "xxx"]]
		self.assertEqual(daily.speech_symbols(rows, {"NPC_A", "NPC_B"}), ("SN_A_BS", "SN_B_BS", "SN_B_QS"))

	# ================
	# test_stand_rows
	#
	# A placed kind stands under its tree identity; an unstaged id and a
	# short row are skipped.
	# ================
	def test_stand_rows(self):
		later = [["40772", "26265", "1", "2", "3"], ["999", "1", "1", "1", "1"], ["40771", "25000"]]
		rows = daily.stand_rows(later, {"40772": "NPC_WC_DAYMISSION", "40771": "NPC_CH_DAYMISSION"},
			{"NPC_WC_DAYMISSION": 401000, "NPC_CH_DAYMISSION": 401001})
		self.assertEqual(rows, [["401000", "26265", "1", "2", "3"]])

	# ================
	# test_on_rebuild_and_off
	# ================
	def test_on_rebuild_and_off(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			later.mkdir()
			write_later(later)
			text = write_variant(native, output)
			native_stands = (text / "npcpos.txt").read_bytes()
			native_speech = (text / "textquest.txt").read_bytes()
			closure = self.patched(later)
			on = {daily.build_env.V1696_ROOT_ENV: str(later)}
			first = daily.add_daily_managers(native, output, on)
			second = daily.add_daily_managers(native, output, on)

			self.assertEqual(first["characters"], second["characters"])
			self.assertEqual(set(first["characters"]), set(daily.KINDS))
			self.assertEqual(first["unplaced"], ["NPC_JUPITER_DAYMISSION", "NPC_SD_DAYMISSION"])
			self.assertIn({("Data", "res/npc/npc/westchinaetc_soldiereast1.bsr")},
				[call.args[0] for call in closure.call_args_list])
			# Each stand carries the tree identity and the later position;
			# the native stand stays first and alone with its id.
			stands = daily.tables.table_rows((text / "npcpos.txt").read_bytes())
			self.assertEqual(stands[0], NATIVE_STAND)
			want = sorted([str(first["characters"][code]), *cells] for code, cells in PLACED.items())
			self.assertEqual(sorted(stands[1:]), want)
			chat = {row[1] for row in daily.tables.table_rows((text / "npcchat.txt").read_bytes())}
			self.assertEqual(chat, set(daily.KINDS))
			speech = {row[1]: row for row in daily.tables.table_rows((text / "textquest.txt").read_bytes())}
			# No manager offers the skill-point dailies or the Genie's Lamp.
			for code in daily.KINDS:
				self.assertEqual({cell for cell in speech[f"SN_{code}_BS"][8:] if len(cell) > 1}, {GREETING}, code)
			self.assertEqual(speech["SN_NPC_CH_POTION_BS"], NATIVE_SPEECH)
			self.assertEqual(len(speech), 1 + 2 * len(daily.KINDS))

			daily.add_daily_managers(native, output, {})
			self.assertEqual(daily.tables.table_rows((text / "npcpos.txt").read_bytes()),
				daily.tables.table_rows(native_stands))
			self.assertEqual(daily.tables.table_rows((text / "textquest.txt").read_bytes()),
				daily.tables.table_rows(native_speech))
			self.assertEqual(daily.tables.table_rows((text / "npcchat.txt").read_bytes()), [])
			for name in (daily.CHARACTER_SHARD, daily.SKILL_SHARD):
				self.assertFalse((text / name).exists(), name)
			self.assertFalse((output / daily.MARKER).exists())

	# ================
	# test_daily_quests_stage_with_the_managers
	#
	# The managers' daily quests (#6167) stage with the layer and leave
	# with it.
	# ================
	def test_daily_quests_stage_with_the_managers(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			later.mkdir()
			write_later(later)
			text = write_variant(native, output)
			self.patched(later, ["QSP_PORT_DAILY_T"])
			summary = daily.add_daily_managers(native, output, {daily.build_env.V1696_ROOT_ENV: str(later)})
			self.assertEqual(summary["dailyQuests"], ["QSP_PORT_DAILY_T"])
			quests = [row[2] for row in daily.tables.table_rows((text / "questdata.txt").read_bytes())]
			self.assertEqual(quests, ["QSP_PORT_DAILY_T"])
			daily.add_daily_managers(native, output, {})
			self.assertEqual(daily.tables.table_rows((text / "questdata.txt").read_bytes()), [])

	# ================
	# test_missing_speech_refuses
	#
	# A chat row whose speech the later client lacks refuses by name:
	# the talk window would open on a blank greeting.
	# ================
	def test_missing_speech_refuses(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			later.mkdir()
			write_later(later, speech=False)
			write_variant(native, output)
			self.patched(later)
			with self.assertRaisesRegex(ValueError, "no speech text"):
				daily.add_daily_managers(native, output, {daily.build_env.V1696_ROOT_ENV: str(later)})

	# ================
	# test_no_client_reads_nothing
	# ================
	def test_no_client_reads_nothing(self):
		with tempfile.TemporaryDirectory() as temp:
			native, output = Path(temp) / "native", Path(temp) / "out"
			write_variant(native, output)
			with mock.patch.object(daily.avatars, "open_archives") as opened:
				self.assertFalse(daily.add_daily_managers(native, output, {})["enabled"])
			opened.assert_not_called()

	# ================
	# test_switch_off_still_stages
	#
	# The switch decides at boot (#4925): a build with it off stages the
	# same managers as one with it on.
	# ================
	def test_switch_off_still_stages(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			native, output, later = base / "native", base / "out", base / "later"
			later.mkdir()
			write_later(later)
			write_variant(native, output)
			self.patched(later)
			root = {daily.build_env.V1696_ROOT_ENV: str(later)}
			off = daily.add_daily_managers(native, output, {**root, daily.FLAG: "off"})
			on = daily.add_daily_managers(native, output, {**root, daily.FLAG: "on"})
			self.assertEqual(off["characters"], on["characters"])
			self.assertEqual(off["stands"], on["stands"])


if __name__ == "__main__":
	unittest.main()
