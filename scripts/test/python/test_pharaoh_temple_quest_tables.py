"""
===========================================================================

test_pharaoh_temple_quest_tables.py - the Egypt temple repeatables' client rows (#5994)

Behind SRO_PHARAOH_TEMPLE the import stages all 33 QNO_SD_GU_* quest
rows (the 30 repeatable temple quests and the 001-003 field intro
talks), their contents and guide rows (with the 190000 region header)
and their textquest strings from the pinned v1.188 client, and removes
them on the switch off.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import pharaoh_temple_quest_tables as quest_tables
from test_nasrun_import import archive_bytes, utf16
from vsro import import_vsro_alexandria as tables

ON = {quest_tables.FLAG: "on"}
OFF = {quest_tables.FLAG: ""}
HEAD = ["1", "190000", "Temple Struggle", "0", str(len(quest_tables.QUESTS)), "SRO_GGW_QSD_TEMPLE_MSG",
	"SRO_GGW_MENU_QSD_TEMPLE_MSG"]


# ================
# quest_row / contents_row / guide_row
# ================
def quest_row(code, identity):
	return ["1", str(identity), code, "105", "title", "SN_" + code, "SN_PAY_" + code, "xxx",
		"SN_PAYCON_" + code, "SN_NN_" + code, "SN_NC_" + code]


def contents_row(code):
	return [code, "title", "3", "xxx", "1", "SN_CON_" + code + "_1", "xxx", "xxx", "xxx", "xxx", "xxx", "xxx",
		"xxx", "0", "105", "xxx", "0", "NPC_SD_GUILD_AGENT2", "NPC_SD_GUILD_AGENT2"]


def guide_row(code, identity):
	return ["1", str(identity), "title", "1", "190000", "SN_PAYCON_" + code, "SN_" + code]


def text_row(key, english):
	return ["1", key, "korean", "", "", "", "", "", english, "", "", "", "", "", ""]


# ================
# write_later
#
# The synthetic v1.188 Media.pk2: the 33 selected quests plus a decoy
# quest the import must leave out.
# ================
def write_later(later):
	quests, contents, guides, texts = [], [], [HEAD], []
	for index, code in enumerate(quest_tables.QUESTS):
		quests.append(quest_row(code, 604 + index))
		contents.append(contents_row(code))
		guides.append(guide_row(code, 190001 + index))
		texts += [text_row("SN_" + code, "Title " + code), text_row("SN_PAYCON_" + code, "Body " + code),
			text_row("SN_TALK_" + code + "_01", "Offer " + code),
			text_row("SN_TALK_" + code + "_06", "Done " + code),
			text_row("SN_CON_" + code + "_1", "Objective " + code)]
	quests.append(quest_row("QNO_SD_GU_099", 900))
	contents.append(contents_row("QNO_SD_GU_099"))
	guides.append(guide_row("QNO_SD_GU_099", 190099))
	texts += [text_row("SN_QNO_SD_GU_099", "Decoy"), text_row("SN_PAYCON_QNO_SD_GU_099", "Decoy body")]
	for npc in quest_tables.NPC_CODES:
		texts += [text_row("SN_" + npc + "_QS", "Greet " + npc), text_row("SN_" + npc + "_BS", "Speak " + npc)]
	texts.append(text_row("SRO_GGW_MENU_QSD_TEMPLE_MSG", "Fight for the Temple"))
	media = archive_bytes({
		"questdata.txt": utf16(quests),
		"questcontentsdata.txt": utf16(contents),
		"gameguidedata.txt": utf16(guides),
		"textquest_queststring.txt": utf16(texts),
		"textquest_speech&name.txt": utf16([]),
		"textquest_otherstring.txt": utf16([]),
		"texthelp.txt": utf16([text_row("SRO_GGW_MENU_QSD_TEMPLE_MSG", "Fight for the Temple")]),
	})
	later.mkdir(parents=True, exist_ok=True)
	(later / "Media.pk2").write_bytes(media)


# ================
# write_variant
# ================
def write_variant(native, output):
	files = {
		"questdata.txt": utf16([["1", "1", "QEVENT_GUIDE", "0", "x", "xxx"]]),
		"questcontentsdata.txt": utf16([["QEVENT_GUIDE", "x", "3", "xxx", "0"]]),
		"gameguidedata.txt": utf16([["1", "1000", "x", "0", "0", "x", "x"]]),
		"textquest.txt": utf16([["1", "SN_QEVENT_GUIDE", "x"]]),
	}
	pk2_fixture.native_client(native, pk2_fixture.text_files(files))
	text_root = pk2_fixture.variant_text(output)
	text_root.mkdir(parents=True)
	for name, data in files.items():
		(text_root / name).write_bytes(data)


# ================
# PharaohTempleQuestTablesTest
# ================
class PharaohTempleQuestTablesTest(unittest.TestCase):
	# ================
	# test_the_temple_switch_decides
	# ================
	def test_the_temple_switch_decides(self):
		self.assertTrue(quest_tables.enabled({"SRO_PHARAOH_TEMPLE": "on"}))
		self.assertTrue(quest_tables.enabled({"SRO_PHARAOH_TEMPLE": "1"}))
		self.assertFalse(quest_tables.enabled({"SRO_PHARAOH_TEMPLE": ""}))
		self.assertFalse(quest_tables.enabled({"SRO_ARABIA": "on"}))

	# ================
	# test_the_table_owns_exactly_the_33_server_quests
	# ================
	def test_the_table_owns_exactly_the_33_server_quests(self):
		self.assertEqual(len(quest_tables.QUESTS), 33)
		self.assertEqual(list(quest_tables.QUESTS), sorted(set(quest_tables.QUESTS)))
		for code in quest_tables.QUESTS:
			self.assertTrue(quest_tables.is_quest_row("questdata.txt", quest_row(code, 604), quest_tables.QUESTS))
			self.assertTrue(quest_tables.is_quest_row("gameguidedata.txt", guide_row(code, 190001), quest_tables.QUESTS))
		for code in ("QNO_SD_GU_001", "QNO_SD_GU_002", "QNO_SD_GU_003", "QNO_SD_GU_008",
			"QNO_SD_GU_014", "QNO_SD_GU_020"):
			if code not in quest_tables.QUESTS:
				self.fail(code + " is missing from the imported quest list")

	# ================
	# test_text_symbols_select_the_quests_and_agents
	# ================
	def test_text_symbols_select_the_quests_and_agents(self):
		rows = [
			[text_row("SN_TALK_QNO_SD_GU_004_01", "offer")],
			[text_row("SN_QNO_SD_GU_004", "title"), text_row("SN_NPC_SD_GUILD_AGENT2_QS", "greet")],
			[text_row("SN_TALK_QNO_SD_GU_008_01", "unknown"), text_row("SN_NPC_SD_GUILD_AGENT_BS", "speak")],
		]
		got = quest_tables.text_symbols(rows, ("QNO_SD_GU_004",))
		self.assertEqual(got, ("SN_TALK_QNO_SD_GU_004_01", "SN_QNO_SD_GU_004", "SN_NPC_SD_GUILD_AGENT2_QS",
			"SN_NPC_SD_GUILD_AGENT_BS"))

	# ================
	# test_stage_rebuild_and_off_restore
	# ================
	def test_stage_rebuild_and_off_restore(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			later, native, output = base / "later", base / "native", base / "out"
			write_later(later)
			write_variant(native, output)
			text_root = pk2_fixture.variant_text(output)
			before = {name: (text_root / name).read_bytes() for name in (
				"questdata.txt", "questcontentsdata.txt", "gameguidedata.txt", "textquest.txt")}
			with mock.patch.dict(os.environ, ON):
				summary = quest_tables.add_pharaoh_quest_tables(later, native, output)
				self.assertTrue(summary["enabled"])
				self.assertEqual(len(summary["rows"]["questdata.txt"]), 33)
				self.assertEqual(len(summary["rows"]["questcontentsdata.txt"]), 33)
				self.assertEqual(len(summary["rows"]["gameguidedata.txt"]), 34)
				self.assertEqual(summary["quests"], list(quest_tables.QUESTS))
				self.assertIn("SN_TALK_QNO_SD_GU_004_01", summary["text"]["appended"])
				self.assertIn("SN_NPC_SD_GUILD_AGENT2_QS", summary["text"]["appended"])
				self.assertIn("SN_QNO_SD_GU_001", summary["text"]["appended"])
				self.assertIn("SN_QNO_SD_GU_004", summary["text"]["appended"])
				self.assertNotIn("SN_QNO_SD_GU_099", summary["text"]["appended"])
				text = tables.table_rows((pk2_fixture.variant_text(output) / "textquest.txt").read_bytes())
				keys = {row[1] for row in text if len(row) > 1}
				self.assertIn("SN_QNO_SD_GU_004", keys)
				self.assertIn("SN_NPC_SD_GUILD_AGENT2_BS", keys)
				self.assertIn("SRO_GGW_MENU_QSD_TEMPLE_MSG", keys)
				self.assertNotIn("SN_TALK_QNO_SD_GU_099_01", keys)
				quests = [row[2] for row in tables.table_rows((pk2_fixture.variant_text(output) / "questdata.txt").read_bytes())
					if len(row) > 2]
				self.assertEqual(sorted(c for c in quests if c.startswith("QNO_SD_GU_")), list(quest_tables.QUESTS))
				# A rebuild replaces its own rows rather than stacking a second set.
				again = quest_tables.add_pharaoh_quest_tables(later, native, output)
				self.assertEqual(again["rows"], summary["rows"])
			with mock.patch.dict(os.environ, OFF):
				self.assertEqual(quest_tables.add_pharaoh_quest_tables(later, native, output), {"enabled": False})
				after = {name: (text_root / name).read_bytes() for name in before}
				for name in before:
					self.assertEqual(after[name], before[name])
				self.assertFalse((output / quest_tables.MARKER).exists())

	# ================
	# test_a_quest_id_clash_refuses
	# ================
	def test_a_quest_id_clash_refuses(self):
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			later, native, output = base / "later", base / "native", base / "out"
			write_later(later)
			write_variant(native, output)
			path = pk2_fixture.variant_text(output) / "questdata.txt"
			path.write_bytes(utf16([["1", "604", "QNO_OTHER", "1", "x", "xxx"],
				["1", "1", "QEVENT_GUIDE", "0", "x", "xxx"]]))
			with mock.patch.dict(os.environ, ON):
				with self.assertRaisesRegex(ValueError, "quest id is used by another quest"):
					quest_tables.add_pharaoh_quest_tables(later, native, output)


if __name__ == "__main__":
	unittest.main()
