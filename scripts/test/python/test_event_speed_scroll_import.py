"""
===========================================================================

test_event_speed_scroll_import.py - the event Moving Speed Scroll's row change

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import tempfile
import unittest
from pathlib import Path

from content import event_speed_scroll_import as scroll
from content import variant_tables
import pk2_fixture

MARK = variant_tables.UTF16_MARK
# The changing columns of a skill row: states, speed word and value.
COLUMNS = (18, 72, 73)
SHIPPED = ("6", "1752396901", "50")
CHANGED = ("255", "1752396851", "25")
SKILL_COLUMNS = 118
OTHER_SKILL = "SKILL_ETC_SPEED_UP_BASIC_01"


# ================
# table
# ================
def table(*rows):
	return MARK + "".join("\t".join(row) + "\r\n" for row in rows).encode("utf-16-le")


# ================
# skill
#
# A skill row holding values in the columns the change touches.
# ================
def skill(code, values):
	row = ["1", "3966", "363", code, *["0"] * (SKILL_COLUMNS - 4)]
	for column, value in zip(COLUMNS, values):
		row[column] = value
	return row


# ================
# text
#
# A name row with its English in column 8.
# ================
def text(symbol, english):
	return ["1", symbol, "\ub450\ub8e8", "", "", "a\nb", "", "", english, "", ""]


# ================
# shipped
#
# The two tables with the scroll's records between two others; the text
# neighbour holds a line break inside its cell, as shipped texts do.
# ================
def shipped():
	return {
		variant_tables.text_path(scroll.SKILL_SHARD): table(
			skill("SKILL_FIRST_01", SHIPPED), skill(scroll.SCROLL_SKILL, SHIPPED),
			skill(OTHER_SKILL, SHIPPED)),
		variant_tables.text_path(scroll.NAME_TABLE): table(
			text("SN_FIRST", "one"), text(scroll.SCROLL_DESCRIPTION, scroll.SHIPPED_TEXT), text("SN_LAST", scroll.SHIPPED_TEXT)),
	}


class EventSpeedScroll(unittest.TestCase):
	# ================
	# build
	#
	# The layer run over the files, times over; the two tables' text.
	# ================
	def build(self, files, times=1):
		with tempfile.TemporaryDirectory() as folder:
			native, out = Path(folder) / "native", Path(folder) / "out"
			pk2_fixture.native_client(native, files)
			out.mkdir()
			for _ in range(times):
				scroll.add_event_speed_scroll(native, out)
			return {path: pk2_fixture.read_variant(native, out, path).decode("utf-16") for path in files}

	# ================
	# test_only_the_scroll_changes
	# ================
	def test_only_the_scroll_changes(self):
		before = {path: raw.decode("utf-16").split("\r\n") for path, raw in shipped().items()}
		after = {path: text.split("\r\n") for path, text in self.build(shipped()).items()}
		for path, lines in before.items():
			self.assertEqual([at for at, line in enumerate(lines) if line != after[path][at]], [1], path)
		row = after[variant_tables.text_path(scroll.SKILL_SHARD)][1].split("\t")
		self.assertEqual(tuple(row[column] for column in COLUMNS), CHANGED)
		self.assertIn("25% increase on top", after[variant_tables.text_path(scroll.NAME_TABLE)][1])

	# ================
	# test_a_second_build_changes_nothing
	# ================
	def test_a_second_build_changes_nothing(self):
		self.assertEqual(self.build(shipped()), self.build(shipped(), times=2))

	# ================
	# test_a_record_that_does_not_read_as_shipped_refuses
	# ================
	def test_a_record_that_does_not_read_as_shipped_refuses(self):
		files = shipped()
		files[variant_tables.text_path(scroll.SKILL_SHARD)] = table(skill(scroll.SCROLL_SKILL, ("6", "1752396901", "30")))
		with self.assertRaisesRegex(ValueError, "does not read as shipped"):
			self.build(files)
		files[variant_tables.text_path(scroll.SKILL_SHARD)] = table(skill(OTHER_SKILL, SHIPPED))
		with self.assertRaisesRegex(ValueError, "in 0 records"):
			self.build(files)


if __name__ == "__main__":
	unittest.main()
