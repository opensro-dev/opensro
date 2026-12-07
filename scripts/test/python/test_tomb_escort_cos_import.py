"""
===========================================================================
test_tomb_escort_cos_import.py - the tomb escort COS import's contract (#5998).

On, the three admitted kinds stage in the import's own shard with their
skills, names and characterinfo; a kind the pinned client authors
differently, lacks, or the native tree already carries, refuses by
name. Off, exactly what the marker enrolled is reaped - and the native
name stays. On without the VSRO client refuses before any read.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import later_fixtures
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from vsro import import_vsro_alexandria as tables
from content import tomb_escort_cos_import as escort
from test_hunting2_import import archive_bytes, later_row, skill_row, utf16
from core import build_env

NATIVE_CODE = "MOB_TQ_TOMBARCHER"
NATIVE_SYMBOL = "SN_" + NATIVE_CODE
SNAKE_SKILL = 7201
SNAKE_SKILL_CODE = "MSKILL_TQ_SNAKEMAN_TEST"


# ================
# symbol_of
#
# The name symbol each fixture kind carries (SN_ + codename, as the
# pinned client authors all three).
# ================
def symbol_of(code):
	return "SN_" + code


# ================
# TombEscortCosImportTest
# ================
class TombEscortCosImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A scratch world: a fake VSRO root (one Media.pk2) carrying the
	# three kinds (the snake with one skill), a native root, and an
	# output textdata with one native kind. overrides replaces kind
	# rows by codename; kinds narrows the client's kinds.
	# ================
	def fixture(self, base, overrides=None, kinds=None):
		vsro, native, output = base / "vsro", base / "native", base / "output"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		vsro.mkdir()
		native_files = {}
		native_char = ["0"] * 104
		native_char[1], native_char[2], native_char[5] = "100", NATIVE_CODE, NATIVE_SYMBOL
		later_fixtures.write_sharded(text_root, "characterdata.txt", {"characterdata_5000.txt": [native_char]})
		later_fixtures.write_sharded(text_root, "skilldata.txt", {"skilldata_5000.txt": []})
		(text_root / "textdataname.txt").write_bytes(utf16([["1", NATIVE_SYMBOL, "Tomb Archer"]]))
		(text_root / "skilleffect.txt").write_bytes(utf16([
			["#section", "characterinfo"], [NATIVE_CODE] + ["0"] * 12, ["#section", "skillaniset"]]))
		rows = []
		for at, (code, (band, level)) in enumerate((kinds or escort.KINDS).items()):
			row = later_row(code, symbol_of(code), level, identity=9000 + at)
			row[escort.TID4_COLUMN] = str(band)
			rows.append(row)
		for row in rows:
			if row[2] == "MOB_QT_TQ_SNAKEMAN_CLON_COS":
				row[89] = str(SNAKE_SKILL)
		for code, row in (overrides or {}).items():
			rows = [row if old[2] == code else old for old in rows]
		media = {
			**later_fixtures.sharded("characterdata.txt", {"characterdata_6000.txt": rows}),
			"skilldata.txt": later_fixtures.index("skilldata_6000.txt"),
			"skilldata_6000.txt": utf16([skill_row(SNAKE_SKILL, SNAKE_SKILL_CODE)]),
			"textdata_object.txt": utf16([[str(at), symbol_of(code), "x", "x", code, "f", "x", "a", "Escort", "c"]
				for at, code in enumerate(escort.KINDS)]),
			"skilleffect.txt": utf16([["#section", "characterinfo"]]
				+ [[code] + ["0"] * 12 for code in escort.KINDS] + [["#section", "skillaniset"]]),
		}
		(vsro / "Media.pk2").write_bytes(archive_bytes(media))
		pk2_fixture.native_client(native, pk2_fixture.text_files(native_files))
		return vsro, native, output, text_root

	# ================
	# run_import
	#
	# One add_tomb_escort_cos call with the pin check recorded, never run.
	# ================
	def run_import(self, vsro, native, output, flag="on"):
		self.pinned = []
		env = {escort.FLAG: flag}
		with mock.patch.object(tables, "require_vsro_pin", lambda root, names: self.pinned.append(tuple(names))):
			return escort.add_tomb_escort_cos(vsro, native, output, env)

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root):
		return [row for row in tables.table_rows((text_root / escort.CHARACTER_SHARD).read_bytes()) if len(row) > 2]

	# ================
	# test_flag_values
	# ================
	def test_flag_values(self):
		for value in ("1", "on", "true", " ON "):
			self.assertTrue(escort.flag_enabled({escort.FLAG: value}), value)
		for value in ("0", "off"):
			self.assertFalse(escort.flag_enabled({escort.FLAG: value}), value)
		# The tomb switch is default on in the registry: unset is on.
		self.assertTrue(escort.flag_enabled({}))
		with self.assertRaisesRegex(ValueError, escort.FLAG):
			escort.flag_enabled({escort.FLAG: "yes"})

	# ================
	# test_on_stages_the_three_kinds
	# ================
	def test_on_stages_the_three_kinds(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(vsro, native, output)
			self.assertEqual(self.pinned, [("Media",)])
			self.assertEqual(sorted(summary["characters"]), sorted(escort.KINDS))
			self.assertTrue(all(identity > 100 for identity in summary["characters"].values()))
			self.assertEqual(sorted(summary["skills"]), [SNAKE_SKILL_CODE])
			rows = {row[2]: row for row in self.shard_rows(text_root)}
			self.assertEqual(sorted(rows), sorted(escort.KINDS))
			self.assertTrue(all(len(row) == 120 for row in rows.values()))
			# The fourth type cell stages re-banded to the one wire
			# band, whatever band the source kind authors.
			for code in escort.KINDS:
				self.assertEqual(rows[code][escort.TID4_COLUMN], str(escort.WIRE_TID4), code)
			# The skill slot (89-98 of the converted row) names the merged identity.
			self.assertIn(str(summary["skills"][SNAKE_SKILL_CODE]), rows["MOB_QT_TQ_SNAKEMAN_CLON_COS"][89:99])
			self.assertNotIn(str(SNAKE_SKILL), rows["MOB_QT_TQ_SNAKEMAN_CLON_COS"][89:99])
			names = (text_root / "textdataname.txt").read_bytes().decode("utf-16")
			for code in escort.KINDS:
				self.assertIn(symbol_of(code), names)
				self.assertIn(symbol_of(code), summary["nameSymbols"])
			self.assertIn(NATIVE_SYMBOL, names)
			self.assertNotIn(NATIVE_SYMBOL, summary["nameSymbols"])
			effects = (text_root / "skilleffect.txt").read_bytes().decode("utf-16")
			for code in escort.KINDS:
				self.assertIn(code, effects)
			manifest = [row[0] for row in tables.table_rows((text_root / "skilldata.txt").read_bytes()) if row]
			self.assertIn(escort.SKILL_SHARD, manifest)
			marker = json.loads((output / escort.MARKER).read_text(encoding="utf-8"))
			self.assertEqual(marker["characters"], summary["characters"])

	# ================
	# test_rebuild_keeps_identities
	# ================
	def test_rebuild_keeps_identities(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			first = self.run_import(vsro, native, output)
			second = self.run_import(vsro, native, output)
			self.assertEqual(first["characters"], second["characters"])
			self.assertEqual(first["nameSymbols"], second["nameSymbols"])
			self.assertEqual(len(self.shard_rows(text_root)), 3)
			names = [row for row in tables.table_rows((text_root / "textdataname.txt").read_bytes()) if len(row) > 1]
			self.assertEqual([row[1] for row in names].count(symbol_of("MOB_QT_TQ_SNAKEMAN_CLON_COS")), 1)

	# ================
	# test_moved_band_refuses
	# ================
	def test_moved_band_refuses(self):
		moved = later_row("NPC_CH_QT_MOONSHADOW_COS", symbol_of("NPC_CH_QT_MOONSHADOW_COS"), 100, identity=9002)
		moved[escort.TID4_COLUMN] = "6"
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root), {"NPC_CH_QT_MOONSHADOW_COS": moved})
			with self.assertRaisesRegex(ValueError, "NPC_CH_QT_MOONSHADOW_COS"):
				self.run_import(vsro, native, output)

	# ================
	# test_moved_level_refuses
	# ================
	def test_moved_level_refuses(self):
		moved = later_row("MOB_QT_TQ_SNAKEMAN_CLON_COS", symbol_of("MOB_QT_TQ_SNAKEMAN_CLON_COS"), 99, identity=9000)
		moved[escort.TID4_COLUMN] = "6"
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root), {"MOB_QT_TQ_SNAKEMAN_CLON_COS": moved})
			with self.assertRaisesRegex(ValueError, "MOB_QT_TQ_SNAKEMAN_CLON_COS"):
				self.run_import(vsro, native, output)

	# ================
	# test_absent_kind_refuses
	# ================
	def test_absent_kind_refuses(self):
		without_flame = {code: pin for code, pin in escort.KINDS.items() if code != "NPC_CH_QT_FLAMEMASTER_COS"}
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root), kinds=without_flame)
			with self.assertRaisesRegex(ValueError, "NPC_CH_QT_FLAMEMASTER_COS"):
				self.run_import(vsro, native, output)

	# ================
	# test_native_kind_refuses
	# ================
	def test_native_kind_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			row = ["0"] * 120
			row[1], row[2] = "200", "MOB_QT_TQ_SNAKEMAN_CLON_COS"
			(text_root / "characterdata.txt").write_bytes(
				later_fixtures.index("characterdata_5000.txt", "characterdata_7000.txt"))
			(text_root / "characterdata_7000.txt").write_bytes(utf16([row]))
			with self.assertRaisesRegex(ValueError, "already stands"):
				self.run_import(vsro, native, output)

	# ================
	# test_off_reaps_exactly_the_marker
	# ================
	def test_off_reaps_exactly_the_marker(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			self.run_import(vsro, native, output)
			self.assertEqual(self.run_import(vsro, native, output, "off"), {"enabled": False})
			for name in (escort.CHARACTER_SHARD, escort.SKILL_SHARD):
				self.assertFalse((text_root / name).exists())
			self.assertFalse((output / escort.MARKER).exists())
			names = (text_root / "textdataname.txt").read_bytes().decode("utf-16")
			self.assertIn(NATIVE_SYMBOL, names)
			for code in escort.KINDS:
				self.assertNotIn(symbol_of(code), names)
			effects = (text_root / "skilleffect.txt").read_bytes().decode("utf-16")
			self.assertIn(NATIVE_CODE, effects)
			for code in escort.KINDS:
				self.assertNotIn(code, effects)
			manifest = [row[0] for row in tables.table_rows((text_root / "skilldata.txt").read_bytes()) if row]
			self.assertNotIn(escort.SKILL_SHARD, manifest)

	# ================
	# test_off_reads_no_archive
	# ================
	def test_off_reads_no_archive(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			(vsro / "Media.pk2").unlink()
			self.assertEqual(self.run_import(vsro, native, output, "off"), {"enabled": False})
			self.assertEqual(self.pinned, [])

	# ================
	# test_on_without_the_client_root_refuses
	# ================
	def test_on_without_the_client_root_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			vsro, native, output, text_root = self.fixture(Path(root))
			with self.assertRaisesRegex(SystemExit, build_env.VSRO_ROOT_ENV):
				escort.add_tomb_escort_cos(None, native, output, {escort.FLAG: "on", build_env.VSRO_ROOT_ENV: str(vsro)})


if __name__ == "__main__":
	unittest.main()
