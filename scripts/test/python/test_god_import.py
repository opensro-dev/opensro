"""
===========================================================================
test_god_import.py - the GOD temple worlds import's contract.

Behind SRO_CAP110_TEMPLE (and only with its cap-110 pairing) the import
admits the pinned population export's own worlds, each family at its
authored levels, into the one cap110-temple.txt the server reads; the
switch off reaps exactly what the marker enrolled.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
from core import game_tree, pin_file
import later_fixtures
from content import later_tables
import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cap110 import cap110_skill_effects as effects
from content import god_import as god
from content import god_rewards
from content import jupiter_import as jupiter
from content import later_world_import as later

CONTROLS = {
	"ID": 1, "ObjectID": 2, "AIQoS": 0, "MaxStamina": 150, "StaminaVariance": 50,
	"SightRange": 200, "AggressType": 0, "AggressData": 0, "ChangeTarget": 2,
	"HelpRequest": 2, "HelpResponse": 2, "BattleStyle": 0, "BattleStyleData": 0,
	"DiversionBasis": 5, "DiversionKeepBasis": 4, "KeepDistance": 0, "KeepDistanceData": 0,
	"TraceType": 0, "TraceBoundary": 1, "TraceData": 500, "HomingType": 0, "HomingData": 0,
	"AggressOnHoming": 1, "FleeType": 0, "ChampionID": 0, "Flags": 0,
	"DiversionBasisData": [0] * 8, "DiversionKeepBasisData": [0] * 8,
}
WORLDS = {str(world): {"CodeName": f"GROUP_GOD_{world}", "Type": 0, "Regions": [24929]}
	for world in god.ALL_WORLDS}
ON = {"SRO_CAP110_TEMPLE": "on", "SRO_CAP110_MONSTERS": "on"}
OFF = {"SRO_CAP110_TEMPLE": "", "SRO_CAP110_MONSTERS": ""}
# Three passes over one tree: a clean one, the rerun that dropped a
# claimed kind's characterinfo row, and the one that wrote it back.
GOD_PASSES = 3
# A Flame kind Jupiter stages too, and its released identity (#5133).
STANDING_FLAME = "MOB_GOD_FLAME_KIND"
STANDING_FLAME_ID = "50573"


# ================
# utf16
# ================
def utf16(rows):
	return b"\xff\xfe" + ("\r\n".join("\t".join(row) for row in rows) + "\r\n").encode("utf-16-le")


# ================
# archive_bytes
# ================
def archive_bytes(files):
	from test_client_preparation import ArchiveBuilder
	builder = ArchiveBuilder()
	root = builder.folder([])
	server = builder.folder([])
	silkroad = builder.folder([])
	textdata = builder.folder([])
	builder.blocks[root] = [(1, b"server_dep", server, 0)]
	builder.blocks[server] = [(1, b"silkroad", silkroad, 0)]
	builder.blocks[silkroad] = [(1, b"textdata", textdata, 0)]
	builder.blocks[textdata] = [(2, name.encode("ascii"), *builder.add_payload(raw)) for name, raw in files.items()]
	return builder.build()


# ================
# later_row
# ================
def later_row(code, symbol, level, grade=0, identity=9000):
	row = ["0"] * 104
	row[1], row[2], row[5] = str(identity), code, symbol
	row[15], row[57] = str(grade), str(level)
	return row


# ================
# skill_row
# ================
def skill_row(identity, code):
	row = ["0"] * 118
	row[0], row[1], row[3] = "1", str(identity), code
	return row


# ================
# nest
# ================
def nest(nest_id, code, world, region=24929, spawn_type=0):
	return {
		"Codename": code, "NestID": nest_id, "WorldID": world, "Continent": "GOD_TOGUI",
		"RegionID": region, "X": 100.0, "Y": 50.0, "Z": 200.0, "Radius": 30, "GenerateRadius": 20,
		"MaxCount": 3, "RespawnDelayMinSec": 10, "RespawnDelayMaxSec": 20, "Respawn": True,
		"InitialDir": 0, "SpawnType": spawn_type, "NestFlag": 0, "ChampionGenPercentage": 0,
		"Controls": dict(CONTROLS), "Champion": None,
		"Hive": {"OverwriteMaxTotalCount": 0, "KeepMonsterCountType": 0},
	}


# ================
# characterinfo_codes
#
# The codenames the tree's skilleffect.txt carries a characterinfo row for.
# ================
def characterinfo_codes(text_root):
	text = effects.tables.decode_table((text_root / effects.SKILL_EFFECT_TABLE).read_bytes())
	return effects.characterinfo_codenames(text)


# ================
# GodImportTest
# ================
class GodImportTest(unittest.TestCase):
	def setUp(self):
		pin_file.forget_verified_archives()

	# ================
	# fixture
	#
	# A scratch world: a fake v1.696 root (one Media.pk2), a native
	# root, an output textdata with native rows, and a population
	# export naming one kind per world.
	# ================
	def fixture(self, base, export_rows, extra_rows=()):
		v1696, native, output, source = base / "v1696", base / "native", base / "output", base / "source"
		text_root = pk2_fixture.variant_text(output)
		text_root.mkdir(parents=True)
		v1696.mkdir()
		pk2_fixture.native_client(native, {})
		source.mkdir()
		native_char = ["0"] * 104
		native_char[1], native_char[2] = "100", "MOB_NATIVE"
		later_fixtures.write_sharded(text_root, "characterdata.txt", {"characterdata_5000.txt": [native_char]})
		later_fixtures.write_sharded(text_root, "skilldata.txt", {"skilldata_5000.txt": []})
		(text_root / "textdataname.txt").write_bytes(utf16([["1", "UIO_OBJ_MOB_NATIVE", "Native"]]))
		(text_root / "skilleffect.txt").write_bytes(utf16([
			["#section", "characterinfo"], ["MOB_NATIVE"] + ["0"] * 12, ["#section", "skillaniset"]]))
		kinds = [later_row("MOB_GOD_TOGUI_KIND", "UIO_OBJ_MOB_GOD_TOGUI_KIND", 50),
			later_row("MOB_GOD_FLAME_KIND", "UIO_OBJ_MOB_GOD_FLAME_KIND", 80, grade=3),
			later_row("MOB_GOD_GHOST_KIND", "UIO_OBJ_MOB_GOD_GHOST_KIND", 100)]
		kinds[0][89] = "7001"
		extra = list(extra_rows)
		media = {
			**later_fixtures.sharded("characterdata.txt", {"characterdata_6000.txt": kinds + extra}),
			**later_fixtures.sharded("skilldata.txt", {"skilldata_6000.txt": [skill_row(7001, "MSKILL_GOD_TEST")]}),
			"textdata_object.txt": utf16([
				[str(at + 1), row[5], "x", "x", row[5], "f", "x", "a", "b", "c"]
				for at, row in enumerate(kinds + extra)]),
			"skilleffect.txt": utf16([
				["#section", "characterinfo"]]
				+ [[row[2]] + ["0"] * 12 for row in kinds + extra]
				+ [["#section", "skillaniset"]]),
		}
		media_bytes = archive_bytes(media)
		(v1696 / "Media.pk2").write_bytes(media_bytes)
		(source / god.POPULATION_NAME).write_text(json.dumps({
			"source": "fixture", "sourceSha256": god.POPULATION_SOURCE_SHA256, "nestTable": "Tab_RefNest_Back",
			"worlds": WORLDS, "rows": export_rows,
		}), encoding="utf-8")
		pins = {"Media": hashlib.sha256(media_bytes).hexdigest()}
		return v1696, native, output, source, text_root, pins

	# ================
	# test_only_the_pinned_population_export_is_admitted
	# ================
	def test_only_the_pinned_population_export_is_admitted(self):
		with tempfile.TemporaryDirectory() as root:
			source = Path(root)
			(source / god.POPULATION_NAME).write_text(json.dumps({
				"sourceSha256": "0" * 64, "worlds": WORLDS, "rows": [],
			}), encoding="utf-8")
			with self.assertRaises(ValueError):
				god.read_population(source)
			(source / god.POPULATION_NAME).write_text(json.dumps({
				"sourceSha256": god.POPULATION_SOURCE_SHA256, "nestTable": "Tab_RefNest_Back", "worlds": {"63": WORLDS["63"]}, "rows": [],
			}), encoding="utf-8")
			with self.assertRaises(ValueError):
				god.read_population(source)

	# ================
	# test_projection_strips_extraction_facts_and_carries_spawn_type
	# ================
	def test_projection_strips_extraction_facts_and_carries_spawn_type(self):
		rows = [nest(2, "MOB_GOD_GHOST_KIND", 77, spawn_type=1),
			nest(1, "MOB_GOD_TOGUI_KIND", 63)]
		projected = god.project_population(rows, god.AREAS["togui"]["worlds"])
		self.assertEqual([row["NestID"] for row in projected["Rows"]], [1])
		self.assertNotIn("SpawnType", projected["Rows"][0])
		self.assertNotIn("Continent", projected["Rows"][0])
		self.assertNotIn("Hive", projected["Rows"][0])
		wreck = god.project_population(rows, god.AREAS["wreck"]["worlds"])
		self.assertEqual(wreck["Rows"][0]["SpawnType"], 1)
		bad = nest(3, "MOB_GOD_TOGUI_KIND", 63)
		bad["Hive"] = {"OverwriteMaxTotalCount": 0, "KeepMonsterCountType": 1}
		with self.assertRaises(ValueError):
			god.project_population([bad], god.AREAS["togui"]["worlds"])
		bad = nest(3, "MOB_GOD_TOGUI_KIND", 63)
		bad["NestFlag"] = 1
		with self.assertRaises(ValueError):
			god.project_population([bad], god.AREAS["togui"]["worlds"])
		# A hive total cap projects onto the kind's first nest (lowest
		# NestID), with the cap as its count; the other spots drop.
		spots = [nest(6, "MOB_GOD_TOGUI_KIND", 63), nest(5, "MOB_GOD_TOGUI_KIND", 63)]
		for spot in spots:
			spot["Hive"] = {"OverwriteMaxTotalCount": 1, "KeepMonsterCountType": 0}
			spot["MaxCount"] = 3
		projected = god.project_population(spots, god.AREAS["togui"]["worlds"])
		self.assertEqual([row["NestID"] for row in projected["Rows"]], [5])
		self.assertEqual(projected["Rows"][0]["MaxCount"], 1)

	# ================
	# test_later_object_text_follows_a_shard_index
	# ================
	def test_later_object_text_follows_a_shard_index(self):
		files = {
			"textdata_object.txt": utf16([["TextData_Object_1000.txt"], ["TextData_Object_2000.txt"]]),
			"textdata_object_1000.txt": utf16([["1", "SN_ONE"]]),
			"textdata_object_2000.txt": utf16([["2", "SN_TWO"]]),
		}
		text = god.later_object_text(later_tables.Archive.of(files))
		self.assertIn("SN_ONE", text)
		self.assertIn("SN_TWO", text)
		flat = {"textdata_object.txt": utf16([["1", "SN_FLAT", "x"], ["2", "SN_FLAT2", "y"]])}
		self.assertIn("SN_FLAT2", god.later_object_text(later_tables.Archive.of(flat)))

	# ================
	# test_later_text_row_maps_the_17_column_layout
	# ================
	def test_later_text_row_maps_the_17_column_layout(self):
		row = ["1", "800", "SN_MOB_TEST", "한국어"] + ["0"] * 5 + ["English"] + ["0"] * 3 + ["English"] * 4
		self.assertEqual(len(row), 17)
		mapped = god.later_text_row(row)
		self.assertEqual(len(mapped), 15)
		self.assertEqual(mapped[1], "SN_MOB_TEST")
		self.assertEqual(mapped[3], "")
		self.assertEqual(mapped[4], "English")
		self.assertEqual(mapped[8], "English")
		vsro = ["1", "SN_MOB_TEST"] + ["x"] * 13
		self.assertEqual(god.later_text_row(vsro), vsro)

	# ================
	# test_family_admits_the_authored_window_only
	# ================
	def test_family_admits_the_authored_window_only(self):
		row = later_row("MOB_GOD_TOGUI_A", "S", 36)
		self.assertTrue(god.family_admits("togui", "MOB_GOD_TOGUI_A", row))
		self.assertTrue(god.family_admits("togui", "MOB_GOD_TOGUI_A", later_row("MOB_GOD_TOGUI_A", "S", 68, grade=8)))
		self.assertFalse(god.family_admits("togui", "MOB_GOD_TOGUI_A", later_row("MOB_GOD_TOGUI_A", "S", 35)))
		self.assertFalse(god.family_admits("togui", "MOB_GOD_TOGUI_A", later_row("MOB_GOD_TOGUI_A", "S", 69)))
		self.assertFalse(god.family_admits("togui", "MOB_GOD_TOGUI_A", later_row("MOB_GOD_TOGUI_A", "S", 50, grade=2)))
		# One world's window never admits another world's family.
		self.assertFalse(god.family_admits("togui", "MOB_GOD_FLAME_A", later_row("MOB_GOD_FLAME_A", "S", 50)))
		self.assertFalse(god.family_admits("flame", "MOB_GOD_TOGUI_A", later_row("MOB_GOD_TOGUI_A", "S", 80)))
		self.assertTrue(god.family_admits("flame", "MOB_GOD_FLAME_A", later_row("MOB_GOD_FLAME_A", "S", 71)))
		self.assertTrue(god.family_admits("flame", "MOB_GOD_FLAME_A", later_row("MOB_GOD_FLAME_A", "S", 89)))
		self.assertTrue(god.family_admits("wreck", "MOB_GOD_GHOST_A", later_row("MOB_GOD_GHOST_A", "S", 91)))
		self.assertTrue(god.family_admits("wreck", "MOB_GOD_GHOST_A", later_row("MOB_GOD_GHOST_A", "S", 109)))
		self.assertFalse(god.family_admits("wreck", "MOB_GOD_GHOST_A", later_row("MOB_GOD_GHOST_A", "S", 110)))
		self.assertFalse(god.family_admits("togui", "NPC_INS_A", later_row("NPC_INS_A", "S", 0)))

	# ================
	# test_temple_switch_writes_the_one_population
	#
	# One switch, one population file for all 22 worlds - the file the
	# server's temple loader already reads - and one kind shard.
	# ================
	def test_temple_switch_writes_the_one_population(self):
		rows = [nest(1, "MOB_GOD_TOGUI_KIND", 63),
			nest(2, "MOB_GOD_FLAME_KIND", 69),
			nest(3, "MOB_GOD_GHOST_KIND", 77, spawn_type=1)]
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.fixture(Path(root), rows)
			with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins):
				with mock.patch.dict(os.environ, ON):
					summary = god.add_monsters(v1696, native, output, source)
			self.assertEqual(sorted(summary["areas"]), ["flame", "togui", "wreck"])
			self.assertEqual(summary["nests"], 3)
			population = json.loads((text_root / god.POPULATION_FILE).read_text(encoding="utf-8"))
			self.assertEqual(population["Version"], 2)
			self.assertEqual([row["WorldID"] for row in population["Rows"]], [63, 69, 77])
			self.assertEqual(population["Rows"][2]["SpawnType"], 1)
			# Its shards are listed in the tree's index, the view every later
			# layer's standing read follows (#4843).
			self.assertIn(god.CHARACTER_SHARD, later_tables.Archive.tree(text_root).files("characterdata.txt"))
			self.assertIn(god.SKILL_SHARD, later_tables.Archive.tree(text_root).files("skilldata.txt"))
			shard = (text_root / god.CHARACTER_SHARD).read_bytes().decode("utf-16")
			for code in ("MOB_GOD_TOGUI_KIND", "MOB_GOD_FLAME_KIND", "MOB_GOD_GHOST_KIND"):
				self.assertIn(code, shard)
			converted = [line.split("\t") for line in shard.splitlines() if "MOB_GOD_TOGUI_KIND" in line][0]
			self.assertEqual(len(converted), 120)
			# Identities allocate in codename order above the native 100.
			self.assertEqual(converted[1], "103")

	# ================
	# test_a_kind_jupiter_staged_stays_on_its_row
	#
	# Jupiter runs before this layer and stages the kinds its skills
	# summon (#5041), three of which Flame Mountain's nests place. The
	# layer refused them as already standing, which failed every build
	# with both layers on at the later-god step. The kind stays on
	# Jupiter's row, and the population still places it.
	# ================
	def test_a_kind_jupiter_staged_stays_on_its_row(self):
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.standing_flame_fixture(Path(root))
			summary = self.god_pass(v1696, native, output, source, pins)
			self.assertEqual(summary["nests"], 2)
			population = json.loads((text_root / god.POPULATION_FILE).read_text(encoding="utf-8"))
			self.assertEqual([row["Codename"] for row in population["Rows"]], ["MOB_GOD_TOGUI_KIND", "MOB_GOD_FLAME_KIND"])
			shard = (text_root / god.CHARACTER_SHARD).read_bytes().decode("utf-16")
			self.assertIn("MOB_GOD_TOGUI_KIND", shard)
			self.assertNotIn("MOB_GOD_FLAME_KIND", shard)
			held = (text_root / jupiter.CHARACTER_SHARD).read_bytes().decode("utf-16")
			self.assertIn("50573\tMOB_GOD_FLAME_KIND", held)

	# ================
	# test_a_claimed_standing_kind_keeps_its_characterinfo_row
	#
	# The pass writes the characterinfo row of every kind its prefixes
	# claim, a Flame kind Jupiter stages too. A rerun counted a row as its
	# own only for kinds it staged, so the row was stale on the second
	# pass, dropped, and back on the third. Reachable by a direct caller
	# or a --reuse of a tree whose step journal was lost; the step runner
	# rolls a stale step back before it reruns.
	# ================
	def test_a_claimed_standing_kind_keeps_its_characterinfo_row(self):
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.standing_flame_fixture(Path(root))
			for run in range(1, GOD_PASSES + 1):
				summary = self.god_pass(v1696, native, output, source, pins)
				self.assertIn(STANDING_FLAME, characterinfo_codes(text_root), f"pass {run}")
				self.assertIn(STANDING_FLAME, summary["characterInfo"], f"pass {run}")

	# ================
	# standing_flame_fixture
	#
	# The GOD fixture with a Togui and a Flame nest, and the Flame kind
	# already standing on Jupiter's shard (#5133).
	# ================
	def standing_flame_fixture(self, root):
		rows = [nest(1, "MOB_GOD_TOGUI_KIND", 63), nest(2, STANDING_FLAME, 69)]
		native_char, standing = ["0"] * 104, ["0"] * 120
		native_char[1], native_char[2] = "100", "MOB_NATIVE"
		standing[0], standing[1], standing[2] = "1", STANDING_FLAME_ID, STANDING_FLAME
		v1696, native, output, source, text_root, pins = self.fixture(root, rows)
		later_fixtures.write_sharded(text_root, "characterdata.txt", {
			"characterdata_5000.txt": [native_char], jupiter.CHARACTER_SHARD: [standing]})
		return v1696, native, output, source, text_root, pins

	# ================
	# god_pass
	#
	# One GOD import with both switches on, under the fixture's pins.
	# ================
	def god_pass(self, v1696, native, output, source, pins):
		with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins), mock.patch.dict(os.environ, ON):
			return god.add_monsters(v1696, native, output, source)

	# ================
	# test_temple_without_its_pairing_refuses
	# ================
	def test_temple_without_its_pairing_refuses(self):
		rows = [nest(1, "MOB_GOD_TOGUI_KIND", 63)]
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.fixture(Path(root), rows)
			with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins):
				with mock.patch.dict(os.environ, {"SRO_CAP110_TEMPLE": "on", "SRO_CAP110_MONSTERS": ""}):
					with self.assertRaisesRegex(ValueError, "SRO_CAP110_TEMPLE requires SRO_CAP110_MONSTERS"):
						god.add_monsters(v1696, native, output, source)
			self.assertFalse((text_root / god.POPULATION_FILE).exists())

	# ================
	# test_off_rebuild_reaps_owned_outputs
	# ================
	def test_off_rebuild_reaps_owned_outputs(self):
		rows = [nest(1, "MOB_GOD_TOGUI_KIND", 63)]
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.fixture(Path(root), rows)
			with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins):
				with mock.patch.dict(os.environ, ON):
					god.add_monsters(v1696, native, output, source)
				with mock.patch.dict(os.environ, OFF):
					self.assertEqual(god.add_monsters(v1696, native, output, source), {"enabled": False})
			# Switched off, the index lines go with the shards.
			self.assertNotIn(god.CHARACTER_SHARD, later_tables.Archive.tree(text_root).files("characterdata.txt"))
			self.assertNotIn(god.SKILL_SHARD, later_tables.Archive.tree(text_root).files("skilldata.txt"))
			for name in (god.CHARACTER_SHARD, god.SKILL_SHARD, god.POPULATION_FILE):
				self.assertFalse((text_root / name).exists())
			self.assertFalse((output / god.MARKER).exists())
			names = (text_root / "textdataname.txt").read_bytes().decode("utf-16")
			self.assertIn("UIO_OBJ_MOB_NATIVE", names)
			self.assertNotIn("MOB_GOD_TOGUI_KIND", names)
			effects_text = (text_root / "skilleffect.txt").read_bytes().decode("utf-16")
			self.assertIn("MOB_NATIVE", effects_text)
			self.assertNotIn("MOB_GOD_TOGUI_KIND", effects_text)

	# ================
	# test_on_joins_the_installed_rewards
	#
	# add_god is where the GOD layer is staged, so the rewards overlay is
	# written there too: the committed evidence joined to the items this
	# variant installs. With one degree-11 shield installed, the four
	# Shipwreck shield rules join and 48 wait.
	# ================
	def test_on_joins_the_installed_rewards(self):
		with tempfile.TemporaryDirectory() as root:
			native, output = Path(root) / "native", Path(root) / "output"
			pk2_fixture.native_client(native, {})
			text_root = pk2_fixture.variant_text(output)
			text_root.mkdir(parents=True)
			piece = ["0"] * 13
			piece[0], piece[1], piece[2], piece[9:13] = "1", "8", "ITEM_CH_SHIELD_11_SET_A_RARE", ["3", "1", "4", "1"]
			later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": [piece]})
			with mock.patch.dict(os.environ, ON), \
				mock.patch.object(god.later_world_import, "add_world", return_value={"enabled": True}):
				summary = god.add_god(native, output)
			self.assertEqual(summary["rewards"]["random"], 4)
			self.assertEqual(len(summary["rewards"]["waiting"]), 48)
			written = json.loads((text_root / god_rewards.REWARDS_FILE).read_text(encoding="utf-8"))
			self.assertEqual({rule["Monster"] for rule in written["Random"]},
				{f"MOB_GOD_GHOST_UNDINE_B{n}" for n in range(1, 5)})
			self.assertEqual(list(written["Groups"]), ["3000010"])

	# ================
	# test_off_rebuild_removes_the_rewards_file
	# ================
	def test_off_rebuild_removes_the_rewards_file(self):
		with tempfile.TemporaryDirectory() as root:
			native, output = Path(root) / "native", Path(root) / "output"
			pk2_fixture.native_client(native, {})
			text_root = pk2_fixture.variant_text(output)
			text_root.mkdir(parents=True)
			(text_root / god_rewards.REWARDS_FILE).write_text("{}", encoding="utf-8")
			with mock.patch.dict(os.environ, OFF):
				self.assertEqual(god.add_god(native, output), {"enabled": False})
			self.assertFalse((text_root / god_rewards.REWARDS_FILE).exists())

	# ================
	# test_npcs_stay_out
	#
	# The real export places the worlds' NPC attendants beside the
	# monsters: roster content that never reaches a population or the
	# shard.
	# ================
	def test_npcs_stay_out(self):
		rows = [nest(1, "MOB_GOD_TOGUI_KIND", 63),
			nest(2, "NPC_INS_TOGUI_01", 63)]
		extra = [later_row("NPC_INS_TOGUI_01", "UIO_OBJ_NPC_INS_TOGUI_01", 0)]
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.fixture(Path(root), rows, extra)
			with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins):
				with mock.patch.dict(os.environ, ON):
					summary = god.add_monsters(v1696, native, output, source)
			self.assertEqual(summary["npcRows"], 1)
			self.assertEqual(summary["areas"]["togui"]["nests"], 1)
			self.assertNotIn("NPC_INS_TOGUI_01", summary["characters"])
			shard = (text_root / god.CHARACTER_SHARD).read_bytes().decode("utf-16")
			self.assertNotIn("NPC_INS_TOGUI_01", shard)

	# ================
	# test_unadmitted_or_missing_claimed_kind_refuses
	# ================
	def test_unadmitted_or_missing_claimed_kind_refuses(self):
		rows = [nest(1, "MOB_GOD_TOGUI_KIND", 63), nest(2, "MOB_GOD_TOGUI_GHOST", 63)]
		with tempfile.TemporaryDirectory() as root:
			v1696, native, output, source, text_root, pins = self.fixture(Path(root), rows)
			with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins):
				with mock.patch.dict(os.environ, ON):
					with self.assertRaises(ValueError):
						god.add_monsters(v1696, native, output, source)

	# ================
	# test_trigger_summons_stage_with_the_entry_switch
	#
	# A kind only a trigger summons stands in no nest. With the entry
	# switch on it joins its world's family and its row is staged (the
	# server refuses the trigger file without it); off, it stays out.
	# ================
	def test_trigger_summons_stage_with_the_entry_switch(self):
		rows = [nest(1, "MOB_GOD_GHOST_KIND", 77)]
		summoned = later_row("MOB_GOD_GHOST_SUMMONED", "UIO_OBJ_MOB_GOD_GHOST_SUMMONED", 95)
		source = {"worlds": {"77": [{"actions": [
			{"kind": "NOTICE"}, {"kind": god.TRIGGER_SUMMON, "codeName": "MOB_GOD_GHOST_SUMMONED"}]}]}}
		for entry, staged in (("on", True), ("", False)):
			with self.subTest(entry=entry), tempfile.TemporaryDirectory() as root:
				base = Path(root)
				v1696, native, output, export, text_root, pins = self.fixture(base, rows, [summoned])
				trigger_source = base / "triggers.json"
				trigger_source.write_text(json.dumps(source), encoding="utf-8")
				with pin_file.stand_in_pins(pin_file.V1696.pin_file, pins), \
						mock.patch.object(god, "TRIGGER_SOURCE", trigger_source), \
						mock.patch.dict(os.environ, {**ON, god.ENTRY_FLAG: entry}):
					god.add_monsters(v1696, native, output, export)
				shard = (text_root / god.CHARACTER_SHARD).read_bytes().decode("utf-16")
				self.assertEqual("MOB_GOD_GHOST_SUMMONED" in shard, staged)
				self.assertIn("MOB_GOD_GHOST_KIND", shard)

	# ================
	# test_summoned_claims_read_the_shipped_triggers
	#
	# The shipped trigger evidence summons the Shipwreck's eight curse
	# ghosts, one per world 77-84; a trigger in a world outside the GOD
	# bands is refused.
	# ================
	def test_summoned_claims_read_the_shipped_triggers(self):
		self.assertEqual(god.summoned_claims(), {"wreck": {
			f"MOB_GOD_GHOST_CURSE_{tier}{step}" for tier in "AB" for step in "1234"}})
		stray = {"worlds": {"1": [{"actions": [{"kind": god.TRIGGER_SUMMON, "codeName": "MOB_X"}]}]}}
		with self.assertRaisesRegex(ValueError, "not a GOD world"):
			god.summoned_claims(stray)


# ================
# RegionNameMergeTest
#
# The GOD regions' names already ship. The pinned v1.696 client keeps
# textzonename.txt as an index of TextZoneName_<n>.txt shards whose rows
# carry a text id after the service cell, and every GOD region has one:
# Togui Village, Flame Mountain, Inside and Outside of the Shipwreck. The
# merge joins them by region id. The later client codes all 497 regions
# xxx, so the regioncode merge replaces no code (#4893).
# ================
class RegionNameMergeTest(unittest.TestCase):
	# ================
	# later_row
	#
	# One v1.696 zone-name row: service, text id, key, Korean, then the
	# translations, with English in its own cell.
	# ================
	def later_row(self, serial, key, english):
		return ["1", serial, key, "Korean", "0", "0", "0", "0", "0", english, "0", "0", "0",
			english, english, english, english]

	# ================
	# test_the_god_regions_take_their_names_from_the_zone_shards
	# ================
	def test_the_god_regions_take_their_names_from_the_zone_shards(self):
		native = {
			"regioncode.txt": utf16([["1", "31201", "xxx", "0"], ["1", "32786", "xxx", "0"]]),
			"textzonename.txt": utf16([["1", "NATIVE_ZONE"] + ["x"] * 9]),
		}
		later_tables = {
			**later_fixtures.sharded("textzonename.txt", {"TextZoneName_3000.txt": [
				self.later_row("2150", "31201", "Togui Village"),
				self.later_row("2606", "32786", "Flame Mountain"),
			]}),
			"regioncode.txt": utf16([["1", "31201", "xxx", "0"], ["1", "32786", "xxx", "0"]]),
		}
		merged, summary = god.merge_god_region_tables(native, later_tables, {31201, 32786})
		# The names take the native layout's English cell, the column
		# native_text_row writes (row 8), under each region's own id - not
		# the text id the later row carries after its service cell.
		zones = {row[1]: row for row in later.tables.table_rows(merged["textzonename.txt"]) if len(row) > 8}
		self.assertEqual(zones["31201"][8], "Togui Village")
		self.assertEqual(zones["32786"][8], "Flame Mountain")
		self.assertNotIn("2150", zones)
		self.assertNotIn("2606", zones)
		self.assertEqual(summary["zoneNames"], 2)
		# The later client's xxx placeholders replace no code and add no row.
		self.assertEqual(summary["regionCodes"], 0)
		self.assertEqual(merged["regioncode.txt"], native["regioncode.txt"])

	# ================
	# test_the_production_region_set_names_both_areas
	#
	# add_world merges exactly the regions SPEC.regions_of returns, so the
	# union over every GOD world is what the name merge sees. A Togui
	# world and a Shipwreck world carry distinct regions here; the name of
	# each must land, and a region no world names must not.
	# ================
	def test_the_production_region_set_names_both_areas(self):
		export = {"worlds": {str(world): {"Regions": [24929]} for world in god.ALL_WORLDS}}
		export["worlds"]["63"]["Regions"] = [31201]
		export["worlds"]["77"]["Regions"] = [26861]
		regions = god.SPEC.regions_of(export, False)
		union = sorted({region for world in god.ALL_WORLDS
			for region in export["worlds"][str(world)]["Regions"]})
		self.assertEqual(regions, union)
		self.assertEqual(regions, [24929, 26861, 31201])

		native = {
			"regioncode.txt": utf16([["1", "31201", "xxx", "0"], ["1", "26861", "xxx", "0"]]),
			"textzonename.txt": utf16([["1", "NATIVE_ZONE"] + ["x"] * 9]),
		}
		later_tables = {
			**later_fixtures.sharded("textzonename.txt", {"TextZoneName_3000.txt": [
				self.later_row("2150", "31201", "Togui Village"),
				self.later_row("2606", "26861", "Inside of the Shipwreck"),
			]}),
			"regioncode.txt": utf16([["1", "31201", "xxx", "0"], ["1", "26861", "xxx", "0"]]),
		}
		merged, summary = god.merge_god_region_tables(native, later_tables, regions)
		zones = {row[1]: row for row in later.tables.table_rows(merged["textzonename.txt"]) if len(row) > 8}
		self.assertEqual(zones["31201"][8], "Togui Village")
		self.assertEqual(zones["26861"][8], "Inside of the Shipwreck")
		self.assertNotIn("2150", zones)
		self.assertNotIn("2606", zones)
		self.assertNotIn("24929", zones)
		self.assertEqual(summary["zoneNames"], 2)
# FlameInteriorDataPassTest
#
# The Flame Mountain interior is the later clients' dungeon 18, region
# 0x8012. The GOD import's Data pass is what puts flame.dof and the
# files it references into the variant, and the dungeon catalogue
# publishes the region from that tree (#4890). The fixture feeds the
# v1.696 archive's own shapes - the DOF, a room BSR, its BMS, a
# material, a lightmap and an animation - through the real merge, so a
# file the pass filters out fails here rather than in the asset build.
# ================
class FlameInteriorDataPassTest(unittest.TestCase):
	INTERIOR = {
		"dungeon/property/flame/flame.dof": b"JMXVDOF 0101",
		"res/dun/property/flame/com/flame_lroom_door.bsr": b"JMXVBSR 0109",
		"prim/mesh/dun/property/flame/com/flame_lroom_door.bms": b"JMXVBMS 0110",
		"prim/mtrl/dun/property/flame/event/flame_block_obj01.ddj": b"JMXVDJD 0102",
		"prim/lightmap/dun/property/flame/com/flame_lroom_doorlightingmap.ddj": b"JMXVDJD 0102",
		"prim/ani/dun/property/flame/lroom/flame_lroom_mid.ban": b"JMXVBAN 0101",
	}
	FLAME_REGION = 32786
	NAV = "navmesh/ainavdata_32786.dat"

	def test_the_data_pass_copies_the_interior_and_enrols_it(self):
		from content import skytemple_import
		textdata = later.tables.TEXTDATA
		catalog = b'JMXV2DTI1001\r\n1\r\n00000 0x00000000 "ok" "native.ddj"\r\n'
		with tempfile.TemporaryDirectory() as temp:
			base = Path(temp)
			v1696, native, out = base / "v1696", base / "native", (base / "out").resolve()
			v1696.mkdir()
			(v1696 / "Map.pk2").write_bytes(pk2_fixture.archive_bytes({"tile2d.ifo": catalog, "object.ifo": catalog}))
			(v1696 / "Data.pk2").write_bytes(pk2_fixture.archive_bytes({**self.INTERIOR, self.NAV: b"JMXVNVM 0101"}))
			(v1696 / "Media.pk2").write_bytes(pk2_fixture.archive_bytes({
				textdata + "regioncode.txt": utf16([]), textdata + "textzonename.txt": utf16([])}))
			(v1696 / "Particles.pk2").write_bytes(pk2_fixture.archive_bytes({"system/noop.efp": b"JMXVEFF"}))
			# The region and zone tables the merge reads, plus the two tables
			# the switch-off reap of the monster pass edits.
			pk2_fixture.native_client(native, pk2_fixture.text_files(dict.fromkeys(
				("regioncode.txt", "textzonename.txt", "textdataname.txt", "skilleffect.txt"), utf16([]))))
			for name in ("tile2d.ifo", "object.ifo"):
				target = out / "Map_extracted" / name
				target.parent.mkdir(parents=True, exist_ok=True)
				target.write_bytes(catalog)
			mapinfo = out / "Data_extracted" / "navmesh" / "mapinfo.mfo"
			mapinfo.parent.mkdir(parents=True)
			mapinfo.write_bytes(b"JMXVMFO 1000" + bytes(12) + bytes(8192))

			# The particle walk is not this test's subject: the Data pass and
			# the enrolment are real, the effect closure is stood in for.
			def walk(*_args, **_kwargs):
				return {"files": [], "missingEffects": [], "missingFiles": [], "unparsedFiles": []}

			def monsters():
				(out / god.MARKER).write_text("{}", encoding="utf-8")
				return {"enabled": True}

			with mock.patch.object(skytemple_import, "copy_resource_closure", walk):
				with game_tree.variant_tree(native, out) as variant:
					result = later.merge_world(god.SPEC, variant, v1696, [self.FLAME_REGION], monsters)

			for file_path, raw in self.INTERIOR.items():
				self.assertEqual(pk2_fixture.read_variant(native, out, "Data/" + file_path), raw, file_path)
			self.assertTrue(pk2_fixture.laid(native, out, "Data/" + self.NAV))
			self.assertEqual(result["localRegions"], 1)
			self.assertEqual(result["dataFilesAdded"], len(self.INTERIOR))
			self.assertEqual(result["navmeshAdded"], 1)
			# The marker enrols them, so the switch off reaps them.
			enrolled = json.loads((out / god.MARKER).read_text(encoding="utf-8"))["regionMerge"]["files"]
			for file_path in [*self.INTERIOR, self.NAV]:
				self.assertIn("data/" + file_path, enrolled)

			# The GOD import again with its switch off reaps every byte it
			# staged, the interior's own files and nav data included (#4890).
			with mock.patch.dict(os.environ, {"SRO_CAP110_TEMPLE": "", "SRO_CAP110_MONSTERS": ""}):
				self.assertEqual(god.add_god(native, out, v1696), {"enabled": False})
			for file_path in [*self.INTERIOR, self.NAV]:
				self.assertFalse(pk2_fixture.laid(native, out, "Data/" + file_path), file_path)
			self.assertFalse((out / god.MARKER).exists())


if __name__ == "__main__":
	unittest.main()
