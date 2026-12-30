"""
==========================================================================
test_tomb_quest_tables.py - the Qin-Shi tomb instance quests' client rows.

Port-only rows for native quests of a later epoch (#5734), behind
SRO_QINSHI_TOMB (registry default on). The import owns the four
General's Order quests and the eighteen Baekryoung quests: their quest,
contents and guide rows and their talk text, merged from the later
(VSRO) client into the v1.150 variant. A quest id the variant already
uses refuses; off, the tool removes exactly what it appended and
restores the text lines it replaced.

	py -3 -B -m unittest discover -s scripts/test/python

==========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import json
import os
import pk2_fixture
import tempfile
import unittest
import unittest.mock as mock
from pathlib import Path

from content import alexandria_npcs as characters
from core import build_env
from content import tomb_quest_tables as quest_tables
from test_nasrun_import import archive_bytes, utf16

CODES = tuple(quest.code for quest in quest_tables.QUESTS)
GENERAL = "QNO_TQ_GENERALORDER_4"
COMPLETIONS = json.loads(quest_tables.COMPLETIONS.read_text(encoding="utf-8"))
HEAD_TITLE = "SRO_GGW_MENU_TQ_GENERAL_MSG"
HEAD_ENGLISH = "The General's Order"


# ================
# quest / contents / guide rows
# ================
def quest(code, identity, level=99):
	return ["1", str(identity), code, str(level), "desc", "SN_" + code, "SN_PAY_" + code, "xxx", "SN_PAYCON_" + code,
		"SN_NN_" + code, "SN_NC_" + code]


def contents(code):
	return [code, "name", "3", "xxx", "1", "SN_CON_" + code + "_01", "xxx", "xxx", "xxx", "xxx", "xxx", "xxx", "xxx", "0", "xxx", "xxx", "0"]


def guide(code, identity, parent="114000"):
	return ["1", str(identity), "name", "1", parent, "SN_PAYCON_" + code, "SN_" + code]


def head(identity, region):
	return ["1", str(identity), "region", "0", "4", "SRO_GGW_QSD_" + region + "_MSG", "SRO_GGW_MENU_" + region + "_MSG"]


def text_row(key, english):
	row = ["1", key, "korean"] + ["0"] * 12
	row[characters.TEXT_ENGLISH_COLUMN] = english
	return row


def character_row(identity, codename):
	row = ["1", identity, codename] + ["0"] * 8
	return "	".join(row)


# ================
# table
# ================
def table(*lines):
	return b"\xff\xfe" + ("\r\n".join(lines)).encode("utf-16-le")


# ================
# later_fixture
#
# The later client's three tables holding every owned quest plus one
# QNO_TQ_ row this tool does not own.
# ================
def later_fixture():
	quests = [quest(code, 291 + at) for at, code in enumerate(CODES)] + [quest("QNO_TQ_ORNAMENT_1", 284)]
	return {
		"questdata.txt": quests,
		"questcontentsdata.txt": [contents(code) for code in CODES] + [contents("QNO_TQ_ORNAMENT_1")],
		"gameguidedata.txt": [head(114000, "TQ_GENERAL")] + [guide(code, 114001 + at) for at, code in enumerate(CODES)],
	}


# ================
# variant_fixture
#
# The v1.150 tables: one unrelated quest each, no QNO_TQ_ row.
# ================
def variant_fixture():
	return {"questdata.txt": [quest("QNO_CH_SMITH_1", 6)], "questcontentsdata.txt": [contents("QNO_CH_SMITH_1")[:13]],
		"gameguidedata.txt": [guide("QNO_CH_SMITH_1", 1013, "10000")]}


# ================
# stage_fixture
#
# A scratch build: a synthetic VSRO Media.pk2 carrying the later fixture,
# and a v1.150 output tree holding the variant fixture plus one blank
# GENERALORDER_4 name line the merge must replace in place.
# ================
def stage_fixture(base):
	vsro, native, output = base / "vsro", base / "native", base / "output"
	text_root = pk2_fixture.variant_text(output)
	text_root.mkdir(parents=True)
	vsro.mkdir()
	pk2_fixture.native_client(native, {})
	later = later_fixture()
	media = {name: utf16(rows) for name, rows in later.items()}
	media["texthelp.txt"] = utf16([text_row(HEAD_TITLE, HEAD_ENGLISH)])
	media["textquest_queststring.txt"] = utf16([text_row("SN_TALK_" + GENERAL + "_28", "Pass Through the Secret Gate"),
		text_row("SN_CON_QNO_TQ_BAEKRYOUNG_17_2_01", "The white snake's blood, again.")])
	media["textquest_speech&name.txt"] = utf16([text_row("SN_" + GENERAL, "Removing the Danger"),
		text_row("SN_NPC_CH_GENARAL_QS", "Grand General Sonhyeon greets you.")])
	media["textquest_otherstring.txt"] = utf16([text_row("SN_NN_" + GENERAL, "Grand General Sonhyeon")])
	(vsro / "Media.pk2").write_bytes(archive_bytes(media))
	for name, rows in variant_fixture().items():
		(text_root / name).write_bytes(table(*("\t".join(row) for row in rows), ""))
	(text_root / quest_tables.TEXT_FILE).write_bytes(table("\t".join(text_row("SN_" + GENERAL, "")), ""))
	return vsro, native, output, text_root


# ================
# TombQuestTablesTest
# ================
class TombQuestTablesTest(unittest.TestCase):
	def test_the_tomb_switch_decides(self):
		self.assertTrue(quest_tables.enabled({}))
		self.assertTrue(quest_tables.enabled({"SRO_QINSHI_TOMB": "on"}))
		self.assertFalse(quest_tables.enabled({"SRO_QINSHI_TOMB": "off"}))

	# ================
	# test_the_owned_quests
	#
	# The four General's Order quests and Baekryoung 1..18, each once;
	# the stage variants (_17_2/_17_3) are programme-internal and get
	# no row of their own.
	# ================
	def test_the_owned_quests(self):
		self.assertEqual(len(CODES), 22)
		self.assertEqual(len(set(CODES)), 22)
		self.assertEqual(CODES[:4], tuple(f"QNO_TQ_GENERALORDER_{n}" for n in range(1, 5)))
		self.assertEqual(CODES[4:], tuple(f"QNO_TQ_BAEKRYOUNG_{n}" for n in range(1, 19)))
		self.assertTrue(all(quest_tables.QUEST_CODE.fullmatch(code) for code in CODES))

	# ================
	# test_rows_selected_and_shaped
	#
	# Only the owned quests' rows are chosen, contents rows arrive in
	# the v1.150 layout (13 of the later table's 17 columns), and the
	# guide brings its depth-0 header along.
	# ================
	def test_rows_selected_and_shaped(self):
		later, variant = later_fixture(), variant_fixture()
		rows = quest_tables.quest_rows(later, variant, CODES)
		self.assertEqual([row[2] for row in rows["questdata.txt"]], list(CODES))
		self.assertTrue(all(len(row) == 13 for row in rows["questcontentsdata.txt"]))
		self.assertEqual([row[1] for row in rows["gameguidedata.txt"] if row[3] == "0"], ["114000"])

	# ================
	# test_a_used_quest_id_refuses
	# ================
	def test_a_used_quest_id_refuses(self):
		later, variant = later_fixture(), variant_fixture()
		variant["questdata.txt"].append(quest("QNO_CH_SMITH_2", 291))
		with self.assertRaises(ValueError):
			quest_tables.quest_rows(later, variant, CODES)

	# ================
	# test_a_completed_line_stays_native
	#
	# The later client's third General's Order hunts 100 Tomb Snake Masters
	# where v1.150 and the server ask for 200 Sarin Yeom: a blank row the
	# completion catalog translates keeps its line, and one whose Korean the
	# catalog does not know takes the later row.
	# ================
	def test_a_completed_line_stays_native(self):
		key = "SN_CON_QNO_TQ_GENERALORDER_3_02"
		later = [[text_row(key, "Hunt 100 Tomb Snake Master's (%d)")]]
		native = text_row(key, "")
		native[quest_tables.TEXT_KOREAN_COLUMN] = COMPLETIONS[key]["source"]
		raw = table("\t".join(native), "")
		self.assertEqual(quest_tables.merge_text(raw, later, (key,)), (raw, [], {}))
		changed = table("\t".join(text_row(key, "")), "")
		merged, appended, replaced = quest_tables.merge_text(changed, later, (key,))
		self.assertEqual((appended, list(replaced)), ([], [key]))
		self.assertIn("Tomb Snake Master", merged.decode("utf-16"))

	# ================
	# test_text_symbols
	#
	# Quest keys by codename (a stage variant's lines ride its quest's
	# match), plus the givers' conversation openers.
	# ================
	def test_text_symbols(self):
		texts = [[text_row("SN_TALK_" + GENERAL + "_28", "x"), text_row("SN_CON_QNO_TQ_BAEKRYOUNG_17_2_01", "y"),
			text_row("SN_NPC_CH_GENARAL_QS", "z"), text_row("SN_TALK_QNO_TQ_ORNAMENT_1_01", "w")]]
		symbols = quest_tables.text_symbols(texts, CODES, ("NPC_CH_GENARAL",))
		self.assertEqual(symbols, ("SN_TALK_" + GENERAL + "_28", "SN_CON_QNO_TQ_BAEKRYOUNG_17_2_01", "SN_NPC_CH_GENARAL_QS"))

	# ================
	# test_stage_then_switch_off_restores
	#
	# The whole cycle against the fixture archive: on, the 22 quests'
	# rows stand appended and the blank name line is replaced; off,
	# the variant is byte-identical to before.
	# ================
	def test_the_missing_standing_is_staged(self):
		# Moonshadow (23258) stands in the later client's npcpos but has no
		# row in the variant's; the Flame Master (23260) has no standing
		# anywhere native; General Sonhyeon (2021) already stands in the
		# variant and must not be duplicated.
		with tempfile.TemporaryDirectory() as scratch:
			vsro, native, output, text_root = stage_fixture(Path(scratch))
			shard = [("1", "23258", "NPC_CH_MOONSHADOW"), ("1", "23260", "NPC_CH_QT_FLAMEMASTER"),
				("1", "2021", "NPC_CH_GENARAL_SP")]
			(text_root / "characterdata.txt").write_bytes(table("characterdata_5000.txt"))
			(text_root / "characterdata_5000.txt").write_bytes(table(*("\t".join(row) for row in shard)))
			(text_root / "npcpos.txt").write_bytes(table("2021\t25001\t10\t0\t20"))
			later = Path(scratch) / "later"
			later.mkdir()
			(later / "Media.pk2").write_bytes(archive_bytes({"npcpos.txt": utf16([
				["23258", "25001", "859.03998", "0.0", "1069.34"], ["2021", "25001", "11", "0", "21"]])}))
			import unittest.mock as mock
			with mock.patch.dict(os.environ, {"SRO_V1696_ROOT": str(later)}):
				summary = quest_tables.add_tomb_quest_tables(vsro, native, output)
			self.assertEqual(summary["placements"], [["23258", "25001", "859.03998", "0.0", "1069.34"]])
			npcpos = (text_root / "npcpos.txt").read_bytes().decode("utf-16")
			self.assertIn("23258", npcpos)
			self.assertEqual(npcpos.count("2021"), 1)
			self.assertNotIn("23260", npcpos)
			# Switch off: the appended standing leaves with the tables.
			with mock.patch.object(quest_tables, "enabled", return_value=False):
				quest_tables.add_tomb_quest_tables(vsro, native, output)
			npcpos = (text_root / "npcpos.txt").read_bytes().decode("utf-16")
			self.assertNotIn("23258", npcpos)
			self.assertIn("2021", npcpos)

	# ================
	# test_stage_then_switch_off_restores
	#
	# Without the v1.696 root (CI's case) only the tables stage. The
	# workstation's own SRO_V1696_ROOT is blanked, so the run never
	# reads a real client.
	# ================
	def test_stage_then_switch_off_restores(self):
		with tempfile.TemporaryDirectory() as scratch, mock.patch.dict(os.environ, {build_env.V1696_ROOT_ENV: ""}):
			vsro, native, output, text_root = stage_fixture(Path(scratch))
			before = {path.name: path.read_bytes() for path in text_root.iterdir()}
			summary = quest_tables.add_tomb_quest_tables(vsro, native, output)
			self.assertEqual(summary["placements"], [])
			self.assertTrue(summary["enabled"])
			self.assertEqual(summary["quests"], sorted(CODES))
			questdata = (text_root / "questdata.txt").read_bytes().decode("utf-16")
			self.assertIn(GENERAL, questdata)
			self.assertNotIn("ORNAMENT", questdata)
			text = (text_root / quest_tables.TEXT_FILE).read_bytes().decode("utf-16")
			self.assertIn("Removing the Danger", text)
			self.assertIn("Pass Through the Secret Gate", text)
			self.assertTrue((output / ".opensro-tomb-quest-tables.json").exists() or
				any(path.name == quest_tables.MARKER for path in output.rglob(quest_tables.MARKER)))
			# Switch off: the reap restores the variant exactly.
			with mock.patch.object(quest_tables, "enabled", return_value=False):
				summary = quest_tables.add_tomb_quest_tables(vsro, native, output)
			self.assertEqual(summary, {"enabled": False})
			after = {path.name: path.read_bytes() for path in text_root.iterdir()}
			self.assertEqual(after, before)

	# ================
	# test_placements_follow_the_later_npcpos
	#
	# With the v1.696 root named, a quest NPC the variant has but does
	# not stand gets the later client's standing row (its first five
	# columns): Moonshadow here. The potion merchant already stands and
	# an id the variant never names is ignored. Off, the reap takes the
	# row back out.
	# ================
	def test_placements_follow_the_later_npcpos(self):
		with tempfile.TemporaryDirectory() as scratch:
			base = Path(scratch)
			vsro, native, output, text_root = stage_fixture(base)
			later = base / "v1696"
			later.mkdir()
			moonshadow = ["2001", "25001", "100", "0", "200", "1"]
			standings = [moonshadow, ["2002", "25000", "1", "0", "1"], ["9999", "1", "1", "1", "1"]]
			(later / "Media.pk2").write_bytes(archive_bytes({quest_tables.NPCPOS_TABLE: utf16(standings)}))
			(text_root / quest_tables.CHARACTER_INDEX).write_bytes(table("characterdata_100.txt", ""))
			(text_root / "characterdata_100.txt").write_bytes(table(character_row("2001", "NPC_CH_MOONSHADOW"),
				character_row("2002", "NPC_CH_POTION"), ""))
			(text_root / quest_tables.NPCPOS_TABLE).write_bytes(table("2002	25000	1	0	1", ""))
			before = {path.name: path.read_bytes() for path in text_root.iterdir()}
			with mock.patch.dict(os.environ, {build_env.V1696_ROOT_ENV: str(later)}):
				summary = quest_tables.add_tomb_quest_tables(vsro, native, output)
			self.assertEqual(summary["placements"], [moonshadow[:5]])
			npcpos = (text_root / quest_tables.NPCPOS_TABLE).read_bytes().decode("utf-16")
			self.assertEqual([line.split("	")[0] for line in npcpos.splitlines() if line], ["2002", "2001"])
			with mock.patch.object(quest_tables, "enabled", return_value=False):
				quest_tables.add_tomb_quest_tables(vsro, native, output)
			after = {path.name: path.read_bytes() for path in text_root.iterdir()}
			self.assertEqual(after, before)


if __name__ == "__main__":
	unittest.main()
