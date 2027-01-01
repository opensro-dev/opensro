"""
===========================================================================

test_styria_blessings_import.py - the Styria Clash blessings' skill rows

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_fixtures
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import styria_blessings_import as blessings
from content import variant_tables
from content.reset_scroll_import import text_row
import pk2_fixture

SKILL_COLUMNS = 118
NATIVE_SHARD = "skilldata_5000.txt"
ICON = 61
OLD_VALUES = ("20", "20")


# ================
# scroll_row
#
# A native scroll as shipped: a timed buff for half an hour.
# ================
def scroll_row(code, identity):
	row = ["1", str(identity), "310", code, *["0"] * (SKILL_COLUMNS - 4)]
	row[blessings.CASTING_STATES], row[ICON] = "6", f"item\\etc\\{code.lower()}.ddj"
	row[blessings.PROGRAM:blessings.PROGRAM + 6] = [str(blessings.TIMED_BUFF), str(blessings.DURATION), "1800000", "1", *OLD_VALUES]
	return row


class StyriaBlessings(unittest.TestCase):
	# ================
	# build
	#
	# One run per word of the switch; the shard's rows by codename, the
	# index and the name table.
	# ================
	def build(self, *words, rows=None):
		rows = rows or [scroll_row(source, 3100 + at) for at, (_, source, *_) in enumerate(blessings.BLESSINGS)]
		with tempfile.TemporaryDirectory() as folder:
			native, out = Path(folder) / "native", Path(folder) / "out"
			pk2_fixture.native_client(native, {})
			text = pk2_fixture.variant_text(out)
			text.mkdir(parents=True)
			later_fixtures.write_sharded(text, blessings.SKILL_INDEX, {NATIVE_SHARD: rows})
			(text / blessings.NAME_TABLE).write_bytes(variant_tables.encode_rows([text_row("SN_FIRST", "one")]))
			for word in words:
				with mock.patch.dict(os.environ, {blessings.FLAG: word}):
					blessings.add_styria_blessings(native, out)
			shard = text / blessings.SKILL_SHARD
			staged = shard.read_bytes().decode("utf-16").split("\r\n") if shard.exists() else []
			staged = {row[blessings.CODENAME]: row for row in (line.split("\t") for line in staged if line)}
			index = (text / blessings.SKILL_INDEX).read_bytes().decode("utf-16").split()
			names = (text / blessings.NAME_TABLE).read_bytes().decode("utf-16")
			return staged, index, names, (out / blessings.MARKER).exists()

	# ================
	# test_each_blessing_is_its_scroll_with_its_own_effect
	# ================
	def test_each_blessing_is_its_scroll_with_its_own_effect(self):
		staged, index, names, _ = self.build("on")
		self.assertEqual(set(staged), set(blessings.CODES))
		self.assertEqual([name.lower() for name in index], [NATIVE_SHARD, blessings.SKILL_SHARD])
		numbers = {row[blessings.ID] for row in staged.values()}
		self.assertEqual(len(numbers), len(staged))
		for code, source, name, tooltip, effect in blessings.BLESSINGS:
			row = staged[code]
			self.assertEqual(len(row), SKILL_COLUMNS)
			self.assertEqual(row[ICON], f"item\\etc\\{source.lower()}.ddj")
			self.assertEqual(row[blessings.CHAIN], row[blessings.ID])
			self.assertEqual(row[blessings.CASTING_STATES], "0")
			program = [str(word) for word in (blessings.TIMED_BUFF, blessings.DURATION, 120000, *effect)]
			self.assertEqual(row[blessings.PROGRAM:], program + ["0"] * (SKILL_COLUMNS - blessings.PROGRAM - len(program)))
			for symbol, text in ((blessings.NAME_SYMBOL, name), (blessings.TOOLTIP_SYMBOL, tooltip)):
				self.assertIn(f"{row[symbol]}\t{text}", names)

	# ================
	# test_a_second_build_changes_nothing
	# ================
	def test_a_second_build_changes_nothing(self):
		self.assertEqual(self.build("on"), self.build("on", "on"))

	# ================
	# test_off_takes_everything_back
	# ================
	def test_off_takes_everything_back(self):
		self.assertEqual(self.build("on", "off"), self.build("off"))

	# ================
	# test_a_tree_without_the_scrolls_refuses
	# ================
	def test_a_tree_without_the_scrolls_refuses(self):
		with self.assertRaisesRegex(ValueError, "has no skill .*DAMAGE_ABS_20P"):
			self.build("on", rows=[scroll_row(blessings.BLESSINGS[0][1], 3100)])

	# ================
	# test_a_scroll_of_another_shape_refuses
	# ================
	def test_a_scroll_of_another_shape_refuses(self):
		rows = [scroll_row(source, 3100 + at) for at, (_, source, *_) in enumerate(blessings.BLESSINGS)]
		rows[2][blessings.PROGRAM] = "1"
		with self.assertRaisesRegex(ValueError, "no timed buff"):
			self.build("on", rows=rows)


if __name__ == "__main__":
	unittest.main()
