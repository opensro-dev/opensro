"""
==========================================================================
test_temple_quest_tables.py - the Forgotten World quests' client rows.

Native v1.188, behind SRO_CAP110_TEMPLE through the build. The import owns
the four Collection Book quests (QNO_FW_RB1/BA1/GS1/RS1_001) and every quest
of the server's compiled Forgotten World table, and a quest whose giver,
rewards or items the build does not carry is left out whole: RS1 needs
SRO_ALEXANDRIA, the degree-10/11 rewards of GS1 and RS1 need
SRO_CAP110_ITEMS, and the compiled quests' items need
SRO_FORGOTTEN_WORLD_ENTRY.

	py -3 -B -m unittest discover -s scripts/test/python

==========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import alexandria_npcs as characters
from cap110 import cap110_blue_berserk
from cap110 import cap110_quest_items
from cap110 import cap110_quest_layers as layers
from cap110 import cap110_quest_monsters
from vsro import import_vsro_alexandria as tables
from build import generate_forgotten_world_quests as compiled
from content import temple_quest_tables as quest_tables
from test_nasrun_import import archive_bytes, utf16

ALL = ("SRO_CAP110_TEMPLE", "SRO_ALEXANDRIA", "SRO_CAP110_ITEMS", "SRO_CAP110_QUESTS", "SRO_LEVEL_CAP",
	"SRO_FORGOTTEN_WORLD_ENTRY", "SRO_QINSHI_TOMB")
# The temple switch set: the Collection Book quests complete, with the city and
# the degree-10/11 items their givers and rewards need.
ON = {"SRO_CAP110_TEMPLE": "on", "SRO_ALEXANDRIA": "on", "SRO_CAP110_ITEMS": "on"}
# With the Forgotten World entry: the compiled quests' items stand.
ENTRY_ON = dict(ON, SRO_FORGOTTEN_WORLD_ENTRY="on")
# The Blue Berserk table layer's own switches.
QUESTS_ON = {"SRO_CAP110_QUESTS": "on", "SRO_LEVEL_CAP": "110"}
# Every layer off: each switch blanked (no word), and the tomb layer
# named off — its switch defaults on, so a blank word would stage the
# tomb quests into these miniature archives.
OFF = {**dict.fromkeys(ALL, ""), "SRO_QINSHI_TOMB": "off"}
# The opener both layers import, and the English the later client gives it.
SHARED_OPENER = "SN_NPC_SD_M_AREA_SENMUTE_QS"
OPENER_ENGLISH = "The governor of the Egyptian province greets you."
# The fixture's one region header title, and its later English.
HEAD_TITLE = "SRO_GGW_MENU_QSD_FW01_MSG"
HEAD_ENGLISH = "The Phantom of the Crimson Blood"
CODES = tuple(quest.code for quest in quest_tables.COLLECTION_QUESTS)
# One compiled quest the fixtures carry (later id 726, a weapon reward).
COMPILED_CODE, COMPILED_ID = "QNO_FW_RB1_010", 726
# The Korean cell a replaced row keeps from the variant's own line.
KOREAN_COLUMN = 2


# ================
# quest / contents / guide rows
# ================
def quest(code, identity, level=35):
	return ["1", str(identity), code, str(level), "desc", "SN_" + code, "SN_PAY_" + code, "xxx", "SN_PAYCON_" + code,
		"SN_NN_" + code, "SN_NC_" + code]


def contents(code):
	return [code, "name", "3", "xxx", "1", "SN_CON_" + code + "_1", "xxx", "xxx", "xxx", "xxx", "xxx", "xxx", "xxx", "0", "xxx", "xxx", "0"]


def guide(code, identity, parent="140000"):
	return ["1", str(identity), "name", "1", parent, "SN_PAYCON_" + code, "SN_" + code]


# ================
# head
#
# A region header row (depth 0) of the game guide: it names no quest, and
# its title is a later help string.
# ================
def head(identity, children, region):
	return ["1", str(identity), "region", "0", str(children), "SRO_GGW_QSD_" + region + "_MSG",
		"SRO_GGW_MENU_QSD_" + region + "_MSG"]


def text_row(key, english):
	row = ["1", key, "korean"] + ["0"] * 12
	row[characters.TEXT_ENGLISH_COLUMN] = english
	return row


# ================
# table
# ================
def table(*lines):
	return b"\xff\xfe" + ("\r\n".join(lines)).encode("utf-16-le")


# ================
# later_fixture
#
# The later client's three tables holding all four quests plus one QNO_FW_
# row this tool does not own.
# ================
def later_fixture():
	return {
		"questdata.txt": [quest("QNO_FW_RB1_001", 717), quest("QNO_FW_BA1_001", 757, 71), quest("QNO_FW_GS1_001", 784, 91),
			quest("QNO_FW_RS1_001", 799, 101), quest("QNO_FW_RB1_010", 726)],
		"questcontentsdata.txt": [contents("QNO_FW_RB1_001"), contents("QNO_FW_BA1_001"), contents("QNO_FW_GS1_001"),
			contents("QNO_FW_RS1_001"), contents("QNO_FW_RB1_010")],
		"gameguidedata.txt": [head(210000, 40, "FW01"), guide("QNO_FW_RB1_001", 210001, "210000"),
			guide("QNO_FW_RB1_010", 210010, "210000"), head(220000, 27, "FW02"), guide("QNO_FW_BA1_001", 220001, "220000"),
			head(230000, 15, "FW03"), guide("QNO_FW_GS1_001", 230001, "230000"), head(240000, 16, "FW04"),
			guide("QNO_FW_RS1_001", 240001, "240000"), head(250000, 3, "FW05")],
	}


# ================
# variant_fixture
#
# The v1.150 tables: one unrelated quest each, no QNO_FW_ row.
# ================
def variant_fixture():
	return {"questdata.txt": [quest("QNO_KT_SMITH_1", 27)], "questcontentsdata.txt": [contents("QNO_KT_SMITH_1")[:13]],
		"gameguidedata.txt": [guide("QNO_KT_SMITH_1", 140013)]}


# ================
# opener_fixture
#
# A scratch build for the opener both quest-table layers import: a synthetic
# VSRO Media.pk2 carrying one Blue Berserk quest and the four Collection Book
# quests, with Senmute's opener among the later texts, and a v1.150 output
# tree whose textquest.txt holds that opener with a blank English column.
# ================
def opener_fixture(base):
	vsro, native, output = base / "vsro", base / "native", base / "output"
	text_root = pk2_fixture.variant_text(output)
	text_root.mkdir(parents=True)
	vsro.mkdir()
	pk2_fixture.native_client(native, {})
	identities = (("QNO_FW_RB1_001", 717), ("QNO_FW_BA1_001", 757), ("QNO_FW_GS1_001", 784), ("QNO_FW_RS1_001", 799),
		(COMPILED_CODE, COMPILED_ID))
	media = {
		"questdata.txt": utf16([quest(code, identity) for code, identity in identities] + [quest("QNO_CH_HWAN_1_1", 346)]),
		"questcontentsdata.txt": utf16([contents(code) for code, _ in identities] + [contents("QNO_CH_HWAN_1_1")]),
		"gameguidedata.txt": utf16([head(140000, 4, "FW01")] + [guide(code, 140001 + at) for at, (code, _) in enumerate(identities)]
			+ [guide("QNO_CH_HWAN_1_1", 140050)]),
		"texthelp.txt": utf16([text_row(HEAD_TITLE, HEAD_ENGLISH), text_row("SRO_GGW_MENU_QSD_FW05_MSG", "Elsewhere")]),
		"textquest_queststring.txt": utf16([text_row("SN_TALK_QNO_FW_RB1_001_01", "A collection, you say?"),
			text_row("SN_TALK_QNO_CH_HWAN_1_1_01", "The Army calls."), text_row("SN_TALK_QNO_FW_RB1_010_01", "Ten more.")]),
		"textquest_speech&name.txt": utf16([text_row(SHARED_OPENER, OPENER_ENGLISH),
			text_row("SN_QNO_FW_RB1_001", "Red blood collection")]),
		"textquest_otherstring.txt": utf16([text_row("SN_NN_QNO_FW_RB1_001", "Merchant Associate Asaman")]),
	}
	(vsro / "Media.pk2").write_bytes(archive_bytes(media))
	for name, rows in variant_fixture().items():
		(text_root / name).write_bytes(table(*("\t".join(row) for row in rows), ""))
	(text_root / quest_tables.TEXT_FILE).write_bytes(table("\t".join(text_row(SHARED_OPENER, "")), ""))
	return vsro, native, output, text_root


# ================
# QuestTablesTest
# ================
class QuestTablesTest(unittest.TestCase):
	def test_the_temple_switch_decides(self):
		self.assertTrue(quest_tables.enabled({"SRO_CAP110_TEMPLE": "on"}))
		self.assertTrue(quest_tables.enabled({"SRO_CAP110_TEMPLE": "1"}))
		self.assertFalse(quest_tables.enabled({"SRO_CAP110_TEMPLE": ""}))
		self.assertFalse(quest_tables.enabled({"SRO_CAP110_QUESTS": "on"}))

	# ================
	# test_a_quest_whose_giver_or_rewards_are_missing_stays_out
	# ================
	def test_a_quest_whose_giver_or_rewards_are_missing_stays_out(self):
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected(ON)), CODES)
		capped_at_10 = dict(ON, SRO_MAX_ITEM_DEGREE="10")
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected(capped_at_10)),
			("QNO_FW_RB1_001", "QNO_FW_BA1_001", "QNO_FW_GS1_001"), "a degree-11 reward the build caps out stays out")
		without_items = dict(ON, SRO_CAP110_ITEMS="")
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected(without_items)), ("QNO_FW_RB1_001", "QNO_FW_BA1_001"))
		without_city = dict(ON, SRO_ALEXANDRIA="")
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected(without_city)),
			("QNO_FW_RB1_001", "QNO_FW_BA1_001", "QNO_FW_GS1_001"))

	# ================
	# test_the_compiled_quests_follow_the_entry_switch
	#
	# The import owns the four and exactly the server table's quests, each
	# once; the table's quests need the entry switch their items ride.
	# ================
	def test_the_compiled_quests_follow_the_entry_switch(self):
		specs = json.loads((compiled.OUTPUT / compiled.SPECS_FILE).read_text(encoding="utf-8"))
		table = tuple(spec["Codename"] for spec in specs)
		owned = tuple(quest.code for quest in quest_tables.QUESTS)
		self.assertEqual(owned, CODES + table)
		self.assertEqual(len(set(owned)), len(owned))
		self.assertTrue(all(quest_tables.QUEST_CODE.fullmatch(code) for code in owned))
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected(ENTRY_ON)), owned)
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected(ON)), CODES)
		self.assertEqual(tuple(quest.code for quest in quest_tables.selected({"SRO_CAP110_TEMPLE": "on",
			"SRO_FORGOTTEN_WORLD_ENTRY": "on"})), ("QNO_FW_RB1_001", "QNO_FW_BA1_001") + table)

	# ================
	# test_a_quest_the_server_cannot_run_gets_no_row
	#
	# The audit's quests stay out of the client (no NPC would offer them),
	# but for the four talisman quests the Collection Book owns.
	# ================
	def test_a_quest_the_server_cannot_run_gets_no_row(self):
		audit = json.loads((compiled.OUTPUT / compiled.AUDIT_FILE).read_text(encoding="utf-8"))
		owned = {quest.code for quest in quest_tables.QUESTS}
		# Only the four talisman quests are both audited (as authored in
		# Go) and owned; any other audited quest would get no row.
		self.assertEqual(owned & set(audit), set(CODES))

	# ================
	# test_a_compiled_quest_brings_both_its_npcs_openers
	# ================
	def test_a_compiled_quest_brings_both_its_npcs_openers(self):
		quest = next(quest for quest in quest_tables.QUESTS if len(quest.npcs) == 2)
		later = [[text_row("SN_" + npc + "_QS", npc) for npc in quest.npcs] + [text_row("SN_" + quest.code, "name")]]
		got = quest_tables.text_symbols(later, (quest.code,), quest.npcs)
		self.assertEqual(got, tuple("SN_" + npc + "_QS" for npc in quest.npcs) + ("SN_" + quest.code,))

	# ================
	# test_only_the_four_quests_belong_to_the_import
	# ================
	def test_only_the_four_quests_belong_to_the_import(self):
		self.assertTrue(quest_tables.is_quest_row("questdata.txt", quest("QNO_FW_RB1_001", 717), CODES))
		self.assertTrue(quest_tables.is_quest_row("questdata.txt", quest("QNO_FW_RS1_001", 799), CODES))
		self.assertFalse(quest_tables.is_quest_row("questdata.txt", quest("QNO_FW_RB1_010", 726), CODES))
		self.assertFalse(quest_tables.is_quest_row("questcontentsdata.txt", contents("QNO_EU_IVY_1"), CODES))
		self.assertTrue(quest_tables.is_quest_row("gameguidedata.txt", guide("QNO_FW_GS1_001", 140044), CODES))
		self.assertFalse(quest_tables.is_quest_row("gameguidedata.txt", guide("QNO_EU_IVY_1", 140051), CODES))

	# ================
	# test_new_rows_are_selected_in_the_variants_layout
	# ================
	def test_new_rows_are_selected_in_the_variants_layout(self):
		got = quest_tables.quest_rows(later_fixture(), variant_fixture(), CODES)
		self.assertEqual([row[2] for row in got["questdata.txt"]], list(CODES))
		self.assertEqual({len(row) for row in got["questcontentsdata.txt"]}, {13})
		self.assertEqual([row[1] for row in got["gameguidedata.txt"]],
			["210000", "210001", "220000", "220001", "230000", "230001", "240000", "240001"])

	# ================
	# test_every_imported_article_comes_with_its_region_header
	#
	# The client refuses the whole guide when an article's header is missing
	# ("Orphan quest guide article"). A header heading only skipped or foreign
	# quests stays out, and one the variant already has is not appended twice.
	# ================
	def test_every_imported_article_comes_with_its_region_header(self):
		later = later_fixture()
		self.assertEqual(quest_tables.guide_heads(later["gameguidedata.txt"], CODES), {"210000", "220000", "230000", "240000"})
		self.assertEqual(quest_tables.guide_heads(later["gameguidedata.txt"], CODES[:3]), {"210000", "220000", "230000"})
		variant = variant_fixture()
		variant["gameguidedata.txt"].append(head(210000, 40, "FW01"))
		got = quest_tables.quest_rows(later, variant, CODES)["gameguidedata.txt"]
		self.assertNotIn("210000", [row[1] for row in got])
		self.assertEqual(quest_tables.head_titles(got), ("SRO_GGW_MENU_QSD_FW02_MSG", "SRO_GGW_MENU_QSD_FW03_MSG",
			"SRO_GGW_MENU_QSD_FW04_MSG"))

	# ================
	# test_a_skipped_quest_keeps_every_row_out
	# ================
	def test_a_skipped_quest_keeps_every_row_out(self):
		got = quest_tables.quest_rows(later_fixture(), variant_fixture(), CODES[:3])
		self.assertEqual([row[2] for row in got["questdata.txt"]], list(CODES[:3]))
		self.assertEqual([row[0] for row in got["questcontentsdata.txt"]], list(CODES[:3]))
		self.assertNotIn("SN_NN_QNO_FW_RS1_001", "\t".join("\t".join(row) for row in got["gameguidedata.txt"]))

	# ================
	# test_a_quest_the_variant_has_stays_native
	# ================
	def test_a_quest_the_variant_has_stays_native(self):
		later = later_fixture()
		variant = variant_fixture()
		variant["questdata.txt"].append(quest("QNO_FW_RB1_001", 717))
		got = quest_tables.quest_rows(later, variant, CODES)
		self.assertEqual([row[2] for row in got["questdata.txt"]], list(CODES[1:]))

	# ================
	# test_a_used_quest_id_refuses_and_so_does_an_empty_client
	# ================
	def test_a_used_quest_id_refuses_and_so_does_an_empty_client(self):
		later = later_fixture()
		variant = variant_fixture()
		variant["questdata.txt"] = [quest("QNO_OTHER", 717)]
		with self.assertRaises(ValueError):
			quest_tables.quest_rows(later, variant, CODES)
		with self.assertRaises(ValueError):
			quest_tables.quest_rows({"questdata.txt": [], "questcontentsdata.txt": [], "gameguidedata.txt": []},
				{"questdata.txt": [], "questcontentsdata.txt": [], "gameguidedata.txt": []}, CODES)

	# ================
	# test_the_text_symbols_are_the_quests_keys_and_the_openers
	# ================
	def test_the_text_symbols_are_the_quests_keys_and_the_openers(self):
		got = quest_tables.text_symbols([[
			text_row("SN_TALK_QNO_FW_RB1_001_01", "A collection, you say?"),
			text_row("SN_TALK_QNO_FW_RB1_010_01", "not ours"),
			text_row("SN_NPC_KT_DESIGNER_QS", "The merchants own the road."),
		], [
			text_row("SN_QNO_FW_GS1_001", "Green deep sea collection"),
			text_row("SN_NPC_KT_POTION_QS", "an NPC none of the four givers is"),
		]], CODES, ("NPC_KT_DESIGNER", "NPC_SD_M_AREA_SENMUTE"))
		self.assertEqual(got, ("SN_TALK_QNO_FW_RB1_001_01", "SN_NPC_KT_DESIGNER_QS", "SN_QNO_FW_GS1_001"))
		openers_only = quest_tables.text_symbols([[text_row("SN_TALK_QNO_FW_RB1_001_01", "x")]], CODES[:1], ())
		self.assertEqual(openers_only, ("SN_TALK_QNO_FW_RB1_001_01",))

	# ================
	# test_the_text_merge_keeps_replaces_and_appends
	#
	# A native row with English keeps its line, a blank English column is
	# replaced by the later client's row (its Korean cell stays), an absent
	# key is appended, and a giver's opener whose native English is blank is
	# replaced too (the opener is in the symbol list, not a special case).
	# ================
	def test_the_text_merge_keeps_replaces_and_appends(self):
		native = table("\t".join(text_row("SN_TALK_QNO_FW_RB1_001_01", "Native English")),
			"\t".join(text_row("SN_TALK_QNO_FW_RB1_001_02", "")),
			"\t".join(text_row("SN_NPC_KT_DESIGNER_QS", "")), "")
		replacement = text_row("SN_TALK_QNO_FW_RB1_001_02", "Accept then.")
		replacement[KOREAN_COLUMN] = "later korean"
		opener = text_row("SN_NPC_KT_DESIGNER_QS", "The merchants own the road.")
		later = [[text_row("SN_TALK_QNO_FW_RB1_001_01", "Later English"), replacement,
			text_row("SN_TALK_QNO_FW_RB1_001_03", "As you wish."), opener]]
		symbols = quest_tables.text_symbols(later, CODES, ("NPC_KT_DESIGNER",))
		self.assertIn("SN_NPC_KT_DESIGNER_QS", symbols)
		raw, appended, replaced = quest_tables.merge_text(native, later, symbols)
		rows = {row[characters.TEXT_KEY_COLUMN]: row for row in tables.table_rows(raw)}
		self.assertEqual(rows["SN_TALK_QNO_FW_RB1_001_01"][characters.TEXT_ENGLISH_COLUMN], "Native English")
		self.assertEqual(rows["SN_TALK_QNO_FW_RB1_001_02"][characters.TEXT_ENGLISH_COLUMN], "Accept then.")
		self.assertEqual(rows["SN_TALK_QNO_FW_RB1_001_02"][KOREAN_COLUMN], "korean")
		self.assertEqual(rows["SN_TALK_QNO_FW_RB1_001_03"][characters.TEXT_ENGLISH_COLUMN], "As you wish.")
		self.assertEqual(rows["SN_NPC_KT_DESIGNER_QS"][characters.TEXT_ENGLISH_COLUMN], "The merchants own the road.")
		self.assertEqual(appended, ["SN_TALK_QNO_FW_RB1_001_03"])
		self.assertEqual(list(replaced), ["SN_TALK_QNO_FW_RB1_001_02", "SN_NPC_KT_DESIGNER_QS"])

	# ================
	# test_the_switch_off_removes_exactly_what_the_marker_records
	# ================
	def test_the_switch_off_removes_exactly_what_the_marker_records(self):
		native_rows = {name: table("\t".join(rows[0]), "") for name, rows in variant_fixture().items()}
		native_text = table("\t".join(text_row("SN_TALK_QNO_FW_RB1_001_02", "")), "")
		text = pk2_fixture.text_path
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({**native_rows, quest_tables.TEXT_FILE: native_text}))
		new_rows = quest_tables.quest_rows(later_fixture(), variant_fixture(), CODES)
		symbols = ("SN_TALK_QNO_FW_RB1_001_02", "SN_TALK_QNO_FW_RB1_001_03")
		later_texts = [[text_row("SN_TALK_QNO_FW_RB1_001_02", "Accept then."), text_row("SN_TALK_QNO_FW_RB1_001_03", "As you wish.")]]
		raw, appended, replaced = quest_tables.merge_text(native_text, later_texts, symbols)
		variant.write(text(quest_tables.TEXT_FILE), raw)
		for name, rows in new_rows.items():
			variant.write(text(name), characters.append_rows(variant.read(text(name)), rows))
		prior = {"rows": {name: [row[quest_tables.KEYS[name]] for row in rows] for name, rows in new_rows.items()},
			"ended": dict.fromkeys(new_rows, True), "text": {"appended": appended, "replaced": replaced}}
		quest_tables.remove_owned(variant, prior)
		for name, raw_native in native_rows.items():
			self.assertEqual(variant.read(text(name)), raw_native, name)
		self.assertEqual(variant.read(text(quest_tables.TEXT_FILE)), native_text)

	# ================
	# test_the_layer_is_added_to_the_quest_layers
	# ================
	def test_the_layer_is_added_to_the_quest_layers(self):
		with tempfile.TemporaryDirectory() as root, mock.patch.dict(os.environ, OFF):
			base = Path(root)
			native, output = base / "native", base / "output"
			pk2_fixture.native_client(native, {})
			got = layers.add_quest_layers(str(base / "vsro"), native, output)
		self.assertIn("templeQuests", got)
		self.assertEqual(got["templeQuests"], {"enabled": False})

	# ================
	# test_the_shared_opener_survives_a_switch_flip
	#
	# Both quest-table layers import Senmute's conversation opener and each
	# claims the line only while its English is blank, so the builder reaps the
	# temple layer before the Blue Berserk tables run. Flip the switches both
	# ways on one output: the opener stands exactly once with its English while
	# either layer is on, and comes back blank when both are off.
	# ================
	def test_the_shared_opener_survives_a_switch_flip(self):
		for first, second in ((ON, QUESTS_ON), (QUESTS_ON, ON)):
			with self.subTest(first=sorted(first), second=sorted(second)), tempfile.TemporaryDirectory() as root:
				vsro, native, output, text_root = opener_fixture(Path(root))
				for env, english in ((first, OPENER_ENGLISH), (second, OPENER_ENGLISH), ({}, "")):
					self.run_layers(vsro, native, output, env)
					rows = self.opener_rows(text_root)
					self.assertEqual(len(rows), 1, f"opener rows with {env}")
					self.assertEqual(rows[0][characters.TEXT_ENGLISH_COLUMN], english, f"opener with {env}")

	# ================
	# test_the_region_header_and_its_title_are_imported_and_reaped
	#
	# A build with the temple switch on appends the header row and its title
	# to the tree; the switch off takes both back out.
	# ================
	def test_the_region_header_and_its_title_are_imported_and_reaped(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = opener_fixture(Path(root))
			for env, present in ((ON, True), ({}, False)):
				self.run_layers(vsro, native, output, env)
				guide_ids = [row[1] for row in tables.table_rows((text_root / "gameguidedata.txt").read_bytes()) if len(row) > 1]
				titles = [row for row in tables.table_rows((text_root / quest_tables.TEXT_FILE).read_bytes())
					if len(row) > characters.TEXT_ENGLISH_COLUMN and row[characters.TEXT_KEY_COLUMN] == HEAD_TITLE]
				self.assertEqual("140000" in guide_ids, present, f"header with {env}")
				self.assertEqual([row[characters.TEXT_ENGLISH_COLUMN] for row in titles], [HEAD_ENGLISH] if present else [],
					f"title with {env}")
				self.assertNotIn("SRO_GGW_MENU_QSD_FW05_MSG", (text_root / quest_tables.TEXT_FILE).read_bytes().decode("utf-16"))

	# ================
	# test_the_entry_switch_imports_and_reaps_a_compiled_quest
	#
	# With the entry switch the compiled quest's row, contents, guide article
	# and lines join the four; without it, or with everything off, they leave.
	# ================
	def test_the_entry_switch_imports_and_reaps_a_compiled_quest(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = opener_fixture(Path(root))
			for env, present in ((ENTRY_ON, True), (ON, False), (ENTRY_ON, True), ({}, False)):
				got = self.run_layers(vsro, native, output, env)
				quests = [row[2] for row in tables.table_rows((text_root / "questdata.txt").read_bytes()) if len(row) > 2]
				text = (text_root / quest_tables.TEXT_FILE).read_bytes().decode("utf-16")
				self.assertEqual(COMPILED_CODE in quests, present, f"quest row with {env}")
				self.assertEqual(quests.count(COMPILED_CODE), int(present))
				self.assertEqual("SN_TALK_QNO_FW_RB1_010_01" in text, present, f"talk line with {env}")
				self.assertEqual(COMPILED_CODE in got["templeQuests"].get("quests", []), present)

	# ================
	# run_layers
	#
	# One builder pass over the fixture. The three imports this test does not
	# drive (the quest items, the scrolls and the quest monsters) are stubbed
	# off: they read other tables the fixture does not carry, and the Blue
	# Berserk table layer and the temple layer run for real.
	# ================
	def run_layers(self, vsro, native, output, env):
		def off(*args):
			return {"enabled": False}

		with mock.patch.dict(os.environ, {**OFF, **env}), \
				mock.patch.object(cap110_quest_items, "add_quest_items", off), \
				mock.patch.object(cap110_blue_berserk, "add_blue_berserk", off), \
				mock.patch.object(cap110_quest_monsters, "add_quest_monsters", off):
			return layers.add_quest_layers(str(vsro), native, output)

	# ================
	# opener_rows
	#
	# The one textquest.txt row the shared opener owns.
	# ================
	def opener_rows(self, text_root):
		return [row for row in tables.table_rows((text_root / quest_tables.TEXT_FILE).read_bytes())
			if len(row) > characters.TEXT_ENGLISH_COLUMN and row[characters.TEXT_KEY_COLUMN] == SHARED_OPENER]


if __name__ == "__main__":
	unittest.main()
