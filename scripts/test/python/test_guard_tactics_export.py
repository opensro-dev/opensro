"""
===========================================================================
test_guard_tactics_export.py - default tactics read from the table export.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pathlib
import re
import tempfile
import unittest

from build import import_siege_guard_tactics as tactics

HELPER = "MOB_GOD_TOGUI_TOGUICRAZY_A1"
HELPER_ID, OTHER_ID = "7", "8"


# ================
# write_export
#
# An export of two objects, with the given (tactics ID, object ID) rows. Every
# other cell holds its own column's number.
# ================
def write_export(directory, rows):
	objects = [["Service", "ID", "CodeName128"], ["1", HELPER_ID, HELPER], ["1", OTHER_ID, "MOB_CH_MANGNYANG"]]
	header = list(tactics.EXPORT_COLUMNS.values())
	for prefix in ("DiversionBasisData", "DiversionKeepBasisData"):
		header += [prefix + str(n) for n in range(1, tactics.BASIS_COUNT + 1)]
	cells = [str(n) for n in range(len(header))]
	table = [header] + [[tactics_id, object_id] + cells[2:] for tactics_id, object_id in rows]
	for name, lines in ((tactics.OBJECT_TABLE, objects), (tactics.TACTICS_TABLE, table)):
		text = "\r\n".join("\t".join(line) for line in lines)
		(directory / name).write_bytes(text.encode("utf-16"))


class GuardTacticsExportTests(unittest.TestCase):
	# ================
	# read
	# ================
	def read(self, rows, want=1):
		with tempfile.TemporaryDirectory() as name:
			directory = pathlib.Path(name)
			write_export(directory, rows)
			return tactics.export_tactics(directory, re.compile("MOB_GOD_.*"), want)

	# ================
	# test_rows_of_the_admitted_objects
	#
	# Sorted by tactics, a repeated row once, nobody else's rows.
	# ================
	def test_rows_of_the_admitted_objects(self):
		rows = self.read([("30", HELPER_ID), ("20", HELPER_ID), ("20", HELPER_ID), ("10", OTHER_ID)])
		self.assertEqual(list(rows), [HELPER])
		self.assertEqual([row["ID"] for row in rows[HELPER]], [20, 30])
		first = rows[HELPER][0]
		self.assertEqual(first["ObjectID"], int(HELPER_ID))
		self.assertEqual(first["SightRange"], list(tactics.EXPORT_COLUMNS).index("SightRange"))
		start = len(tactics.EXPORT_COLUMNS)
		self.assertEqual(first["DiversionBasisData"], list(range(start, start + tactics.BASIS_COUNT)))

	# ================
	# test_an_incomplete_set_is_refused
	# ================
	def test_an_incomplete_set_is_refused(self):
		with self.assertRaises(ValueError):
			self.read([("20", HELPER_ID)], want=2)


if __name__ == "__main__":
	unittest.main()
