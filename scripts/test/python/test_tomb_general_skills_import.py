"""
===========================================================================
test_tomb_general_skills_import.py - the tomb generals' fourth skill swing (#5009)

With the VSRO client the eight ATTACK07 animation sets stage into the
variant's skilleffect.txt once, a rebuild adds nothing, and a native set
is never replaced. A client that lacks one refuses by name. Without the
client a previous import is reaped and nothing is read.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from vsro import import_vsro_alexandria as tables
from content import tomb_general_skills_import as tomb
from test_hunting2_import import archive_bytes, utf16

NATIVE_SET = "MSKILL_TQ_TOMBGENERAL1_ATTACK03"
OTHER_LATER_SET = "MSKILL_TQ_UNRELATED_ATTACK01"


# ================
# animation_set
#
# One skillaniset2 row in the VSRO layout (Service, label, base, ...): a
# one-shot summon swing as the pinned client authors each ATTACK07.
# ================
def animation_set(base, service="1"):
	return [service, "summon", base, "0", "FALSE", "0", "DEFAULT", "none", "none", "ANI_ATTACK3"] + ["none"] * 6 + [
		"0", "0,0,0,0", "INVSRCALPHA"] + ["none"] * 8


# ================
# rows_of
#
# The skillaniset2 data rows of a skilleffect.txt, by base.
# ================
def rows_of(path):
	text = tables.decode_table(path.read_bytes())
	return [base for _section, base, _line in tomb.effects.animset_rows(text)] + [
		line.split("\t")[2] for section, line in tomb.effects.data_lines(text)
		if section == "skillaniset2" and line.split("\t")[0] == "0"]


class TombGeneralSkillsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake VSRO root whose skilleffect.txt carries sets (by default the
	# eight and one unrelated), a native root, and an output textdata whose
	# skilleffect.txt carries one retail tomb set at Service 0.
	# ================
	def fixture(self, base, sets=None):
		vsro, native, output = base / "vsro", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		vsro.mkdir()
		native_files = {}
		(text_root / "skilleffect.txt").write_bytes(utf16([
			["#section", "skillaniset2"], animation_set(NATIVE_SET, service="0"), ["#section", "skilleffectset"]]))
		later = [animation_set(base) for base in (tomb.SKILLS if sets is None else sets)]
		media = {"skilleffect.txt": utf16([["#section", "skillaniset2"]] + later + [animation_set(OTHER_LATER_SET)] +
			[["#section", "skilleffectset"]])}
		(vsro / "Media.pk2").write_bytes(archive_bytes(media))
		pk2_fixture.native_client(native, pk2_fixture.text_files(native_files))
		return vsro, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, vsro, native, output):
		self.pinned = []
		with mock.patch.object(tables, "require_vsro_pin", lambda root, names: self.pinned.append(tuple(names))):
			return tomb.add_tomb_general_skills(vsro, native, output)

	# ================
	# test_the_eight_sets
	# ================
	def test_the_eight_sets(self):
		self.assertEqual(len(tomb.SKILLS), 8)
		self.assertIn("MSKILL_TQ_TOMBGENERAL1_ATTACK07", tomb.SKILLS)
		self.assertIn("MSKILL_TQ_SNAKEGENERAL4_ATTACK07", tomb.SKILLS)

	# ================
	# test_stages_the_eight_once
	# ================
	def test_stages_the_eight_once(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(vsro, native, output)
			self.assertEqual(self.pinned, [("Media",)])
			self.assertEqual(summary["animationBases"], sorted(tomb.SKILLS))
			rows = rows_of(text_root / "skilleffect.txt")
			self.assertEqual(sorted(base for base in rows if base in tomb.SKILLS), sorted(tomb.SKILLS))
			self.assertNotIn(OTHER_LATER_SET, rows)
			# The retail tomb set stays, at its own Service 0.
			self.assertEqual(rows.count(NATIVE_SET), 1)
			self.run_import(vsro, native, output)
			rows = rows_of(text_root / "skilleffect.txt")
			self.assertEqual(sorted(base for base in rows if base in tomb.SKILLS), sorted(tomb.SKILLS))
			self.assertTrue((output / tomb.MARKER).exists())

	# ================
	# test_a_missing_set_refuses_by_name
	# ================
	def test_a_missing_set_refuses_by_name(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root), sets=tomb.SKILLS[:-1])
			with self.assertRaisesRegex(ValueError, tomb.SKILLS[-1]):
				self.run_import(vsro, native, output)

	# ================
	# test_without_the_client_the_import_is_reaped
	# ================
	def test_without_the_client_the_import_is_reaped(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			self.run_import(vsro, native, output)
			summary = tomb.add_tomb_general_skills(None, native, output)
			self.assertFalse(summary["enabled"])
			rows = rows_of(text_root / "skilleffect.txt")
			self.assertFalse(any(base in tomb.SKILLS for base in rows))
			self.assertEqual(rows.count(NATIVE_SET), 1)
			self.assertFalse((output / tomb.MARKER).exists())


if __name__ == "__main__":
	unittest.main()
