"""
===========================================================================

test_balloon_cosmetic_text.py - the cosmetic balloons' text (wave 1 slice 12)

With SRO_BALLOON_BUFF_OFF on, the name table's balloon rows drop their
buff: the name its bracketed buff, the tooltip everything but its shape.
Off, and for every other row, the table is untouched.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import unittest

from avatars import balloon_import
from test_cap110_items import utf16
from vsro import import_vsro_alexandria as tables

ENGLISH = balloon_import.TEXT_ENGLISH
ROW_CELLS = 16
SWITCH_ON = {balloon_import.BUFF_OFF_FLAG: "on"}
SWITCH_OFF = {balloon_import.BUFF_OFF_FLAG: "off"}
ROC_NAME = "SN_ITEM_MALL_BALLOON_A_ROC_DMG_UP"
ROC_TOOLTIP = ROC_NAME + "_TT_DESC"
ROC_TOOLTIP_TEXT = (
	"<sml2>This balloon, shaped like Roc the Monster Bird, increases damage for 30 minutes.<br><br>"
	"<strong>Note</strong><br>Cannot be used simultaneously with STR and INT increase balloons.</sml2>"
)
OTHER_KEY = "SN_ITEM_ETC_POTION (Large)"


# ================
# text_row
#
# One name-table row: the key, its English text, and the English copied
# into one translation cell as a later row carries it.
# ================
def text_row(key, english):
	row = ["1", key] + [""] * (ROW_CELLS - 2)
	row[ENGLISH] = english
	row[ENGLISH + 1] = english
	return row


# ================
# fixture_table
# ================
def fixture_table():
	return utf16([
		text_row(ROC_NAME, "Roc Balloon (Damage Increase)"),
		text_row(ROC_TOOLTIP, ROC_TOOLTIP_TEXT),
		text_row(OTHER_KEY, "Potion (Large)"),
	])


# ================
# english_by_key
# ================
def english_by_key(raw):
	return {row[1]: (row[ENGLISH], row[ENGLISH + 1]) for row in tables.table_rows(raw)}


class CosmeticBalloonTextTest(unittest.TestCase):
	def test_switch_on_rewrites_the_balloon_rows(self):
		text = english_by_key(balloon_import.cosmetic_texts(fixture_table(), SWITCH_ON))
		cosmetic = "<sml2>This balloon, shaped like Roc the Monster Bird, floats beside you while worn. It is cosmetic and grants no buff.</sml2>"
		self.assertEqual(text[ROC_NAME], ("Roc Balloon", "Roc Balloon"))
		self.assertEqual(text[ROC_TOOLTIP], (cosmetic, cosmetic))
		self.assertEqual(text[OTHER_KEY], ("Potion (Large)", "Potion (Large)"))

	def test_switch_off_keeps_the_table_bytes(self):
		raw = fixture_table()
		self.assertIs(balloon_import.cosmetic_texts(raw, SWITCH_OFF), raw)


if __name__ == "__main__":
	unittest.main()
