"""
===========================================================================

test_pet_inference.py - rows for the COS models no client ships a row for

Synthetic later-layout rows stand in for the VSRO templates: the gorilla
follows the bear's two growth forms, the frilled lizard the raccoon dog,
and the fourth dragon horse tier extends the first three. Premium and
event scrolls never become the inferred kind's scroll, a missing
template infers nothing, and an icon no tree holds takes the template's.
The archive kinds (models only the owner's archive ships) reskin a
template family on a new model, levels and scrolls included.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import unittest

from content import alexandria_npcs as characters  # noqa: E402
from cap110 import cap110_items as items  # noqa: E402
from content import pet_inference as inference  # noqa: E402
from content import pet_rows  # noqa: E402

CHAR_COLUMNS = characters.VSRO_CHARACTER_COLUMNS


# ================
# char_row / scroll_row / text_row
# ================
def char_row(code, identity, model, icon, level="1", hp="100", base="", following=""):
	row = ["0"] * CHAR_COLUMNS
	row[characters.ID_COLUMN] = str(identity)
	row[characters.CODENAME_COLUMN] = code
	row[characters.FIRST_FORM_COLUMN] = base or "xxx"
	row[characters.NAME_KEY_COLUMN] = "SN_" + pet_rows.family_of(code)
	row[characters.NEXT_FORM_COLUMN] = following or "xxx"
	row[characters.MODEL_COLUMN] = model
	row[characters.ICON_COLUMN] = icon
	row[characters.LEVEL_COLUMN] = level
	row[characters.MAX_HP_COLUMN] = hp
	return row


def scroll_row(code, identity, assoc, icon="cos\\item_cos_c_scroll.ddj", level="60"):
	row = ["0"] * items.ITEM_COLUMNS
	row[items.SERVICE] = "1"
	row[items.IDENTITY] = str(identity)
	row[items.CODENAME] = code
	row[items.NAME_KEY] = "SN_" + code
	row[items.DESCRIPTION_KEY] = "SN_" + code + "_TT_DESC"
	row[33] = level
	row[items.ICON] = icon
	row[items.SUMMONED_CHARACTER] = assoc
	return row


def text_row(key, english):
	row = ["1", key, "korean"] + ["0"] * 13
	row[characters.TEXT_ENGLISH_COLUMN] = english
	return row


def bears():
	return [
		char_row("COS_P_BEAR_001", 100, "cos\\p_BEAR01.bsr", "cos\\cos_p_bear.ddj", base="COS_P_BEAR_001", following="COS_P_BEAR_002"),
		char_row("COS_P_BEAR_002", 101, "cos\\p_BEAR02.bsr", "cos\\cos_p_bear.ddj", level="40", base="COS_P_BEAR_001"),
	]


def dragon_horses():
	tiers = [("1", "3918", "75", "8875", "60"), ("2", "3919", "90", "14130", "75"), ("3", "3920", "105", "21957", "90")]
	chars = [char_row(f"COS_C_DHORSE{tier}", identity, f"cos\\c_dhorse{tier}.bsr", f"cos\\cos_c_dhorse{tier}.ddj", level, hp)
		for tier, identity, level, hp, _ in tiers]
	scrolls = [scroll_row(f"ITEM_COS_C_DHORSE{tier}", 3900 + int(tier), f"COS_C_DHORSE{tier}", level=need)
		for tier, _, _, _, need in tiers]
	return chars, scrolls


class GrowthKindTests(unittest.TestCase):
	# ================
	# test_gorilla_follows_the_bear_forms
	#
	# Both bear forms become gorilla forms: codes, the growth chain
	# columns, the two models and the plain scroll; the premium scroll
	# never becomes the gorilla's.
	# ================
	def test_gorilla_follows_the_bear_forms(self):
		scrolls = [scroll_row("ITEM_COS_P_BEAR_SCROLL", 23322, "COS_P_BEAR_001", "cos\\item_cos_p_bear_scroll.ddj"),
			scroll_row("ITEM_PRE_COS_P_GORILLA_SCROLL", 35562, "COS_P_GORILLA_001")]
		chars, item_rows, _ = inference.infer_kinds(bears(), scrolls, {})
		gorillas = [row for row in chars if row[characters.CODENAME_COLUMN].startswith("COS_P_GORILLA")]
		self.assertEqual([row[characters.CODENAME_COLUMN] for row in gorillas], ["COS_P_GORILLA_001", "COS_P_GORILLA_002"])
		self.assertEqual([row[characters.MODEL_COLUMN] for row in gorillas], ["cos\\p_gorilla01.bsr", "cos\\p_gorilla02.bsr"])
		self.assertEqual(gorillas[0][characters.NEXT_FORM_COLUMN], "COS_P_GORILLA_002")
		self.assertEqual(gorillas[1][characters.FIRST_FORM_COLUMN], "COS_P_GORILLA_001")
		self.assertEqual(gorillas[0][characters.LEVEL_COLUMN], "1")
		self.assertEqual([row[items.CODENAME] for row in item_rows], ["ITEM_COS_P_GORILLA_SCROLL"])
		self.assertEqual(item_rows[0][items.SUMMONED_CHARACTER], "COS_P_GORILLA_001")

	# ================
	# test_absent_icon_takes_the_templates
	# ================
	def test_absent_icon_takes_the_templates(self):
		scrolls = [scroll_row("ITEM_COS_P_BEAR_SCROLL", 23322, "COS_P_BEAR_001", "cos\\item_cos_p_bear_scroll.ddj")]

		def has_icon(name):
			return "gorilla" not in name

		lizards = [char_row("COS_P_RACCOONDOG", 300, "cos\\p_raccoondog.bsr", "cos\\cos_p_raccoondog.ddj")]
		lizard_scrolls = [scroll_row("ITEM_COS_P_RACCOONDOG_SCROLL", 301, "COS_P_RACCOONDOG", "cos\\item_cos_p_raccoondog_scroll.ddj")]
		chars, item_rows, _ = inference.infer_kinds(bears() + lizards, scrolls + lizard_scrolls, {}, has_icon)
		by_code = {row[characters.CODENAME_COLUMN]: row for row in chars}
		self.assertEqual(by_code["COS_P_GORILLA_001"][characters.ICON_COLUMN], "cos\\cos_p_bear.ddj")
		# The lizard's own icon name is held, so it keeps it.
		self.assertEqual(by_code["COS_P_FRILLED_LIZARD"][characters.ICON_COLUMN], "cos\\cos_p_frilled_lizard.ddj")
		self.assertEqual({row[items.CODENAME]: row[items.ICON] for row in item_rows}["ITEM_COS_P_GORILLA_SCROLL"],
			"cos\\item_cos_p_bear_scroll.ddj")
		self.assertEqual(by_code["COS_P_FRILLED_LIZARD"][characters.MODEL_COLUMN], "cos\\p_frilled_lizard.bsr")
		self.assertIn("ITEM_COS_P_FRILLED_LIZARD_SCROLL", [row[items.CODENAME] for row in item_rows])

	# ================
	# test_missing_template_infers_nothing
	# ================
	def test_missing_template_infers_nothing(self):
		self.assertEqual(inference.infer_kinds([], [], {}), ([], [], []))

	# ================
	# test_names_carry_the_kind_in_every_language_cell
	# ================
	def test_names_carry_the_kind_in_every_language_cell(self):
		scrolls = [scroll_row("ITEM_COS_P_BEAR_SCROLL", 23322, "COS_P_BEAR_001")]
		texts = {"SN_COS_P_BEAR": text_row("SN_COS_P_BEAR", "Bear"),
			"SN_ITEM_COS_P_BEAR_SCROLL": text_row("SN_ITEM_COS_P_BEAR_SCROLL", "Bear Summon Scroll")}
		_, _, text_rows = inference.infer_kinds(bears(), scrolls, texts)
		by_key = {row[characters.TEXT_KEY_COLUMN]: row for row in text_rows}
		self.assertEqual(sorted(by_key), ["SN_COS_P_GORILLA", "SN_ITEM_COS_P_GORILLA_SCROLL"])
		self.assertEqual(by_key["SN_ITEM_COS_P_GORILLA_SCROLL"][characters.TEXT_ENGLISH_COLUMN], "Gorilla Summon Scroll")
		# The Korean cell no longer says bear; the numeric cells stay.
		self.assertEqual(by_key["SN_COS_P_GORILLA"][2], "Gorilla")
		self.assertEqual(by_key["SN_COS_P_GORILLA"][0], "1")


class TierKindTests(unittest.TestCase):
	# ================
	# test_fourth_dragon_horse_extends_the_tiers
	#
	# Level and scroll level step by 15 (linear); HP grows by the last
	# tier's ratio; the identity steps on; the model is tier 4's.
	# ================
	def test_fourth_dragon_horse_extends_the_tiers(self):
		chars, scrolls = dragon_horses()
		inferred, item_rows, _ = inference.infer_kinds(chars, scrolls, {})
		horse = [row for row in inferred if row[characters.CODENAME_COLUMN] == "COS_C_DHORSE4"]
		self.assertEqual(len(horse), 1)
		self.assertEqual(horse[0][characters.LEVEL_COLUMN], "120")
		self.assertEqual(horse[0][characters.MAX_HP_COLUMN], str(round(21957 * 21957 / 14130)))
		self.assertEqual(horse[0][characters.ID_COLUMN], "3921")
		self.assertEqual(horse[0][characters.MODEL_COLUMN], "cos\\c_dhorse4.bsr")
		self.assertEqual(horse[0][characters.NAME_KEY_COLUMN], "SN_COS_C_DHORSE4")
		self.assertEqual([row[items.CODENAME] for row in item_rows], ["ITEM_COS_C_DHORSE4"])
		self.assertEqual(item_rows[0][33], "105")
		self.assertEqual(item_rows[0][items.SUMMONED_CHARACTER], "COS_C_DHORSE4")
		# The shared scroll icon is the same every tier, so it is kept.
		self.assertEqual(item_rows[0][items.ICON], "cos\\item_cos_c_scroll.ddj")

	# ================
	# test_tier_portrait_falls_down_to_a_held_tier
	#
	# v1.150 ships only the first tier's portrait; tier 4 takes it rather
	# than the third tier's name, which no tree holds either.
	# ================
	def test_tier_portrait_falls_down_to_a_held_tier(self):
		chars, scrolls = dragon_horses()

		def has_icon(name):
			return name == "cos/cos_c_dhorse1.ddj"

		inferred, _, _ = inference.infer_kinds(chars, scrolls, {}, has_icon)
		horse = [row for row in inferred if row[characters.CODENAME_COLUMN] == "COS_C_DHORSE4"][0]
		self.assertEqual(horse[characters.ICON_COLUMN], "cos\\cos_c_dhorse1.ddj")

	# ================
	# test_an_ambiguous_tier_scroll_infers_nothing
	#
	# Two scrolls for one tier (v1.696's ITEM_COS_LEVEL_ copy) leave no
	# single row to extrapolate; the kind is not guessed.
	# ================
	def test_an_ambiguous_tier_scroll_infers_nothing(self):
		chars, scrolls = dragon_horses()
		scrolls.append(scroll_row("ITEM_COS_LEVEL_C_DHORSE1", 50000, "COS_C_DHORSE1"))
		inferred, _, _ = inference.infer_kinds(chars, scrolls, {})
		self.assertNotIn("COS_C_DHORSE4", [row[characters.CODENAME_COLUMN] for row in inferred])


class ArchiveKindTests(unittest.TestCase):
	# ================
	# archive
	# ================
	def archive(self, chars, scrolls, texts=None):
		return inference.infer_kinds(chars, scrolls, texts or {}, kinds=inference.ARCHIVE_KINDS)

	# ================
	# test_hell_horse_reskins_every_pegasus_level
	#
	# Each levelled Pegasus row becomes a Hell Horse row of the same
	# level on c_hell_horse.bsr; the scroll summons the Hell Horse; the
	# level suffix survives, so family_of groups them as one kind.
	# ================
	def test_hell_horse_reskins_every_pegasus_level(self):
		chars = [char_row(f"COS_C_PEGASUS_{level}", 200 + level, "cos\\c_pegasus.bsr", "cos\\cos_c_pegasus.ddj", str(level))
			for level in (5, 10)]
		scrolls = [scroll_row("ITEM_COS_C_PEGASUS_SCROLL", 250, "COS_C_PEGASUS_5")]
		texts = {"SN_COS_C_PEGASUS": text_row("SN_COS_C_PEGASUS", "Pegasus")}
		inferred, item_rows, text_rows = self.archive(chars, scrolls, texts)
		hell = [row for row in inferred if pet_rows.family_of(row[characters.CODENAME_COLUMN]) == "COS_C_HELLHORSE"]
		self.assertEqual([row[characters.CODENAME_COLUMN] for row in hell], ["COS_C_HELLHORSE_5", "COS_C_HELLHORSE_10"])
		self.assertEqual([row[characters.LEVEL_COLUMN] for row in hell], ["5", "10"])
		self.assertEqual(hell[0][characters.MODEL_COLUMN], "cos\\c_hell_horse.bsr")
		by_code = {row[items.CODENAME]: row for row in item_rows}
		self.assertEqual(by_code["ITEM_COS_C_HELLHORSE_SCROLL"][items.SUMMONED_CHARACTER], "COS_C_HELLHORSE_5")
		names = {row[characters.TEXT_KEY_COLUMN]: row[characters.TEXT_ENGLISH_COLUMN] for row in text_rows}
		self.assertEqual(names["SN_COS_C_HELLHORSE"], "Hell Horse")
		self.assertEqual(names["SN_COS_C_SOULHORSE"], "Soul Horse")

	# ================
	# test_kinds_sharing_a_template_never_share_an_identity
	#
	# Hell and Soul Horse both copy the Pegasus rows: every inferred
	# character and scroll takes an identity the source and every other
	# inferred row leave free.
	# ================
	def test_kinds_sharing_a_template_never_share_an_identity(self):
		chars = [char_row("COS_C_PEGASUS_5", 205, "cos\\c_pegasus.bsr", "cos\\cos_c_pegasus.ddj", "5")]
		scrolls = [scroll_row("ITEM_COS_C_PEGASUS_SCROLL", 250, "COS_C_PEGASUS_5")]
		inferred, item_rows, _ = self.archive(chars, scrolls)
		identities = [int(row[characters.ID_COLUMN]) for row in inferred] + [int(row[items.IDENTITY]) for row in item_rows]
		self.assertEqual(len(identities), 4)
		self.assertEqual(len(set(identities)), 4)
		self.assertFalse(set(identities) & {205, 250})

	# ================
	# test_year_skin_tags_codes_and_renames_its_scroll
	#
	# The 2011 donkey keeps its levels under a tag family_of cannot strip,
	# its scroll (named apart from the family code) is renamed too, and
	# its name gains the year.
	# ================
	def test_year_skin_tags_codes_and_renames_its_scroll(self):
		chars = [char_row("COS_T46_DONKEY_20", 400, "cos\\t_donkey.bsr", "cos\\cos_t_donkey.ddj", "20")]
		scrolls = [scroll_row("ITEM_COS_T_DONKEY", 401, "COS_T46_DONKEY_20")]
		texts = {"SN_COS_T46_DONKEY": text_row("SN_COS_T46_DONKEY", "Donkey"),
			"SN_ITEM_COS_T_DONKEY": text_row("SN_ITEM_COS_T_DONKEY", "Donkey")}
		inferred, item_rows, text_rows = self.archive(chars, scrolls, texts)
		self.assertEqual([row[characters.CODENAME_COLUMN] for row in inferred], ["COS_T46_DONKEY_Y2011_20"])
		self.assertEqual(pet_rows.family_of("COS_T46_DONKEY_Y2011_20"), "COS_T46_DONKEY_Y2011")
		self.assertEqual(inferred[0][characters.MODEL_COLUMN], "cos\\t_donkey_2011.bsr")
		self.assertEqual([row[items.CODENAME] for row in item_rows], ["ITEM_COS_T_DONKEY_Y2011"])
		self.assertEqual(item_rows[0][items.SUMMONED_CHARACTER], "COS_T46_DONKEY_Y2011_20")
		names = {row[characters.TEXT_KEY_COLUMN]: row[characters.TEXT_ENGLISH_COLUMN] for row in text_rows}
		self.assertEqual(names, {"SN_COS_T46_DONKEY_Y2011": "Donkey (2011)", "SN_ITEM_COS_T_DONKEY_Y2011": "Donkey (2011)"})

	# ================
	# test_a_family_the_source_has_is_never_inferred
	# ================
	def test_a_family_the_source_has_is_never_inferred(self):
		chars = [char_row("COS_P_GOLDPIG", 500, "cos\\p_goldpig.bsr", "cos\\cos_p_goldpig.ddj"),
			char_row("COS_P_BLACKPIG", 501, "cos\\p_blackpig.bsr", "cos\\cos_p_blackpig.ddj")]
		inferred, _, _ = self.archive(chars, [])
		self.assertEqual([row[characters.CODENAME_COLUMN] for row in inferred], ["COS_P_NULLSFAV"])
		self.assertEqual(inferred[0][characters.MODEL_COLUMN], "cos\\monsown.bsr")


if __name__ == "__main__":
	unittest.main()
