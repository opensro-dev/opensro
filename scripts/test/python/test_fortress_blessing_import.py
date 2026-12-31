"""
===========================================================================
test_fortress_blessing_import.py - the fortress blessings' skills (#4980)

On, the six skills stage in the import's own shard with their animation
sets, names and tooltip texts; a rebuild keeps the identities and the
bytes. A client without one of the skills or texts refuses by name. Off,
the tree is byte for byte what it was.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import later_fixtures
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from vsro import import_vsro_alexandria as tables
from content import fortress_blessing_import as blessing
from test_hunting2_import import archive_bytes, skill_row, utf16

NATIVE_SKILL = "SKILL_CH_SWORD_BASE_01"
SHARED_TEXT = "SN_SKILL_FORT_BUFF"
FIRST_LATER_ID = 32088


# ================
# blessing_row
#
# One blessing's skilldata row: its own name symbol, the shared tooltip.
# ================
def blessing_row(at, code):
	row = skill_row(FIRST_LATER_ID + at, code)
	row += ["xxx"] * (118 - len(row))
	name, tooltip, study = blessing.SKILL_TEXT_COLUMNS
	row[name], row[tooltip], row[study] = "SN_" + code, SHARED_TEXT, blessing.NO_TEXT
	return row


# ================
# text_row
# ================
def text_row(symbol):
	return ["1", symbol, "k", "", "tw", "cn", "de", "ja", "English " + symbol, "vi"]


# ================
# FortressBlessingImportTest
# ================
class FortressBlessingImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake VSRO client carrying skills and symbols (all of them by
	# default) and a variant tree with one native skill.
	# ================
	def fixture(self, base, skills=blessing.SKILLS, symbols=None):
		vsro, native, output = base / "vsro", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		vsro.mkdir()
		native_char = ["0"] * 104
		native_char[1], native_char[2], native_char[5] = "100", "MOB_CH_MANGNYANG", "SN_MOB_CH_MANGNYANG"
		later_fixtures.write_sharded(text_root, "characterdata.txt", {"characterdata_5000.txt": [native_char]})
		later_fixtures.write_sharded(text_root, "skilldata.txt", {"skilldata_5000.txt": [skill_row(70, NATIVE_SKILL)]})
		(text_root / "textdataname.txt").write_bytes(utf16([["1", "SN_MOB_CH_MANGNYANG", "Mangyang"]]))
		(text_root / "skilleffect.txt").write_bytes(utf16([["#section", "characterinfo"], ["#section", "skillaniset"]]))
		symbols = [SHARED_TEXT] + ["SN_" + code for code in blessing.SKILLS] if symbols is None else symbols
		media = {
			**later_fixtures.sharded("characterdata.txt", {"characterdata_6000.txt": []}),
			**later_fixtures.sharded("skilldata.txt", {
				"skilldata_6000.txt": [blessing_row(at, code) for at, code in enumerate(skills)]}),
			"textdata_object.txt": utf16([]),
			blessing.LATER_NAME_TABLE: utf16([text_row(symbol) for symbol in symbols]),
			"skilleffect.txt": utf16([["#section", "characterinfo"], ["#section", "skillaniset"]]),
		}
		(vsro / "Media.pk2").write_bytes(archive_bytes(media))
		pk2_fixture.native_client(native, pk2_fixture.text_files({}))
		return vsro, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, vsro, native, output, flag="on"):
		self.pinned = []
		with mock.patch.object(tables, "require_vsro_pin", lambda root, names: self.pinned.append(tuple(names))):
			return blessing.add_fortress_blessing(vsro, native, output, {blessing.FLAG: flag})

	# ================
	# files
	# ================
	def files(self, output):
		return {str(path.relative_to(output)): path.read_bytes() for path in output.rglob("*") if path.is_file()}

	# ================
	# test_flag_defaults_off
	# ================
	def test_flag_defaults_off(self):
		self.assertFalse(blessing.flag_enabled({}))
		self.assertTrue(blessing.flag_enabled({blessing.FLAG: "on"}))
		with self.assertRaisesRegex(ValueError, blessing.FLAG):
			blessing.flag_enabled({blessing.FLAG: "yes"})

	# ================
	# test_on_stages_the_six_skills_with_their_texts
	# ================
	def test_on_stages_the_six_skills_with_their_texts(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(vsro, native, output)
			self.assertEqual(self.pinned, [("Media",)])
			rows = [row for row in tables.table_rows((text_root / blessing.SKILL_SHARD).read_bytes()) if len(row) > 3]
			self.assertEqual(sorted(row[3] for row in rows), sorted(blessing.SKILLS))
			self.assertTrue(all(int(row[1]) > 70 for row in rows))
			self.assertEqual(summary["characters"], {})
			names = {row[1] for row in tables.table_rows((text_root / "textdataname.txt").read_bytes()) if len(row) > 1}
			self.assertLessEqual({SHARED_TEXT} | {"SN_" + code for code in blessing.SKILLS}, names)
			self.assertNotIn(blessing.NO_TEXT, names)

	# ================
	# test_a_rebuild_changes_nothing_and_off_restores_the_tree
	# ================
	def test_a_rebuild_changes_nothing_and_off_restores_the_tree(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, _ = self.fixture(Path(root))
			before = self.files(output)
			first = self.run_import(vsro, native, output)
			staged = self.files(output)
			self.assertEqual(self.run_import(vsro, native, output), first)
			self.assertEqual(self.files(output), staged)
			self.assertEqual(self.run_import(None, native, output, "off"), {"enabled": False})
			self.assertEqual(self.files(output), before)

	# ================
	# test_the_absorption_text_says_what_the_skill_does
	#
	# The client's 17 becomes the data row's 11 on either side of the percent
	# sign, and no other row is touched.
	# ================
	def test_the_absorption_text_says_what_the_skill_does(self):
		other = ["1", "SN_SKILL_OTHER", "Damage Absorb 17%"]
		absorption = ["1", blessing.ABSORPTION_SYMBOL, "11% 데미지 흡수", "", "Schadensabsorbierung 17%",
			"Damage Absorb 17%", "17% de absorção de dano", "%17 Hasar Azalması"]
		self.assertEqual(blessing.corrected_text(absorption),
			["1", blessing.ABSORPTION_SYMBOL, "11% 데미지 흡수", "", "Schadensabsorbierung 11%",
				"Damage Absorb 11%", "11% de absorção de dano", "%11 Hasar Azalması"])
		self.assertEqual(blessing.corrected_text(other), other)

	# ================
	# test_a_missing_skill_or_text_refuses_by_name
	# ================
	def test_a_missing_skill_or_text_refuses_by_name(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, _ = self.fixture(Path(root), skills=blessing.SKILLS[:-1])
			with self.assertRaisesRegex(ValueError, blessing.SKILLS[-1]):
				self.run_import(vsro, native, output)
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, _ = self.fixture(Path(root), symbols=[SHARED_TEXT])
			with self.assertRaisesRegex(ValueError, "SN_" + blessing.SKILLS[0]):
				self.run_import(vsro, native, output)

	# ================
	# test_on_without_the_client_refuses
	# ================
	def test_on_without_the_client_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			_, native, output, _ = self.fixture(Path(root))
			with self.assertRaisesRegex(SystemExit, blessing.FLAG):
				self.run_import(None, native, output)


if __name__ == "__main__":
	unittest.main()
