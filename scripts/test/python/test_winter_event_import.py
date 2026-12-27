"""
===========================================================================

test_winter_event_import.py - the Christmas event's later monsters (#4540)

Pins which later character rows the winter import admits (the winter
kinds and So-Ok's Pandora's Box monster, under the level cap) and the
presentation half it shares with the rigid scrolls: the kinds'
characterinfo rows join the native section, their sound rules join the
native table, and a build without the later client takes the rules away
again. The event switch never decides what the build stages (#4925). The item
half admits the flake, the four Edenp balloons (each naming the buff
skill staged for it) and the Devil's Spirit magic stone, and authors the
Alchemy luck scroll from the Hit Scroll.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
from content import later_tables
from content import alexandria_npcs as characters
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from cap110 import cap110_monsters as cap110
from content import later_world_import
from content import winter_event_import as winter
from content import later_presentation
from core import build_env



# The sound table and its encoding, later_presentation's.
SOUND_TABLE = later_presentation.SOUND_TABLE
SOUND_ENCODING = later_presentation.SOUND_ENCODING
# ================
# utf16
# ================
def utf16(rows):
	return b"\xff\xfe" + "".join("\t".join(row) + "\r\n" for row in rows).encode("utf-16-le")


# ================
# character_row
#
# A later character row holding only the cells admits reads.
# ================
def character_row(code, level):
	row = ["0"] * (winter.characters.LEVEL_COLUMN + 1)
	row[winter.characters.CODENAME_COLUMN], row[winter.characters.LEVEL_COLUMN] = code, str(level)
	return row


# ================
# info_row
#
# A later characterinfo row: service and id, then the native record.
# ================
def info_row(code):
	return ["1", "1029", code, code, "3.8", "none", "none", "none", "none", "none", "0,14,-8", "hit_2_greenblood", "none", "0", "0"]


# ================
# sound_rule
# ================
def sound_rule(code, kind, wav):
	return "\t".join(["1", code, kind, "-", "-", "-", "-", "0", "Common\\", wav, "80"])


# ================
# item_row
#
# A later item row: its codename, and for a balloon the skill its Desc1
# names.
# ================
def item_row(code, skill="xxx"):
	row = ["0"] * winter.ITEM_COLUMNS
	row[0], row[2], row[winter.ITEM_PARAM_DESCRIPTION] = "1", code, skill
	return row


NATIVE_SOUND = "\tMOB_CH_TIGER\tSND_STAND\t-\t-\t-\t-\t0\tCommon\\\ttiger.wav\t80\r\n"


# ================
# Staged
#
# The sentinel a patched pin check raises: reaching it proves the build
# went on to stage the rows from the later client.
# ================
class Staged(Exception):
	pass


# ================
# WinterSwitchTest
#
# The event's rows are game data, built in whenever the pinned v1.696
# client is there (#4925): the switch and its mode decide at boot what
# the server spawns and hands out, never what the build stages, so a
# character still holding a balloon after the event resolves it.
# ================
class WinterSwitchTest(unittest.TestCase):
	def test_the_switch_does_not_decide_the_build(self):
		for env in ({}, {winter.FLAG: "off"}, {winter.FLAG: "on", "SRO_CHRISTMAS_EVENT_MODE": "decoration"}, {winter.FLAG: "on"}):
			with self.subTest(env=env), tempfile.TemporaryDirectory() as folder:
				root = Path(folder)
				native, out = root / "native", root / "out"
				pk2_fixture.native_client(native, {})
				out.mkdir()

				# ================
				# staged
				# ================
				def staged(*_args, **_kwargs):
					raise Staged()

				with mock.patch.object(later_world_import, "require_pin", staged), self.assertRaises(Staged):
					winter.add_winter_monsters(native, out, {**env, build_env.V1696_ROOT_ENV: str(root / "client")})

	def test_without_the_later_client_a_build_reaps_without_reading_an_archive(self):
		with tempfile.TemporaryDirectory() as folder:
			root = Path(folder)
			native, out = root / "native", root / "out"
			pk2_fixture.native_client(native, {})
			out.mkdir()
			summary = winter.add_winter_monsters(native, out, {winter.FLAG: "on"})
			self.assertEqual(summary, {"enabled": False, "reason": f"{build_env.V1696_ROOT_ENV} is not set"})


# ================
# WinterAdmitsTest
# ================
class WinterAdmitsTest(unittest.TestCase):
	def test_the_pandora_box_rides_with_the_winter_kinds(self):
		self.assertTrue(winter.admits(character_row(winter.PANDORA_BOX, 1)))
		self.assertTrue(winter.admits(character_row("MOB_EV_WINTER_SNOWMAN", 1)))

	def test_other_event_kinds_and_kinds_over_the_cap_stay_out(self):
		self.assertFalse(winter.admits(character_row("MOB_EVENT_PANDORA_GOLD", 1)))
		self.assertFalse(winter.admits(character_row("MOB_EV_SNOWMAN", 1)))
		self.assertFalse(winter.admits(character_row("MOB_EV_WINTER_PRINCESS_130", cap110.MAX_LEVEL + 1)))


# ================
# WinterPresentationTest
# ================
class WinterPresentationTest(unittest.TestCase):
	# ================
	# test_the_box_gets_its_profile_and_an_old_build_loses_its_sounds
	#
	# The box names itself as its characterinfo base, so its own row
	# joins the native section (not the first profile's). Its sound
	# rules are later_presentation's: the import joins none.
	# ================
	def test_the_box_gets_its_profile_and_no_sound_rule(self):
		later = {
			# v1.696 ships skilleffect.txt as a stub; the rows are in the shards.
			"skilleffect.txt": utf16([["0"]]),
			"Skillaniset.txt": utf16([]),
			"Skilleffectset.txt": utf16([]),
			"characterinfo.txt": utf16([info_row(winter.PANDORA_BOX), info_row("MOB_EV_SNOWMAN")]),
			SOUND_TABLE: "\r\n".join([sound_rule(winter.PANDORA_BOX, "SND_STAND", "obj_knock1.wav"),
				sound_rule(winter.PANDORA_BOX, "VOC_SHOUT1", "obj_boxopen.wav"),
				sound_rule("MOB_EV_SNOWMAN", "SND_STAND", "snow.wav")]).encode(SOUND_ENCODING),
		}
		effect = "#section\tcharacterInfo\r\nMOB_CH_TIGER\tMOB_CH_TIGER\t2\r\n#section\tskill\r\nSKILL_ROW\r\n"
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({
			"skilleffect.txt": b"\xff\xfe" + effect.encode("utf-16-le"),
			SOUND_TABLE: NATIVE_SOUND.encode(SOUND_ENCODING),
		}))

		summary = winter.add_winter_presentation(variant, later_tables.Archive.of(later), {winter.PANDORA_BOX})

		self.assertIn(winter.PANDORA_BOX, summary["characterInfo"])
		effect_text = variant.read(pk2_fixture.text_path("skilleffect.txt")).decode("utf-16")
		self.assertIn(winter.PANDORA_BOX, winter.effects.characterinfo_codenames(effect_text))
		self.assertLess(effect_text.index(winter.PANDORA_BOX), effect_text.index("#section\tskill"))
		self.assertIsNone(variant.laid_file(pk2_fixture.text_path(SOUND_TABLE)))


# ================
# WinterItemRowsTest
#
# The flake and the balloons stage in ITEMS order; a missing row, or a
# balloon naming another skill than its own, refuses.
# ================
class WinterItemRowsTest(unittest.TestCase):
	def later_items(self):
		items = {code: item_row(code) for code in winter.ITEMS}
		items.update({code: item_row(code, skill) for code, skill in winter.BALLOON_SKILLS.items()})
		return items

	def test_the_flake_and_the_balloons_stage_in_order(self):
		rows = winter.select_item_rows(self.later_items())
		self.assertEqual([row[2] for row in rows], list(winter.ITEMS))
		self.assertEqual(len(winter.BALLOON_SKILLS), 4)

	def test_a_missing_balloon_refuses(self):
		items = self.later_items()
		del items["ITEM_EVENT_BALLOON_B_EDENP_INT"]
		with self.assertRaisesRegex(ValueError, "no item row ITEM_EVENT_BALLOON_B_EDENP_INT"):
			winter.select_item_rows(items)

	def test_a_balloon_naming_another_skill_refuses(self):
		items = self.later_items()
		items["ITEM_EVENT_BALLOON_A_EDENP_DMG_UP"][winter.ITEM_PARAM_DESCRIPTION] = "SKILL_MALL_BALLOON_A_ROC_DMG_UP_01"
		with self.assertRaisesRegex(ValueError, "names skill"):
			winter.select_item_rows(items)

	# ================
	# test_the_gifts_have_texts_of_their_own
	#
	# The worn mall balloon's text may say it grants no buff; the gift that
	# does grant one keeps the later client's words under its own symbol.
	# ================
	def test_the_gifts_have_texts_of_their_own(self):
		code, shared = "ITEM_EVENT_BALLOON_B_EDENP_STR", "SN_ITEM_MALL_BALLOON_B_EDENP_STR"
		items = self.later_items()
		items[code][winter.ITEM_NAME], items[code][winter.ITEM_DESCRIPTION] = shared, shared + "_TT_DESC"
		row = next(row for row in winter.select_item_rows(items) if row[2] == code)
		self.assertEqual((row[winter.ITEM_NAME], row[winter.ITEM_DESCRIPTION]),
			("SN_ITEM_EVENT_BALLOON_B_EDENP_STR", "SN_ITEM_EVENT_BALLOON_B_EDENP_STR_TT_DESC"))
		self.assertEqual(items[code][winter.ITEM_NAME], shared)
		texts = winter.with_event_texts({shared: ["1", shared, "Edenp Balloon"], "SN_OTHER": ["1", "SN_OTHER", "x"]})
		self.assertEqual(texts[row[winter.ITEM_NAME]], ["1", row[winter.ITEM_NAME], "Edenp Balloon"])
		self.assertEqual(texts[shared], ["1", shared, "Edenp Balloon"])
		self.assertEqual(len(texts), 3)

	def test_a_rebuild_leaves_the_worn_balloons_texts(self):
		prior = {"itemSymbols": ["SN_ITEM_MALL_BALLOON_B_EDENP_STR", "SN_ITEM_ETC_E091216_SNOWFLAKE"]}
		self.assertEqual(winter.stale_symbols(prior), ["SN_ITEM_ETC_E091216_SNOWFLAKE"])
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({
			winter.SKILL_SHARD: utf16([["1", "SN_ITEM_MALL_BALLOON_B_EDENP_STR", "SN_OTHER"]]),
		}))
		winter.name_balloon_skills_apart(variant)
		named = variant.read(pk2_fixture.text_path(winter.SKILL_SHARD))
		self.assertEqual(named, utf16([["1", "SN_ITEM_EVENT_BALLOON_B_EDENP_STR", "SN_OTHER"]]))



# ================
# skill_row
#
# A later skill row: its identity, group and codename, the rest zero.
# ================
def skill_row(identity, group, code):
	row = ["0"] * winter.SKILL_COLUMNS
	row[0], row[1], row[winter.SKILL_GROUP], row[winter.SKILL_CODENAME] = "1", str(identity), str(group), code
	return row


# ================
# WinterLuckPotionTest
#
# The luck potion is the Hit Scroll's rows under its own names: the item
# names the authored skill and its own icon, sealed (the SoX
# shine); the skill runs
# "luck 5" for 30 minutes in a replacement group above every later one,
# with no overlap word; a missing template refuses.
# ================
class WinterLuckPotionTest(unittest.TestCase):
	def test_the_potion_is_the_hit_scroll_with_a_luck_program(self):
		items = {winter.LUCK_TEMPLATE_ITEM: item_row(winter.LUCK_TEMPLATE_ITEM, "SKILL_ETC_E051123_HIT_SCROLL_01")}
		hit = skill_row(3965, 362, winter.LUCK_TEMPLATE_SKILL)
		hit[winter.SKILL_OVERLAP] = "14"
		item, skill, texts = winter.author_luck_potion(items, [hit, skill_row(31172, 903, "SKILL_OTHER")])
		self.assertEqual((item[2], item[winter.ITEM_ICON], item[winter.ITEM_PARAM_DESCRIPTION], item[winter.ITEM_RARITY], item[winter.ITEM_CLASS]),
			(winter.LUCK_POTION, winter.LUCK_ICON, winter.LUCK_SKILL, winter.ITEM_RARITY_SEALED, winter.ITEM_CLASS_NONE))
		self.assertEqual((skill[winter.SKILL_CODENAME], skill[winter.SKILL_GROUP], skill[winter.SKILL_OVERLAP]), (winter.LUCK_SKILL, "904", "0"))
		self.assertEqual(skill[winter.SKILL_PARAMS_FIRST:winter.SKILL_PARAMS_FIRST + 5],
			["1667396966", "1685418593", "1800000", str(winter.param_word("luck")), "5"])
		self.assertEqual(len(skill), winter.SKILL_COLUMNS)
		self.assertEqual([row[1] for row in texts], [winter.LUCK_NAME, winter.LUCK_DESCRIPTION])
		self.assertEqual(hit[winter.SKILL_OVERLAP], "14")

	def test_a_missing_template_refuses(self):
		with self.assertRaisesRegex(ValueError, "no item row"):
			winter.author_luck_potion({}, [skill_row(3965, 362, winter.LUCK_TEMPLATE_SKILL)])
		items = {winter.LUCK_TEMPLATE_ITEM: item_row(winter.LUCK_TEMPLATE_ITEM)}
		with self.assertRaisesRegex(ValueError, "no skill row"):
			winter.author_luck_potion(items, [skill_row(1, 1, "SKILL_OTHER")])


if __name__ == "__main__":
	unittest.main()
