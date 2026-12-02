"""
===========================================================================

test_import_vsro_alexandria.py - the flagged Alexandria importer

Synthetic tables and terrain, no game data: the SRO_ALEXANDRIA gate, the
region and gate selection from the VSRO tables, the terrain tile scan and
the native-versus-VSRO catalog comparison.

	py -3 -B -m unittest discover -s scripts/test/python

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import hashlib
import os
import struct
import tempfile
import unittest
from unittest import mock
from pathlib import Path

import import_vsro_alexandria as alex  # noqa: E402
import pin_file  # noqa: E402
import prepare_client_resources  # noqa: E402


def utf16_table(rows):
	text = "\r\n".join("\t".join(row) for row in rows) + "\r\n"
	return b"\xff\xfe" + text.encode("utf-16-le")


def terrain(texture_ids):
	"""A JMXVMAPM1000 file whose vertices cycle through texture_ids."""
	data = bytearray(alex.MAPM_SIGNATURE)
	data += bytes(alex.MAP_BLOCKS * alex.MAPM_BLOCK_BYTES)
	count = 0
	for block in range(alex.MAP_BLOCKS):
		first = alex.MAPM_SIGNATURE_BYTES + block * alex.MAPM_BLOCK_BYTES + alex.MAPM_BLOCK_HEAD_BYTES
		for vertex in range(alex.MAPM_VERTICES):
			at = first + vertex * alex.MAPM_VERTEX_BYTES + alex.MAPM_VERTEX_TEXTURE_OFFSET
			# The high bits are the texture scale, not part of the id.
			struct.pack_into("<H", data, at, texture_ids[count % len(texture_ids)] | 0x8400)
			count += 1
	return bytes(data)


# ================
# RecordTests
#
# A textdata record ends at CRLF; a bare LF or a U+2028 inside it is cell
# text, as the clients ship it (#4608).
# ================
class RecordTests(unittest.TestCase):
	# ================
	# test_an_in_cell_break_stays_in_its_cell
	#
	# The v1.696 SN_PAYCON_QNO_AR_071 shape: the English cell breaks over
	# LFs, and the record ends at the CRLF after its last cell.
	# ================
	def test_an_in_cell_break_stays_in_its_cell(self):
		text = "1\t4617\tSN_A\tKor\tLong time no see\nadventurer.\tlast\r\n1\t4618\tSN_B\tKor\tx\ty\r\n"
		rows = alex.table_rows(b"\xff\xfe" + text.encode("utf-16-le"))
		self.assertEqual([row[2] for row in rows], ["SN_A", "SN_B"])
		self.assertEqual(rows[0][4], "Long time no see\nadventurer.")
		self.assertEqual(rows[0][5], "last")

	# ================
	# test_other_line_separators_are_cell_text
	#
	# str.splitlines() also splits at U+2028, \x85, \x0b, \x0c and
	# \x1c-\x1e; a record holds them.
	# ================
	def test_other_line_separators_are_cell_text(self):
		for separator in ("\u2028", "\u2029", "\x85", "\x0b", "\x0c", "\x1c", "\x1d", "\x1e"):
			text = f"1\tSN_A\tGerman{separator} Tausert\tEnglish\r\n"
			rows = alex.table_rows(b"\xff\xfe" + text.encode("utf-16-le"))
			self.assertEqual(rows, [["1", "SN_A", f"German{separator} Tausert", "English"]], ascii(separator))

	# ================
	# test_comments_blanks_and_a_lone_cr
	#
	# A lone CR ends a record as CRLF does (the asset build's /\r\n?/);
	# comment and blank records are dropped; a file with no CR at all
	# keeps LF as its record end.
	# ================
	def test_comments_blanks_and_a_lone_cr(self):
		text = "// head\r\n\r\n1\tSN_A\rx\tSN_B\r\n   \r\n"
		self.assertEqual(alex.table_rows(text.encode("cp949")), [["1", "SN_A"], ["x", "SN_B"]])
		self.assertEqual(alex.table_rows(b"1\tSN_A\n2\tSN_B\n"), [["1", "SN_A"], ["2", "SN_B"]])

	# ================
	# test_appended_rows_start_a_record_of_their_own
	#
	# end_last_record, the appenders' one rule: a CRLF table whose last
	# record ends in an in-cell LF gets its CRLF, so a row appended after
	# it is a record, not more of that cell.
	# ================
	def test_appended_rows_start_a_record_of_their_own(self):
		cases = {
			"": "",
			"1\tA\r\n": "1\tA\r\n",
			"1\tA\r": "1\tA\r",
			"1\tA": "1\tA\r\n",
			"1\tA\r\n1\tline\n": "1\tA\r\n1\tline\n\r\n",
			"1\tA\n": "1\tA\n",
		}
		for text, want in cases.items():
			self.assertEqual(alex.end_last_record(text), want, ascii(text))
		table = alex.end_last_record("1\tA\r\n1\tB\tline\n") + "1\tC\r\n"
		self.assertEqual([row[1] for row in alex.table_rows(table.encode("cp949"))], ["A", "B", "C"])

	# ================
	# test_records_keep_cell_breaks_and_rejoin_to_the_same_table
	#
	# records, the split every line-oriented reader shares: a cell's LF and
	# U+2028 stay in their record, the empty piece after the last CRLF is
	# dropped (as splitlines drops it), so a CRLF rejoin rewrites the table
	# byte for byte.
	# ================
	def test_records_keep_cell_breaks_and_rejoin_to_the_same_table(self):
		table = "1\tA\tone\ntwo\r\n1\tB\tsep x\r\n1\tC\r\n"
		self.assertEqual(alex.records(table), ["1\tA\tone\ntwo", "1\tB\tsep x", "1\tC"])
		self.assertEqual("\r\n".join(alex.records(table)) + "\r\n", table)
		self.assertEqual(alex.records(""), [])
		self.assertEqual(alex.records("1\tA\n2\tB"), ["1\tA", "2\tB"])


class OutputRootTests(unittest.TestCase):
	"""--output-root, the one output argument every VSRO importer shares (#5038)."""

	def parser(self):
		import argparse
		parser = argparse.ArgumentParser()
		alex.add_output_root_argument(parser, "Some_extracted")
		return parser

	def test_the_default_is_the_folder_beside_this_game_roots_extraction(self):
		self.assertEqual(self.parser().parse_args([]).output_root, alex.EXTRACTED_ROOT / "Some_extracted")

	def test_a_named_folder_wins_so_a_caller_isolates_an_import_without_a_game_root(self):
		named = Path(tempfile.gettempdir()) / "stage1-output"
		self.assertEqual(self.parser().parse_args(["--output-root", str(named)]).output_root, named)


class FlagTests(unittest.TestCase):
	def test_unset_and_off_values_are_native(self):
		for env in ({}, {alex.FLAG_ENV: ""}, {alex.FLAG_ENV: "0"}, {alex.FLAG_ENV: "off"}):
			self.assertFalse(alex.flag_enabled(env), env)
		with self.assertRaisesRegex(ValueError, alex.FLAG_ENV):
			alex.flag_enabled({alex.FLAG_ENV: "no"})

	def test_on_values_enable(self):
		for value in ("1", "on", "ON", "true", " True "):
			self.assertTrue(alex.flag_enabled({alex.FLAG_ENV: value}), value)


class RegionTests(unittest.TestCase):
	def test_city_regions_read_the_code_column_and_decode_the_id(self):
		raw = utf16_table([
			["//Service", "Region ID", "Code Name"],
			["1", str((95 << 8) | 48), "RN_SD_EGYPT01"],
			["1", str((89 << 8) | 46), "RN_SD_EGYPT01"],
			["1", str((95 << 8) | 48), "RN_SD_EGYPT01"],
			["1", str((90 << 8) | 48), "RN_SD_EGYPT02"],
			["0", str((90 << 8) | 49), "RN_SD_EGYPT01"]
		])
		# Duplicates fold, other codes stay out, order is row (Y) then column (X).
		self.assertEqual(alex.city_regions(raw), [(46, 89), (49, 90), (48, 95)])

	def test_a_cp949_table_reads_too(self):
		raw = "1\t24625\tRN_SD_EGYPT01\t알렉\n".encode("cp949")
		self.assertEqual(alex.city_regions(raw), [(49, 96)])

	def test_paths_follow_the_archive_layout(self):
		self.assertEqual(alex.region_files(48, 90), ["90/48.m", "90/48.o", "90/48.o2", "90/48.t"])
		self.assertEqual(alex.navmesh_path(0x2E, 0x59), "navmesh/nv_592e.nvm")


def availability(regions):
	"""A JMXVMFO availability file enabling the (sectorX, sectorY) regions."""
	data = bytearray(alex.MFO_SIGNATURE) + struct.pack("<HH", alex.MFO_WIDTH, alex.MFO_HEIGHT)
	data += bytes(alex.MFO_HEADER_BYTES - len(data)) + bytes(alex.MFO_WIDTH * alex.MFO_HEIGHT // 8)
	for x, y in regions:
		region_id = (y << 8) | x
		data[alex.MFO_HEADER_BYTES + (region_id >> 3)] |= 0x80 >> (region_id & 7)
	return bytes(data)


class AvailabilityTests(unittest.TestCase):
	def test_the_bitmap_round_trips(self):
		regions = {(0, 0), (48, 90), (255, 127), (7, 8)}
		self.assertEqual(alex.mfo_regions(availability(regions)), regions)

	def test_a_wrong_file_is_refused(self):
		with self.assertRaises(ValueError):
			alex.mfo_regions(b"nope" * 20)
		bad = bytearray(availability([]))
		bad[alex.MFO_SIGNATURE_BYTES] = 1
		with self.assertRaises(ValueError):
			alex.mfo_regions(bytes(bad))

	def test_connected_regions_follow_touching_candidates_only(self):
		seeds = [(10, 10)]
		candidates = {(11, 11), (12, 12), (10, 9), (30, 30), (12, 14)}
		# (12, 14) touches nothing the walk reaches; (30, 30) is far away.
		self.assertEqual(alex.connected_regions(seeds, candidates), [(10, 9), (10, 10), (11, 11), (12, 12)])

	# ================
	# test_field_seeds_include_empty_terrain_without_connecting_unrelated_areas
	# ================
	def test_field_seeds_include_empty_terrain_without_connecting_unrelated_areas(self):
		city, fields = {(50, 90)}, {(67, 73)}
		candidates = {(50, 90), (51, 90), (67, 73), (67, 74), (68, 75), (120, 80)}
		self.assertEqual(alex.connected_regions(city, candidates), [(50, 90), (51, 90)])
		self.assertEqual(alex.connected_regions(city, candidates, fields),
			[(67, 73), (67, 74), (68, 75), (50, 90), (51, 90)])

	def test_the_seeds_stay_even_with_no_candidates(self):
		self.assertEqual(alex.connected_regions([(5, 6), (4, 6)], set()), [(4, 6), (5, 6)])

	# ================
	# test_crossing_gates_seed_the_terrain_at_their_far_end
	#
	# Delta West's link lands in Kings Valley: that region and the terrain
	# touching it are imported, so the teleport has somewhere to land.
	# ================
	def test_crossing_gates_seed_the_terrain_at_their_far_end(self):
		def gate(code, region):
			return ["1", "181", code, "27758", "SN_ZONE", str(region), "910", "221", "1793", "50", "0", "0", "1"]
		raw = utf16_table([
			gate("GATE_KINGSVALLEY_GATE", (74 << 8) | 57),
			gate("GATE_STORMDESERT_GATE", (84 << 8) | 65),
			gate("GATE_TOMB_GATE_OUT_1", 0x8000 | 12),
			gate("GATE_SD1", (90 << 8) | 48)
		])
		crossings = alex.gate_seed_regions(raw)
		self.assertEqual(crossings, {(57, 74), (65, 84)})
		self.assertEqual(alex.gate_seed_regions(raw, ("GATE_TOMB_GATE_OUT_1",)), set())
		candidates = {(57, 74), (58, 74), (65, 84), (90, 90)}
		self.assertEqual(alex.connected_regions([(48, 90)], candidates, crossings),
			[(57, 74), (58, 74), (65, 84), (48, 90)])

	def test_a_missing_crossing_gate_stops_the_import(self):
		raw = utf16_table([["1", "180", "GATE_STORMDESERT_GATE", "0", "SN", str((84 << 8) | 65)]])
		with self.assertRaises(SystemExit):
			alex.gate_seed_regions(raw)

	# ================
	# test_a_gate_on_a_region_without_terrain_is_reported
	#
	# A gate whose outdoor region is outside the terrain (the variant's plus
	# the native, read from the native mapinfo.mfo) would end the session on
	# arrival; dungeon gates and gates outside codes are not this check's.
	# ================
	def test_a_gate_on_a_region_without_terrain_is_reported(self):
		def at(code, region):
			return ["1", "1", code, "0", "SN", str(region), "0", "0", "0", "50", "0", "0", "1"]
		raw = utf16_table([
			at("GATE_SD1", (90 << 8) | 48),
			at("GATE_NATIVE", (100 << 8) | 100),
			at("GATE_KINGSVALLEY_GATE", (74 << 8) | 57),
			at("GATE_TOMB_GATE_OUT_1", 0x8000 | 12),
			at("GATE_ELSEWHERE", (10 << 8) | 10)
		])
		codes = ("GATE_SD1", "GATE_NATIVE", "GATE_KINGSVALLEY_GATE", "GATE_TOMB_GATE_OUT_1")
		terrain = {(48, 90)} | alex.mfo_regions(availability({(100, 100)}))
		self.assertEqual(alex.gates_without_terrain(raw, codes, terrain), ["GATE_KINGSVALLEY_GATE"])
		self.assertEqual(alex.gates_without_terrain(raw, codes, terrain | {(57, 74)}), [])


class TerrainTests(unittest.TestCase):
	def test_tile_ids_drop_the_scale_bits(self):
		self.assertEqual(alex.terrain_tile_ids(terrain([5, 262, 487])), {5, 262, 487})

	def test_a_wrong_file_is_refused(self):
		with self.assertRaises(ValueError):
			alex.terrain_tile_ids(b"JMXVMAPM1000")
		with self.assertRaises(ValueError):
			alex.terrain_tile_ids(b"X" * (alex.MAPM_SIGNATURE_BYTES + alex.MAP_BLOCKS * alex.MAPM_BLOCK_BYTES))


class CatalogTests(unittest.TestCase):
	def test_tile_catalog_compares_placeholders_additions_and_conflicts(self):
		native = alex.tile_catalog(
			b'JMXV2DTI1001\r\n3\r\n'
			b'00000 0x00000000 "A" "a.ddj"\r\n'
			b'00001 0x00000000 "X" "xxx.ddj"\r\n'
			b'00002 0x00000000 "B" "b.ddj"\r\n'
		)
		vsro = alex.tile_catalog(
			b'JMXV2DTI1001\r\n4\r\n'
			b'00000 0x00000000 "A" "a.ddj"\r\n'
			b'00001 0x00000000 "Pharaoh" "pha_grass_01.ddj"\r\n'
			b'00002 0x00000000 "B" "other.ddj"\r\n'
			b'00003 0x00000000 "C" "c.ddj"\r\n'
		)
		report = alex.compare_catalogs(native, vsro, alex.tile_placeholder)
		self.assertEqual(report, {"added": [1, 3], "conflicts": [2], "native_only": []})

	def test_object_catalog_flags_difference_is_a_conflict(self):
		native = alex.object_catalog(b'JMXVOBJI1000\r\n1\r\n01548 0x00000001 "res\\bldg\\castle.bsr"\r\n')
		vsro = alex.object_catalog(b'JMXVOBJI1000\r\n1\r\n01548 0x00000000 "res\\bldg\\castle.bsr"\r\n')
		report = alex.compare_catalogs(native, vsro, alex.object_placeholder)
		self.assertEqual(report["conflicts"], [1548])


class PinTests(unittest.TestCase):
	def setUp(self):
		pin_file.forget_verified_archives()
		self.root = tempfile.TemporaryDirectory()
		self.addCleanup(self.root.cleanup)
		self.vsro = Path(self.root.name)

	def pin(self, name, payload):
		(self.vsro / f"{name}.pk2").write_bytes(payload)
		return {name: hashlib.sha256(payload).hexdigest()}

	def test_a_matching_archive_verifies(self):
		pins = self.pin("Media", b"the pinned client")
		alex.verify_vsro_archive(self.vsro, "Media", pins)

	def test_a_changed_archive_is_refused(self):
		pins = self.pin("Media", b"the pinned client")
		(self.vsro / "Media.pk2").write_bytes(b"the pinned client, patched")
		with self.assertRaises(SystemExit):
			alex.verify_vsro_archive(self.vsro, "Media", pins)

	def test_a_missing_archive_is_refused(self):
		with self.assertRaises(SystemExit):
			alex.verify_vsro_archive(self.vsro, "Media", {"Media": "0" * 64})

	def test_an_unpinned_archive_is_refused(self):
		self.pin("Music", b"unpinned")
		with self.assertRaises(SystemExit):
			alex.verify_vsro_archive(self.vsro, "Music", {})

	def test_require_checks_every_named_archive(self):
		pins = self.pin("Map", b"map") | self.pin("Media", b"media")
		alex.require_vsro_pin(self.vsro, ("Map", "Media"), pins)
		(self.vsro / "Media.pk2").write_bytes(b"other media")
		pin_file.forget_verified_archives()
		with self.assertRaises(SystemExit):
			alex.require_vsro_pin(self.vsro, ("Map", "Media"), pins)

	# ================
	# test_a_later_step_admits_an_unchanged_verified_archive
	#
	# #3590: the variant step trusts stage 1's hash only while the file keeps
	# the size and mtime it was hashed at and the digest is today's pin. The
	# swapped bytes below keep both, so admission (not a second hash) is what
	# lets them through; a moved mtime or a stale pin hashes again and fails.
	# ================
	def test_a_later_step_admits_an_unchanged_verified_archive(self):
		pins = self.pin("Media", b"the pinned client")
		pin_file.forget_verified_archives()
		alex.verify_vsro_archive(self.vsro, "Media", pins)
		alex.write_verified_archives(self.vsro)
		archive = self.vsro / "Media.pk2"
		stat = archive.stat()
		archive.write_bytes(b"the pinned cliEnt")
		os.utime(archive, ns=(stat.st_atime_ns, stat.st_mtime_ns))
		pin_file.forget_verified_archives()
		self.assertEqual(alex.admit_verified_archives(self.vsro, pins), 1)
		alex.verify_vsro_archive(self.vsro, "Media", pins)
		pin_file.forget_verified_archives()
		os.utime(archive, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
		self.assertEqual(alex.admit_verified_archives(self.vsro, pins), 0)
		with self.assertRaises(SystemExit):
			alex.verify_vsro_archive(self.vsro, "Media", pins)

	def test_a_record_of_another_pin_is_not_admitted(self):
		pins = self.pin("Media", b"the pinned client")
		pin_file.forget_verified_archives()
		alex.verify_vsro_archive(self.vsro, "Media", pins)
		alex.write_verified_archives(self.vsro)
		pin_file.forget_verified_archives()
		self.assertEqual(alex.admit_verified_archives(self.vsro, {"Media": "0" * 64}), 0)
		self.assertEqual(alex.admit_verified_archives(self.vsro / "absent", pins), 0)

	def test_the_checked_in_pin_names_every_archive_the_chain_reads(self):
		pins = alex.archive_pins()
		self.assertEqual(set(pins), set(alex.ARCHIVE_NAMES))
		for digest in pins.values():
			self.assertEqual(len(digest), 64)
			self.assertTrue(all(c in "0123456789abcdef" for c in digest), digest)


class ArchiveIndexTests(unittest.TestCase):
	"""#3590: a directory is walked once per process for the same archive bytes."""

	def setUp(self):
		alex._archive_indexes.clear()
		self.addCleanup(alex._archive_indexes.clear)
		self.walks = 0
		original = alex.sro_pk2.read_directory

		def counting(data, blocks=None):
			self.walks += 1
			return [alex.sro_pk2.Entry(r"Server_Dep\A.txt", len(data), 1)]

		alex.sro_pk2.read_directory = counting
		self.addCleanup(setattr, alex.sro_pk2, "read_directory", original)

	def test_the_same_bytes_are_walked_once(self):
		first = alex.archive_index(b"archive one")
		second = alex.archive_index(bytes(b"archive one"))
		self.assertEqual(self.walks, 1)
		self.assertEqual(list(first), ["server_dep/a.txt"])
		first.clear()
		self.assertEqual(list(second), ["server_dep/a.txt"], "a caller's edit stays in its own copy")
		self.assertEqual(list(alex.archive_index(b"archive one")), ["server_dep/a.txt"])

	def test_other_bytes_are_walked_again(self):
		alex.archive_index(b"archive one")
		index = alex.archive_index(b"archive two!")
		self.assertEqual(self.walks, 2)
		self.assertEqual(index["server_dep/a.txt"].offset, len(b"archive two!"))


class PinnedIndexTests(unittest.TestCase):
	"""A pinned archive's directory is walked once per cache, not once per release."""

	SHA = "a" * 64

	def setUp(self):
		alex._archive_indexes.clear()
		self.addCleanup(alex._archive_indexes.clear)
		self.cache = Path(self.enterContext(tempfile.TemporaryDirectory()))
		self.walks = 0
		original = alex.sro_pk2.read_directory

		def counting(data, blocks=None):
			self.walks += 1
			return [alex.sro_pk2.Entry(r"Server_Dep\A.txt", 2, 3)]

		alex.sro_pk2.read_directory = counting
		self.addCleanup(setattr, alex.sro_pk2, "read_directory", original)

	def index(self, data=b"archive one"):
		# A new process: nothing in memory, only what the cache holds.
		alex._archive_indexes.clear()
		return alex.pinned_index(data, self.SHA, self.cache)

	def test_a_second_release_reads_the_walk_back(self):
		first = self.index()
		second = self.index()
		self.assertEqual(self.walks, 1)
		self.assertEqual({k: (e.path, e.offset, e.size) for k, e in second.items()},
			{k: (e.path, e.offset, e.size) for k, e in first.items()})
		self.assertEqual(second["server_dep/a.txt"].path, r"Server_Dep\A.txt", "the original-case path survives")

	def test_a_cache_file_that_cannot_be_trusted_is_walked_again(self):
		self.index()
		path = self.cache / f"index-{self.SHA}.json"
		for bad in (b"not json", b'{"format": "other"}', path.read_bytes().replace(self.SHA.encode(), b"b" * 64)):
			path.write_bytes(bad)
			self.index()
		self.assertEqual(self.walks, 4)
		# An entry past the end of these bytes is not this archive's.
		self.index(b"abc")
		self.assertEqual(self.walks, 5)


class CachedPinTests(unittest.TestCase):
	"""require_pins_with_cache hashes an unchanged pinned archive once across runs."""

	def setUp(self):
		pin_file.forget_verified_archives()
		self.addCleanup(pin_file.forget_verified_archives)
		self.vsro = Path(self.enterContext(tempfile.TemporaryDirectory()))
		self.cache = self.vsro / "cache"
		payload = b"the pinned client"
		(self.vsro / "Media.pk2").write_bytes(payload)
		self.pins = {"Media": hashlib.sha256(payload).hexdigest()}
		self.hashes = 0
		original = prepare_client_resources.file_digest

		def counting(path):
			self.hashes += 1
			return original(path)

		self.enterContext(mock.patch.object(prepare_client_resources, "file_digest", counting))

	def run_once(self):
		# A new process: only the cache's record carries over.
		pin_file.forget_verified_archives()
		alex.require_pins_with_cache(self.vsro, ("Media",), self.cache, self.pins)

	def test_an_unchanged_archive_is_hashed_once(self):
		self.run_once()
		self.run_once()
		self.assertEqual(self.hashes, 1)

	def test_a_changed_archive_is_hashed_again_and_refused(self):
		self.run_once()
		archive = self.vsro / "Media.pk2"
		archive.write_bytes(b"the pinned client, patched")
		with self.assertRaises(SystemExit):
			self.run_once()
		self.assertEqual(self.hashes, 2)


class OutputPoolTests(unittest.TestCase):
	def setUp(self):
		self.root = Path(self.enterContext(tempfile.TemporaryDirectory())) / "out"

	def test_every_entry_lands_under_its_folder(self):
		pool = alex.OutputPool()
		names = [f"{x}/{y}.m" for x in range(40) for y in range(5)] + ["tile2d.ifo"]
		for name in names:
			pool.put(self.root, name, name.encode())
		pool.close()
		for name in names:
			self.assertEqual((self.root / name).read_bytes(), name.encode())

	def test_a_path_that_leaves_the_folder_is_refused(self):
		pool = alex.OutputPool()
		with self.assertRaises(ValueError):
			pool.put(self.root, "../outside.m", b"x")
		pool.close()
		self.assertFalse((self.root.parent / "outside.m").exists())

	def test_a_failed_write_fails_close(self):
		pool = alex.OutputPool()
		pool.put(self.root, "72/bad:name.m", b"x")
		with self.assertRaises(ValueError):
			pool.close()


if __name__ == "__main__":
	unittest.main()
