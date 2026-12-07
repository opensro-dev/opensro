"""
===========================================================================
test_later_world_import.py - the shared later-world engine's reap.

One engine serves the later-world imports: jupiter_import and
god_import whole, muhan_import and hunting2_import for the region
merge under their own monster passes; their own suites pin those
passes. What is new with the engine is the region enrolment: a
switch off must undo the region merge a previous build enrolled in
the marker - the files it wrote, the availability bits it set, and
the region rows it merged - beside the monster outputs the imports
always reaped. The self-driven worlds enter that reap through
their public add functions, pinned below.

Every tree here is a native client of archives (pk2_fixture) and a
variant over it; a marker enrols folded game paths.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import later_fixtures
import contextlib
import dataclasses
import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from content import later_sectors
from content import hunting2_import as hunting2
from content import jupiter_import as jupiter
from content import later_world_import as later
from content import later_world_population as population
from content import muhan_import as muhan
from content import alexandria_npcs as characters
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import later_tables
from core import game_tree
from core import shard_switch

# A real later-world switch row the map-world fixture flips: a name with
# no row is refused where it is read.
MAP_WORLD_SWITCH = "SRO_SOOK_SURVIVAL_ARENA"
# The availability file, its header and one sector's bit (JMXVMFO).
MAPINFO = later_sectors.MAPINFO
MAPINFO_HEADER = b"JMXVMFO 1000" + bytes(12)
MAPINFO_BITS = 8192
MAPINFO_OFFSET = 24
SECTOR_BITS = 8
# The Jupiter region the reap fixture enrols, and the sector it lays.
JUPITER_REGION = "21707"
JUPITER_SECTOR = (129, 85)
NATIVE_SECTOR = (1, 1)
JUPITER_FILES = ("Map/85/129.m", "Data/navmesh/nv_55f1.nvm", "Media/minimap/129x85.ddj")
KEPT_FILE = "Map/keep.txt"


# ================
# utf16
# ================
def utf16(rows):
	return b"\xff\xfe" + ("\r\n".join("\t".join(row) for row in rows) + "\r\n").encode("utf-16-le")


# ================
# text
#
# The game path of one textdata table.
# ================
def text(name):
	return pk2_fixture.text_path(name)


# ================
# mapinfo
#
# An availability file with the bits of sectors set.
# ================
def mapinfo(*sectors):
	data = bytearray(MAPINFO_HEADER + bytes(MAPINFO_BITS))
	for sector_x, sector_y in sectors:
		region_id = (sector_y << SECTOR_BITS) | sector_x
		data[MAPINFO_OFFSET + (region_id >> 3)] |= 0x80 >> (region_id & 7)
	return bytes(data)


# ================
# available
# ================
def available(data, sector):
	region_id = (sector[1] << SECTOR_BITS) | sector[0]
	return bool(data[MAPINFO_OFFSET + (region_id >> 3)] & (0x80 >> (region_id & 7)))


# ================
# lay_world
#
# A native client with the two region tables (a placeholder row for
# region_id, one native region, one native zone) and native_files, and a
# variant the world's merge has been into: the placeholder replaced by
# code, the region's zone rows joined, files written, the sectors'
# availability bits set, and the world's record in its marker.
# ================
def lay_world(base, module, region_id, code, zone, files, sectors, native_files=None):
	native, out = base / "native", base / "out"
	pk2_fixture.native_client(native, {
		text("regioncode.txt"): utf16([["0", region_id, "xxx", "0"], ["0", "12345", "NATIVE_CODE", "0"]]),
		text("textzonename.txt"): utf16([["0", "NATIVE_ZONE"] + ["x"] * 8]),
		**(native_files or {}),
	})
	with game_tree.variant_tree(native, out) as variant:
		variant.write(text("regioncode.txt"), utf16([["0", "12345", "NATIVE_CODE", "0"], ["0", region_id, code, "0"]]))
		variant.write(text("textzonename.txt"), utf16([
			["0", "NATIVE_ZONE"] + ["x"] * 8, ["0", region_id] + ["x"] * 8, ["0", zone] + ["x"] * 8]))
		variant.write(text("skilleffect.txt"), utf16([
			["#section", "characterinfo"], ["MOB_NATIVE"] + ["0"] * 12, ["#section", "skillaniset"]]))
		variant.write(text("textdataname.txt"), utf16([["1", "UIO_OBJ_MOB_NATIVE", "Native"]]))
		variant.write(text("skilldata.txt"), later_fixtures.index("skilldata_5000.txt"))
		variant.write(text(module.CHARACTER_SHARD), utf16([]))
		for game_path in (*files, KEPT_FILE):
			variant.write(game_path, b"x")
		variant.write(MAPINFO, mapinfo(*sectors))
	(out / module.MARKER).write_text(json.dumps({
		"characters": {},
		"regionMerge": {
			"files": [game_tree.sro_pk2.fold_ascii(game_path) for game_path in files],
			"sectors": [list(sectors[0])],
			"regions": [int(region_id)],
			"prefixes": [code + "_"],
		},
	}), encoding="utf-8")
	return native, out


# ================
# LaterWorldReapTest
# ================
class LaterWorldReapTest(unittest.TestCase):
	# ================
	# fixture
	#
	# The Jupiter merge's tree: its three files enrolled, its sector's
	# bit set - and one bit of the tree's own that must survive.
	# ================
	def fixture(self, base, native_files=None):
		return lay_world(base, jupiter, JUPITER_REGION, "JUPITER_FIELD", "JUPITER_FIELD_EAST", JUPITER_FILES,
			(JUPITER_SECTOR, NATIVE_SECTOR), native_files)

	# ================
	# reap
	# ================
	def reap(self, native, out):
		with game_tree.variant_tree(native, out) as variant:
			later.reap_world(jupiter.SPEC, variant)

	# ================
	# test_off_reaps_the_enrolled_region_merge
	# ================
	def test_off_reaps_the_enrolled_region_merge(self):
		with tempfile.TemporaryDirectory() as root:
			native, out = self.fixture(Path(root))
			self.reap(native, out)
			with game_tree.variant_tree(native, out) as variant:
				for game_path in (*JUPITER_FILES, text(jupiter.CHARACTER_SHARD)):
					self.assertFalse(variant.exists(game_path), game_path)
				self.assertTrue(variant.exists(KEPT_FILE))
				self.assertFalse(available(variant.read(MAPINFO), JUPITER_SECTOR))
				self.assertTrue(available(variant.read(MAPINFO), NATIVE_SECTOR))
				regioncode = variant.read(text("regioncode.txt")).decode("utf-16")
				zonename = variant.read(text("textzonename.txt")).decode("utf-16")
			self.assertFalse((out / jupiter.MARKER).exists())
			self.assertIn("xxx", regioncode)
			self.assertIn("NATIVE_CODE", regioncode)
			self.assertNotIn("JUPITER_FIELD", regioncode)
			self.assertIn("NATIVE_ZONE", zonename)
			self.assertNotIn(JUPITER_REGION, zonename)
			self.assertNotIn("JUPITER_FIELD_EAST", zonename)
			# A second off build has nothing enrolled and stays quiet.
			self.reap(native, out)

	# ================
	# test_off_keeps_a_sector_native_already_enables
	#
	# An export region that is also a native sector: the merge set its
	# availability bit again, so the reap must not clear it.
	# ================
	def test_off_keeps_a_sector_native_already_enables(self):
		with tempfile.TemporaryDirectory() as root:
			native, out = self.fixture(Path(root), {MAPINFO: mapinfo(JUPITER_SECTOR)})
			self.reap(native, out)
			self.assertTrue(available(pk2_fixture.read_variant(native, out, MAPINFO), JUPITER_SECTOR))

	# ================
	# test_off_refuses_an_enrolled_path_outside_the_overlay
	# ================
	def test_off_refuses_an_enrolled_path_outside_the_overlay(self):
		with tempfile.TemporaryDirectory() as root:
			native, out = self.fixture(Path(root))
			keep = Path(root) / "keep.txt"
			keep.write_bytes(b"x")
			for outside in ("../keep.txt", "map/../../../keep.txt"):
				marker = json.loads((out / jupiter.MARKER).read_text(encoding="utf-8"))
				marker["regionMerge"]["files"] = [outside]
				(out / jupiter.MARKER).write_text(json.dumps(marker), encoding="utf-8")
				with self.assertRaises(ValueError):
					self.reap(native, out)
				self.assertTrue(keep.exists())

	# ================
	# test_off_without_a_prior_build_is_quiet
	# ================
	def test_off_without_a_prior_build_is_quiet(self):
		with tempfile.TemporaryDirectory() as root:
			native = pk2_fixture.native_client(Path(root) / "native", {})
			self.reap(native, Path(root) / "out")
			self.assertFalse((Path(root) / "out" / jupiter.MARKER).exists())

	# ================
	# check_off_reaps_the_region_merge
	#
	# The #3326 promise at a self-driven world's own door: a switch
	# off through its public add function undoes the enrolled region
	# merge, not only the monster outputs, and a second off build
	# stays quiet. Before the move onto the engine the off path ran
	# the monster reap alone and every assertion on the region state
	# below failed.
	# ================
	def check_off_reaps_the_region_merge(self, module, flag, entry, region_id, sector, code, zone):
		sector_path = f"Map/{sector[1]}/{sector[0]}.m"
		with tempfile.TemporaryDirectory() as root:
			native, out = lay_world(Path(root), module, str(region_id), code, zone, (sector_path,), (sector,))
			with mock.patch.dict(os.environ, {flag: ""}):
				self.assertEqual(entry(native, out), {"enabled": False})
			with game_tree.variant_tree(native, out) as variant:
				self.assertFalse(variant.exists(sector_path))
				self.assertTrue(variant.exists(KEPT_FILE))
				self.assertFalse(variant.exists(text(module.CHARACTER_SHARD)))
				self.assertFalse(available(variant.read(MAPINFO), sector))
				regioncode = variant.read(text("regioncode.txt")).decode("utf-16")
				zonename = variant.read(text("textzonename.txt")).decode("utf-16")
			self.assertFalse((out / module.MARKER).exists())
			self.assertIn("xxx", regioncode)
			self.assertIn("NATIVE_CODE", regioncode)
			self.assertNotIn(code, regioncode)
			self.assertIn("NATIVE_ZONE", zonename)
			self.assertNotIn(str(region_id), zonename)
			with mock.patch.dict(os.environ, {flag: ""}):
				self.assertEqual(entry(native, out), {"enabled": False})

	# ================
	# test_muhan_off_reaps_the_region_merge
	# ================
	def test_muhan_off_reaps_the_region_merge(self):
		self.check_off_reaps_the_region_merge(
			muhan, "SRO_MUHAN", muhan.add_muhan, 25001, (129, 85), "MUHAN_FIELD", "MUHAN_FIELD_EAST")

	# ================
	# test_hunting2_off_reaps_the_region_merge
	# ================
	def test_hunting2_off_reaps_the_region_merge(self):
		self.check_off_reaps_the_region_merge(
			hunting2, "SRO_HUNTING2", hunting2.add_hunting2, 25002, (130, 86), "HUNT_FIELD", "HUNT_FIELD_EAST")


# ================
# MergeWorldParticleTest
#
# merge_world itself runs the particle walk: a model its Data pass
# copies seeds the walk, the walk's file lands in the overlay, and the
# region record enrols it beside the model. Only the resource walk is
# stood in for; the archives, the seeds and the enrolment are real.
# ================
class MergeWorldParticleTest(unittest.TestCase):
	MODEL = "res/mob/jupiter/babilion.bsr"
	EFFECT = "monster/jupiter/skill_jupiter_babilion_at11_body.efp"

	def test_a_merged_model_carries_its_effect_program_into_the_record(self):
		from content import skytemple_import
		textdata = later.tables.TEXTDATA
		# One native row each: the merges number new rows past the highest.
		catalog = b'JMXV2DTI1001\r\n1\r\n00000 0x00000000 "ok" "native.ddj"\r\n'
		archive = pk2_fixture.archive_bytes
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			v1696, out = base / "v1696", (base / "out").resolve()
			v1696.mkdir()
			(v1696 / "Map.pk2").write_bytes(archive({"tile2d.ifo": catalog, "object.ifo": catalog}))
			(v1696 / "Data.pk2").write_bytes(archive({self.MODEL: b"JMXVBSR 0109"}))
			(v1696 / "Media.pk2").write_bytes(archive({textdata + "regioncode.txt": utf16([]),
				textdata + "textzonename.txt": utf16([])}))
			(v1696 / "Particles.pk2").write_bytes(archive({self.EFFECT: b"JMXVEFF"}))
			native = pk2_fixture.native_client(base / "client" / "native", {
				"Map/tile2d.ifo": catalog, "Map/object.ifo": catalog, MAPINFO: mapinfo(),
				text("regioncode.txt"): utf16([]), text("textzonename.txt"): utf16([]),
			})
			walks = []

			def walk(seeds, archives, variant, tolerate_gaps=False):
				# The real walk parses the model and finds this program in
				# the Particles archive; the archive read stays real.
				data, index = archives["Particles"]
				walks.append((seeds, sorted(archives), tolerate_gaps))
				variant.write("Particles/" + self.EFFECT, later.sro_pk2.payload(data, index[self.EFFECT]))
				return {"files": ["Particles/" + self.EFFECT], "missingEffects": [],
					"missingFiles": [], "unparsedFiles": []}

			def monsters():
				(out / jupiter.MARKER).write_text("{}", encoding="utf-8")
				return {"enabled": True}

			with mock.patch.object(skytemple_import, "copy_resource_closure", walk), \
					game_tree.variant_tree(native, out) as variant:
				result = later.merge_world(jupiter.SPEC, variant, v1696, [], monsters)
				self.assertEqual(variant.read("Particles/" + self.EFFECT), b"JMXVEFF")
			self.assertEqual(walks, [([self.MODEL], ["Data", "Particles"], True)])
			self.assertEqual(result["particleFilesAdded"], 1)
			record = json.loads((out / jupiter.MARKER).read_text(encoding="utf-8"))["regionMerge"]
			self.assertIn("data/" + self.MODEL, record["files"])
			self.assertIn("particles/" + self.EFFECT, record["files"])


# ================
# ParticleClosureTest
#
# The region merge copies the v1.696 models the native tree lacks; their
# particle sets name effect programs the client's effect build refuses to
# miss (r196: ten .efp files of merged Jupiter, Arabia and event models).
# The merge walks every enrolled model and compound object through the
# shared closure, over the Data and Particles archives, and enrols what
# the walk writes so the switch-off reap removes it.
# ================
class ParticleClosureTest(unittest.TestCase):
	ENROLLED = {
		"data/res/mob/jupiter/babilion.bsr",
		"data/res/cos/p_ghost.bsr",
		"data/res/dun/jupiter/hide/hide01_boss.cpd",
		"data/prim/mesh/mob/jupiter/babilion.bms",
		"map/1/2.m",
		"media/minimap/1x2.ddj",
	}

	# ================
	# fake_archives
	#
	# Stands in for the v1.696 archive pair and records that it was
	# opened and closed.
	# ================
	def fake_archives(self, log):
		@contextlib.contextmanager
		def opened(root):
			log.append(("open", root))
			try:
				yield {"Data": ("data", {}), "Particles": ("particles", {})}
			finally:
				log.append(("close", root))
		return opened

	# ================
	# test_every_enrolled_model_seeds_the_walk_over_both_archives
	# ================
	def test_every_enrolled_model_seeds_the_walk_over_both_archives(self):
		calls, log = [], []

		def closure(seeds, archives, variant, tolerate_gaps=False):
			calls.append((seeds, sorted(archives), variant, tolerate_gaps))
			return {"files": ["Particles/monster/jupiter/skill_jupiter_babilion_at11_body.efp",
				"Particles/system/event_summer_ghost_pick.efp"],
				"missingEffects": ["monster/system_appear.efp"], "missingFiles": [], "unparsedFiles": []}

		result = later.particle_closure("variant", "v1696", self.ENROLLED, closure, self.fake_archives(log))
		self.assertEqual(calls, [(["res/cos/p_ghost.bsr", "res/dun/jupiter/hide/hide01_boss.cpd",
			"res/mob/jupiter/babilion.bsr"], ["Data", "Particles"], "variant", True)])
		self.assertEqual(log, [("open", "v1696"), ("close", "v1696")])
		# The record's form: folded game paths, so reap_regions drops them
		# with the Data files on a switch off.
		self.assertEqual(result["added"], [
			"particles/monster/jupiter/skill_jupiter_babilion_at11_body.efp",
			"particles/system/event_summer_ghost_pick.efp"])
		self.assertEqual(result["gaps"], {"missingEffects": ["monster/system_appear.efp"]})

	# ================
	# test_a_merge_without_models_opens_no_archive
	# ================
	def test_a_merge_without_models_opens_no_archive(self):
		log = []

		def closure(*_args, **_kwargs):
			raise AssertionError("no seed, no walk")

		result = later.particle_closure("variant", "v1696", {"map/1/2.m"}, closure, self.fake_archives(log))
		self.assertEqual(result, {"added": [], "gaps": {}})
		self.assertEqual(log, [])

	# ================
	# test_the_reap_removes_the_enrolled_particle_files
	# ================
	def test_the_reap_removes_the_enrolled_particle_files(self):
		effect = "Particles/system/event_summer_ghost_pick.efp"
		with tempfile.TemporaryDirectory() as temp:
			native = pk2_fixture.native_client(Path(temp) / "native", {})
			with game_tree.variant_tree(native, Path(temp) / "out") as variant:
				variant.write(effect, b"JMXVEFF")
				later.reap_regions(variant, {"files": [game_tree.sro_pk2.fold_ascii(effect)]})
				self.assertFalse(variant.exists(effect))

	# ================
	# test_the_self_driven_merges_pin_the_particles_archive
	#
	# The walk reads Particles.pk2, so the set each caller verifies
	# before merge_world runs must name it.
	# ================
	def test_the_self_driven_merges_pin_the_particles_archive(self):
		self.assertIn("Particles", later.MERGE_ARCHIVES)
		cases = ((hunting2, "SRO_HUNTING2", lambda: hunting2.merge_hunting2("variant", "v1696")),
			(muhan, "SRO_MUHAN", lambda: muhan.merge_muhan("variant", "v1696", "exports")))
		for module, flag, run in cases:
			with self.subTest(flag=flag), mock.patch.dict(os.environ, {flag: "on"}), \
					mock.patch.object(later, "require_pin", side_effect=SystemExit("pinned")) as pin:
				with self.assertRaisesRegex(SystemExit, "pinned"):
					run()
				self.assertEqual(pin.call_args.args[2], later.MERGE_ARCHIVES)


# ================
# ZoneNameMergeTest
#
# v1.696 keeps textzonename.txt as an index of TextZoneName_<n>.txt
# shards whose rows carry a text id after the service cell. The merge
# read the index as the table and joined no name, so Arabia and Jupiter
# shipped with empty minimap titles (2026-11-17).
# ================
class ZoneNameMergeTest(unittest.TestCase):
	def later_row(self, serial, key, english):
		return ["1", serial, key, "Korean", "0", "0", "0", "0", "0", english, "0", "0", "0",
			english, english, english, english]

	def test_the_merge_reads_the_sharded_v1696_table(self):
		native = {
			"regioncode.txt": utf16([["1", "20054", "xxx", "0"]]),
			"textzonename.txt": utf16([["1", "NATIVE_ZONE"] + ["x"] * 9]),
		}
		sharded = {
			"regioncode.txt": utf16([["1", "20054", "RN_ARABIA_FIELD_03", "0"]]),
			"textzonename.txt": utf16([["TextZoneName_200.txt"], ["TextZoneName_3000.txt"]]),
			"textzonename_200.txt": utf16([self.later_row("10", "99999", "Elsewhere")]),
			"textzonename_3000.txt": utf16([
				self.later_row("3025", "20054", "Arabia Coast"),
				self.later_row("3810", "RN_ARABIA_FIELD_03_01", "Arabian Sea"),
			]),
		}
		merged, summary, _prefixes = later.merge_region_tables_record(native, sharded, {20054})
		names = {row[1]: row[8] for row in later.tables.table_rows(merged["textzonename.txt"]) if len(row) > 8}
		self.assertEqual(names["20054"], "Arabia Coast")
		self.assertEqual(names["RN_ARABIA_FIELD_03_01"], "Arabian Sea")
		self.assertNotIn("99999", names)
		self.assertNotIn("3025", names)
		self.assertEqual(summary["zoneNames"], 2)

	def test_a_single_vsro_table_still_reads_as_the_table(self):
		native = {"regioncode.txt": utf16([["1", "20054", "xxx", "0"]]), "textzonename.txt": utf16([])}
		vsro = {
			"regioncode.txt": utf16([["1", "20054", "RN_ARABIA_FIELD_03", "0"]]),
			"textzonename.txt": utf16([["1", "20054", "Korean", "", "x", "x", "x", "x", "Arabia Coast", "x"]]),
		}
		merged, _summary, _prefixes = later.merge_region_tables_record(native, vsro, {20054})
		names = {row[1]: row[8] for row in later.tables.table_rows(merged["textzonename.txt"]) if len(row) > 8}
		self.assertEqual(names["20054"], "Arabia Coast")


# ================
# ClientRootTest
#
# The one resolver of the v1.696 folder: an empty or unset value refuses
# with the switch's own sentence, never "." (str(Path("")) is ".").
# ================
class ClientRootTest(unittest.TestCase):
	def test_unset_and_empty_refuse(self):
		for env in ({}, {"SRO_V1696_ROOT": ""}, {"SRO_V1696_ROOT": "  "}):
			with self.assertRaisesRegex(SystemExit, "SRO_V1696_ROOT"):
				later.client_root(None, "SRO_V1696_ROOT", env)
		with self.assertRaisesRegex(SystemExit, "SRO_V1696_ROOT"):
			later.client_root("", "SRO_V1696_ROOT", {})

	def test_the_caller_wins_over_the_environment(self):
		env = {"SRO_V1696_ROOT": "from-env"}
		self.assertEqual(later.client_root("given", "SRO_V1696_ROOT", env), Path("given"))
		self.assertEqual(later.client_root(None, "SRO_V1696_ROOT", env), Path("from-env"))


# ================
# MissingExportTest
#
# A later world switched on without its population export refuses by
# the switch and the variable, before any archive or pin is read, and
# says how to build without it: a contributor's clone has no export.
# ================
class MissingExportTest(unittest.TestCase):
	def assert_names_the_way_out(self, refusal, flag, env):
		message = str(refusal.exception)
		self.assertIn(f"{flag} is on, but {env} is not set", message)
		self.assertIn("not in the repository or a public clone", message)
		self.assertIn(f"turn {flag} off in apps/server/config/shard-settings.json", message)

	def test_a_nest_driven_world_refuses_before_its_pins(self):
		spec = jupiter.SPEC
		env = {key: value for key, value in os.environ.items() if key != spec.source_env}
		env[spec.flag] = "1"
		if spec.requires:
			env[spec.requires] = "1"
		with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, env, clear=True), \
				mock.patch.object(later, "require_pin") as pin:
			with self.assertRaises(SystemExit) as refusal:
				later.add_world(spec, SimpleNamespace(root=Path(tmp)), "v1696", None, False)
		self.assert_names_the_way_out(refusal, spec.flag, spec.source_env)
		pin.assert_not_called()

	def test_muhan_refuses_before_its_pins(self):
		env = {key: value for key, value in os.environ.items() if key != muhan.SOURCE_ENV}
		env[muhan.FLAG] = "1"
		with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, env, clear=True), 				mock.patch.object(later, "require_pin") as pin:
			with self.assertRaises(SystemExit) as refusal:
				muhan.merge_muhan(SimpleNamespace(root=Path(tmp)), "v1696", None)
		self.assert_names_the_way_out(refusal, muhan.FLAG, muhan.SOURCE_ENV)
		pin.assert_not_called()



# ================
# MapWorldTest
#
# The map-only path (add_map_world): a world with no population owns
# only its spec and its region rule; the engine owns the switch, the
# pin, the Media read and the empty monster pass.
# ================
class MapWorldTest(unittest.TestCase):
	SPEC = later.WorldImport(label="mapworld", flag=MAP_WORLD_SWITCH, root_env="SRO_V1696_ROOT",
		character_shard="characterdata_990000.txt", skill_shard="skilldata_990000.txt",
		marker=".opensro-mapworld.json", pin_file=Path("pins.json"), pin_sentence="test",
		region_label="Map world", population_files=())

	def test_the_marker_keeps_only_the_region_record(self):
		with tempfile.TemporaryDirectory() as temp:
			marker = Path(temp) / self.SPEC.marker
			marker.write_text(json.dumps({"regionMerge": {"regions": [7]}, "stale": 1}))
			variant = SimpleNamespace(root=Path(temp))
			self.assertEqual(later.write_map_marker(self.SPEC, variant), {"enabled": True, "characters": 0})
			self.assertEqual(json.loads(marker.read_text()), {"regionMerge": {"regions": [7]}, "enabled": True})

	def test_off_reaps_and_reads_no_archive(self):
		with tempfile.TemporaryDirectory() as temp:
			with mock.patch.dict(os.environ, {self.SPEC.flag: "off"}), 				mock.patch.object(later, "reap_world") as reap, 				mock.patch.object(later, "require_pin") as pin, 				mock.patch.object(later.tables, "open_archive") as opened, 				mock.patch.object(later, "merge_world") as merge:
				self.assertEqual(later.add_map_world(self.SPEC, "variant", temp, lambda rows_of: [1]),
					{"enabled": False})
			reap.assert_called_once_with(self.SPEC, "variant")
			pin.assert_not_called()
			opened.assert_not_called()
			merge.assert_not_called()

	def test_on_pins_before_reading_then_merges_the_rule_s_regions(self):
		order = []
		with tempfile.TemporaryDirectory() as temp:
			media, handle = mock.MagicMock(), mock.MagicMock()
			with mock.patch.dict(os.environ, {self.SPEC.flag: "on"}), 				mock.patch.object(later, "require_pin", side_effect=lambda *a: order.append("pin")) as pin, 				mock.patch.object(later.tables, "open_archive",
					side_effect=lambda *a: order.append("open") or (None, handle, media)), 				mock.patch.object(later.tables, "archive_index", return_value={}), 				mock.patch.object(later.later_tables.Archive, "media", return_value=later.later_tables.Archive.of({"teleportdata.txt": utf16([["row", "text"]])})), 				mock.patch.object(later, "merge_world", return_value={"enabled": True}) as merge:
				seen = []

				def rule(rows_of):
					seen.append(rows_of("teleportdata.txt"))
					return [25580]
				self.assertEqual(later.add_map_world(self.SPEC, "variant", temp, rule), {"enabled": True})
			self.assertEqual(order, ["pin", "open"])
			self.assertEqual(pin.call_args.args[2], later.MERGE_ARCHIVES)
			self.assertEqual(seen, [[["row", "text"]]])
			media.__exit__.assert_called_once()
			handle.__exit__.assert_called_once()
			spec, variant, root, regions, _monsters = merge.call_args.args
			self.assertEqual(variant, "variant")
			self.assertIs(spec, self.SPEC)
			self.assertEqual((root, regions), (Path(temp), [25580]))


# ================
# LaterWorldStagedRefsTest
#
# The place_standing seam (the Pharaoh Temple's Osiris, #3786): a kind
# another layer staged stays on its standing row; every other spec
# stages them all.
# ================
class LaterWorldStagedRefsTest(unittest.TestCase):
	def test_a_default_spec_stages_every_claimed_kind(self):
		refs = {"MOB_SD_OSIRIS_3": ["row"]}
		self.assertIs(population.staged_refs(jupiter.SPEC, "variant", refs), refs)

	def test_a_placing_spec_leaves_a_standing_kind_on_its_row(self):
		with tempfile.TemporaryDirectory() as temp:
			native = pk2_fixture.native_client(Path(temp) / "native", pk2_fixture.text_files(
				later_fixtures.sharded("characterdata.txt", {"characterdata_120000.txt": [
					["1", "38210", "MOB_SD_OSIRIS_3"] + ["0"] * 10,
					["1", "38211", "MOB_SD_OTHER"] + ["0"] * 10]})))
			spec = dataclasses.replace(jupiter.SPEC, place_standing=True)
			refs = {"MOB_SD_OSIRIS_3": ["a"], "MOB_SD_NEW": ["b"]}
			with game_tree.variant_tree(native, Path(temp) / "out") as variant:
				self.assertEqual(population.staged_refs(spec, variant, refs), {"MOB_SD_NEW": ["b"]})


SUMMONER = "MOB_TEST_SUMMONER"
MINION = "MOB_TEST_MINION"
MINION2 = "MOB_TEST_MINION2"
NATIVE_KIND = "MOB_TEST_NATIVE"
NATIVE_ID = 5001


# ================
# later_character_row
#
# One synthetic later characterdata row, shaped like the trigger
# fixture's: the skill columns land at 83..92, which convert_character
# carries to the tree layout's 89..98.
# ================
def later_character_row(ref_id, code, skill_id="0"):
	row = ["0"] * 104
	row[characters.SERVICE_COLUMN] = "1"
	row[characters.ID_COLUMN] = str(ref_id)
	row[characters.CODENAME_COLUMN] = code
	row[characters.NAME_KEY_COLUMN] = "SN_" + code
	row[characters.CHAR_BIT_COLUMN] = "1"
	row[characters.TID_COLUMNS[0]] = "1"
	row[characters.TID_COLUMNS[1]] = "2"
	row[characters.TID_COLUMNS[2]] = "2"
	row[characters.SCALE_COLUMN] = "100"
	row[characters.MODEL_COLUMN] = "npc\\attendant.bsr"
	row[83] = skill_id
	return row


# ================
# later_skill_row
#
# One synthetic later skilldata row; summons ride the encoded tail as
# ssou records from cell 69, as the client writes them.
# ================
def later_skill_row(skill_id, code, summons=()):
	row = ["0"] * 118
	row[0] = "1"
	row[1] = str(skill_id)
	row[3] = code
	if summons:
		row[69] = str(cap110.SUMMON_TAG)
		for slot, ref in enumerate(summons):
			row[70 + slot * 4] = str(ref)
			row[71 + slot * 4] = "1"
			row[72 + slot * 4] = "1"
			row[73 + slot * 4] = "2"
	return row


# ================
# later_text_row
# ================
def later_text_row(symbol):
	return ["1", symbol, "korean", "", "chinese", "german", "japanese", "English", "x", "y", "z"]


# ================
# summon_fixture
#
# A native client holding one native kind, and the synthetic later
# client stage_kinds reads: the summoner kind naming a summon skill,
# the kinds the skill (and the first summoned kind's own skill)
# summons, and a later row for the native kind. The summoner's skill
# summons 2002 (staged) and 2003 (the native kind's later identity).
# ================
def summon_fixture(base, summons=(2002, 2003)):
	native_row = ["0"] * 120
	native_row[0] = "1"
	native_row[1] = str(NATIVE_ID)
	native_row[2] = NATIVE_KIND
	native_row[5] = "SN_" + NATIVE_KIND
	native = {
		**later_fixtures.sharded("characterdata.txt", {"characterdata_native.txt": [native_row]}),
		**later_fixtures.sharded("skilldata.txt", {"skilldata_native.txt": []}),
		"textdataname.txt": later_fixtures.utf16([
			["1", "SN_" + NATIVE_KIND, "native", "", "", "", "", "", "Native", ""],
		]),
		"skilleffect.txt": later_fixtures.utf16([
			["#section", "characterinfo"], ["#section", "skillaniset"],
		]),
	}
	client = pk2_fixture.native_client(base / "native", pk2_fixture.text_files(native))
	data = {
		"characterdata.txt": later_fixtures.utf16([
			later_character_row(2001, SUMMONER, "7001"),
			later_character_row(2002, MINION, "7002"),
			later_character_row(2004, MINION2),
			later_character_row(2003, NATIVE_KIND),
		]),
		"textdata_object.txt": later_fixtures.utf16([
			later_text_row("SN_" + code) for code in (SUMMONER, MINION, MINION2, NATIVE_KIND)
		]),
		"skilldata.txt": later_fixtures.index("skilldata_1.txt"),
		"skilldata_1.txt": later_fixtures.utf16([
			later_skill_row(7001, "MSKILL_TEST_SUMMON", summons),
			later_skill_row(7002, "MSKILL_TEST_MINION", (2004,)),
		]),
		"skilleffect.txt": later_fixtures.utf16([
			["#section", "characterinfo"], ["#section", "skillaniset"],
		]),
	}
	read = later_tables.Archive(lambda name: data[name], lambda name: name in data, "fixture")
	refs = {SUMMONER: characters.convert_character(later_character_row(2001, SUMMONER, "7001"))}
	return game_tree.variant_tree(client, base / "out"), read, refs


# ================
# SummonClosureTest
#
# A staged skill's summon records name later-client characters.
# stage_kinds stages the summoned kind with the summoner (or
# renumbers the record onto the standing kind it names), so a staged
# summon never keeps a later-client identity: the server refuses
# such a reference when it admits the world, long after the import
# ran (#5001).
# ================
class SummonClosureTest(unittest.TestCase):
	# ================
	# test_summon_ref_cells
	# ================
	def test_summon_ref_cells(self):
		row = ["0"] * 118
		self.assertEqual(cap110.skill_summon_ref_cells(row), [])
		row[69] = str(cap110.SUMMON_TAG)
		self.assertEqual(cap110.skill_summon_ref_cells(row),
			[70 + slot * 4 for slot in range(cap110.SUMMON_RECORDS)])
		with self.assertRaisesRegex(ValueError, "truncated summon"):
			cap110.skill_summon_ref_cells(row[:100])

	# ================
	# test_staged_summons_resolve
	#
	# The summoner stages alone; the closure stages both summoned
	# kinds with it (the second through the first's own skill), and
	# every staged summon record names a tree identity: the staged
	# kinds' allocated ids, or the native kind's standing id.
	# ================
	def test_staged_summons_resolve(self):
		with tempfile.TemporaryDirectory() as temp:
			opened, read, refs = summon_fixture(Path(temp))
			with opened as variant:
				staged = later.stage_kinds("test kinds", read, refs, variant, {},
					"characterdata_900000.txt", "skilldata_900000.txt", lambda code: False)
				self.assertEqual(sorted(staged["characters"]), sorted([SUMMONER, MINION, MINION2]))
				self.assertNotIn(NATIVE_KIND, refs)
				for code, later_id in ((SUMMONER, 2001), (MINION, 2002), (MINION2, 2004)):
					self.assertNotEqual(staged["characters"][code], later_id)
				characters_staged = {row[2]: int(row[1]) for row in
					tables.table_rows(variant.read(text("characterdata_900000.txt"))) if len(row) > 2}
				self.assertEqual(characters_staged, staged["characters"])
				skills = {row[3]: row for row in
					tables.table_rows(variant.read(text("skilldata_900000.txt"))) if len(row) > 3}
				summon = skills["MSKILL_TEST_SUMMON"]
				cells = cap110.skill_summon_ref_cells(summon)
				self.assertEqual(int(summon[cells[0]]), staged["characters"][MINION])
				self.assertEqual(int(summon[cells[1]]), NATIVE_ID)
				# The record's other words ride along untouched.
				self.assertEqual([summon[cells[0] + 1], summon[cells[0] + 2], summon[cells[0] + 3]],
					["1", "1", "2"])
				minion = skills["MSKILL_TEST_MINION"]
				minion_cells = cap110.skill_summon_ref_cells(minion)
				self.assertEqual(int(minion[minion_cells[0]]), staged["characters"][MINION2])
				tree_ids = set(staged["characters"].values()) | {NATIVE_ID}
				for row in skills.values():
					for cell in cap110.skill_summon_ref_cells(row):
						if int(row[cell]):
							self.assertIn(int(row[cell]), tree_ids)

	# ================
	# test_a_summoned_kind_the_server_owns_is_not_staged
	#
	# The server appends characters of its own (the Qin-Shi tomb's
	# overlay). A kind among them that a staged skill summons stands on
	# the server's row: the record is renumbered onto that identity and
	# no second row is staged, nor anything only that kind's skills
	# reach. Staged, the ten tomb snakes the Rigid Black Snake summons
	# stood twice and no consumer of the tree would load it (#5153).
	# ================
	def test_a_summoned_kind_the_server_owns_is_not_staged(self):
		owned = ["1", "14818", MINION] + ["0"] * 10
		with tempfile.TemporaryDirectory() as temp, \
				mock.patch.object(shard_switch, "server_characters", return_value=[owned]):
			opened, read, refs = summon_fixture(Path(temp))
			with opened as variant:
				staged = later.stage_kinds("test kinds", read, refs, variant, {},
					"characterdata_900000.txt", "skilldata_900000.txt", lambda code: False)
				self.assertEqual(sorted(staged["characters"]), [SUMMONER])
				shard = variant.read(text("characterdata_900000.txt")).decode("utf-16")
				self.assertNotIn(MINION, shard)
				skills = {row[3]: row for row in
					tables.table_rows(variant.read(text("skilldata_900000.txt"))) if len(row) > 3}
				summon = skills["MSKILL_TEST_SUMMON"]
				cells = cap110.skill_summon_ref_cells(summon)
				self.assertEqual(int(summon[cells[0]]), 14818)
				self.assertNotIn("MSKILL_TEST_MINION", skills)

	# ================
	# test_the_servers_characters_follow_the_tomb_switch
	# ================
	def test_the_servers_characters_follow_the_tomb_switch(self):
		self.assertEqual(shard_switch.server_characters({shard_switch.QINSHI_TOMB_FLAG: "off"}), [])
		rows = shard_switch.server_characters({shard_switch.QINSHI_TOMB_FLAG: "on"})
		self.assertEqual({row[2]: row[1] for row in rows if len(row) > 2}.get("MOB_TQ_SNAKEMAN_CLON"), "14818")

	# ================
	# test_unstaged_summon_refuses
	#
	# A summon reference no later character carries cannot be joined
	# by codename; the import refuses instead of writing it raw.
	# ================
	def test_unstaged_summon_refuses(self):
		with tempfile.TemporaryDirectory() as temp:
			opened, read, refs = summon_fixture(Path(temp), summons=(2999,))
			with opened as variant:
				with self.assertRaisesRegex(ValueError, "does not carry"):
					later.stage_kinds("test kinds", read, refs, variant, {},
						"characterdata_900000.txt", "skilldata_900000.txt", lambda code: False)


if __name__ == "__main__":
	unittest.main()
