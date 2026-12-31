"""
===========================================================================

test_later_fortress_import.py - the later siege fortresses' engine and specs

later_fortress_import.py places a fortress the v1.150 client never placed
(Constantinople from v1.696; Bandit and Hotan from v1.188, #3886). These
tests pin what the engine owns beyond the Constantinople suite: the off
path puts native bytes back, the staff's standings come and go,
the v1.188 name rows read in the shared shape, the resource walk admits
only the gaps the variant already ships, the three specs never share
a band, a placement file or a marker, the Bandit fortress ships with no
switch (#3586), and a published world-map page joins its tables and
leaves them again.

===========================================================================
"""

import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
from content import later_tables
import dataclasses
import later_fixtures
import re
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from test_hunting2_import import archive_bytes
from test_skytemple_import import region_navmesh

from content import bandit_fortress_import as bandit
from content import constantinople_import as constantinople
from content import hotan_fortress_import as hotan
from content import later_fortress_gates as gates
from content import later_fortress_import as fortress
from content import later_fortress_ruins as ruins
from content import later_fortress_shop as shop
from content import later_fortress_upgrades as upgrades
from content import later_sectors
from content import alexandria_npcs as characters
from cap110 import cap110_monsters as monsters
from vsro import import_vsro_alexandria as tables
from core import game_tree

SPECS = (constantinople.SPEC, bandit.SPEC, hotan.SPEC)

# structureZones.mjs PORT_ONLY_OBJECT_STRING: the bundle only merges a
# placement file whose name this pattern takes.
BUNDLE_PLACEMENT_NAME = re.compile(r"^objectstring\.(?:[a-z0-9_]+\.)?portonly\.ifo$")


class SpecsTest(unittest.TestCase):
	"""
	================
	SpecsTest

	Two fortresses sharing a band, a placement file or a marker would
	overwrite each other's rows or reap each other on the off path.
	================
	"""

	def test_no_two_fortresses_share_an_owned_file(self):
		for field in ("flag", "marker", "character_shard", "portonly_ifo", "fortress_code", "world"):
			values = [getattr(spec, field) for spec in SPECS]
			self.assertEqual(len(values), len(set(values)), field)

	def test_every_placement_file_is_one_the_bundle_merges(self):
		for spec in SPECS:
			self.assertRegex(spec.portonly_ifo, BUNDLE_PLACEMENT_NAME)

	def test_bands_are_the_ones_the_headers_state(self):
		self.assertEqual(bandit.CHARACTER_SHARD, "characterdata_290000.txt")
		self.assertEqual(hotan.CHARACTER_SHARD, "characterdata_300000.txt")

	def test_each_fortress_stages_its_own_staff(self):
		# The Bandit fortress shares Jangan's official (v1.188 stands one);
		# Hotan's and Constantinople's officials are their own (#5340).
		# No staff code is staged twice.
		self.assertNotIn("NPC_CH_FORTRESS_OFFICIAL", bandit.SPEC.staff_codes)
		self.assertIn("NPC_KT_FORTRESS_OFFICIAL", hotan.SPEC.staff_codes)
		self.assertIn("NPC_EU_FORTRESS_OFFICIAL", constantinople.SPEC.staff_codes)
		codes = [code for spec in SPECS for code in spec.staff_codes]
		self.assertEqual(len(codes), len(set(codes)))
		self.assertTrue(all("FORTRESS_" in code or "GATE_PULLEY_" in code for code in codes))

	def test_the_later_fortresses_open_their_own_gates(self):
		# Gates the holder cannot open and a siege world nobody enters
		# are no fortress: each stages its pulleys and all its teleports.
		for spec, pulleys, count in ((bandit.SPEC, 2, 8), (hotan.SPEC, 3, 10)):
			self.assertEqual(sum("GATE_PULLEY_" in code for code in spec.staff_codes), pulleys)
			self.assertEqual(len(set(spec.gate_codes)), count)
			for kind in ("CHARGE", "GLORY", "REVIVAL"):
				self.assertEqual(sum(kind in code for code in spec.gate_codes), 1, kind)
		codes = [code for spec in SPECS for code in spec.gate_codes]
		self.assertEqual(len(codes), len(set(codes)))

	def test_model_fallbacks_name_backslash_paths(self):
		for spec in (bandit.SPEC, hotan.SPEC):
			for authored, shipped in spec.model_fallbacks:
				self.assertNotEqual(authored, shipped)
				for path in (authored, shipped):
					self.assertTrue(path.endswith(".bsr"), path)
					self.assertNotRegex(path, r"[\x00-\x1f]")
					self.assertIn("\\", path)

	def test_the_flagged_fortress_is_off_unless_on(self):
		self.assertFalse(fortress.enabled(hotan.SPEC, {}))
		self.assertFalse(fortress.enabled(hotan.SPEC, {hotan.SPEC.flag: "off"}))
		self.assertTrue(fortress.enabled(hotan.SPEC, {hotan.SPEC.flag: "on"}))

	def test_the_bandit_fortress_is_off_unless_on(self):
		# Its own switch again since #5322, off by default; a shard that
		# still sets the old "off" keeps it off.
		self.assertEqual(bandit.SPEC.flag, "SRO_FORT_BIJEOKDAN")
		self.assertFalse(fortress.enabled(bandit.SPEC, {}))
		self.assertFalse(fortress.enabled(bandit.SPEC, {"SRO_FORT_BIJEOKDAN": "off"}))
		self.assertTrue(fortress.enabled(bandit.SPEC, {"SRO_FORT_BIJEOKDAN": "on"}))

	def test_a_missing_client_folder_stops_the_on_path(self):
		with self.assertRaises(SystemExit):
			bandit.vsro_root({})
		with self.assertRaises(SystemExit):
			hotan.vsro_root({})


class EngineTest(unittest.TestCase):
	"""
	================
	EngineTest
	================
	"""

	def test_resource_key_is_the_archive_index_name(self):
		self.assertEqual(fortress.resource_key(r"Bldg\guild\hotang\big_gate_ht.bsr"),
			"res/bldg/guild/hotang/big_gate_ht.bsr")

	def test_vsro_name_rows_carry_english_in_the_shared_column(self):
		def table(*rows):
			return b"\xff\xfe" + "".join("\t".join(row) + "\r\n" for row in rows).encode("utf-16-le")

		# VSRO's shape: textdataname.txt indexes the three name files,
		# one of them textdata_object.txt, which the reader also names.
		row = ["1", "SN_FORTRESS_HOTAN", "kr", "", "tw", "cn", "de", "jp", "Hotan Fortress", "vn"]
		short = ["1", "SN_SHORT", "kr"]
		blank = ["1", "", "kr", "", "", "", "", "", "Nameless", ""]
		# A name whose cell holds a line separator, as VSRO's Tausert does,
		# last in its file: the record stays one and the cell keeps it.
		wrapped = [["1", "SN_SKILL_FORT_BUFF", "kr", "", "tw", "cn", "de", "jp", "Fortress\u2028 Buff", "vn"]]
		texts = {
			"textdataname.txt": table(["TextData_Equip&Skill.txt"], ["TextData_Object.txt"], ["TextData_New.txt"]),
			"textdata_object.txt": table(row, short, blank),
			"textdata_equip&skill.txt": table(*wrapped),
			"textdata_new.txt": table(),
		}
		rows = fortress.vsro_object_texts(later_tables.Archive.of(texts))
		self.assertEqual(rows, [["1", "SN_FORTRESS_HOTAN", "kr", "", "", "", "", "", "Hotan Fortress", ""],
			["1", "SN_SKILL_FORT_BUFF", "kr", "", "", "", "", "", "Fortress\u2028 Buff", ""]])

	def test_staff_standings_take_the_native_id(self):
		spec = dataclasses.replace(hotan.SPEC, staff_codes=("NPC_KT_FORTRESS_OFFICIAL",))
		npcpos = [["9001", "24199", "154.38", "151.53", "811.03998"], ["9002", "1", "0", "0", "0"]]
		rows = fortress.staff_standings(spec, npcpos, {"NPC_KT_FORTRESS_OFFICIAL": "9001"},
			{"NPC_KT_FORTRESS_OFFICIAL": "22456"})
		self.assertEqual(rows, [["22456", "24199", "154.38", "151.53", "811.03998"]])
		with self.assertRaisesRegex(ValueError, "never places"):
			fortress.staff_standings(spec, npcpos[1:], {"NPC_KT_FORTRESS_OFFICIAL": "9001"},
				{"NPC_KT_FORTRESS_OFFICIAL": "22456"})
		with self.assertRaisesRegex(ValueError, "missing"):
			fortress.staff_standings(spec, npcpos, {}, {"NPC_KT_FORTRESS_OFFICIAL": "22456"})

	def test_the_off_path_reaps_the_official_and_the_fortress(self):
		kept = ["1", "100", "1.0", "2.0", "3.0"]
		staged = ["22456", "24199", "154.38", "151.53", "811.03998"]
		placement = fortress.placement_path(hotan.SPEC)
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp) as variant:
			variant.write(text("npcpos.txt"), monsters.encode_rows([kept, staged]))
			variant.write(text("siegefortress.txt"), monsters.encode_rows(
				[["1", "1", "FORTRESS_JANGAN"], ["1", "3", "FORTRESS_HOTAN"]]))
			variant.write(text(hotan.CHARACTER_SHARD), b"rows")
			variant.write(text("characterdata.txt"), monsters.encode_rows([["characterdata_5000.txt"], [hotan.CHARACTER_SHARD]]))
			variant.write(placement, b"JMXVOBJI1000\n0\n")
			prior = {"fortressRow": True, "npcStandings": [staged], "files": []}
			self.assertEqual(fortress.remove_owned(hotan.SPEC, variant, prior), {"enabled": False})
			self.assertEqual(tables.table_rows(variant.read(text("npcpos.txt"))), [kept])
			self.assertEqual([row[2] for row in tables.table_rows(variant.read(text("siegefortress.txt")))],
				["FORTRESS_JANGAN"])
			self.assertFalse(variant.exists(text(hotan.CHARACTER_SHARD)))
			# The index line goes with the shard: a listed but missing shard stops every read.
			self.assertEqual(tables.table_rows(variant.read(text("characterdata.txt"))), [["characterdata_5000.txt"]])
			self.assertFalse(variant.exists(placement))


class InterruptedRunTest(unittest.TestCase):
	"""
	================
	InterruptedRunTest

	A run that stops after its staff stood used to leave them behind:
	its marker did not name them, and the next run took them for the
	world's own.
	================
	"""

	def test_a_run_that_stops_part_way_owns_its_staff(self):
		spec = dataclasses.replace(hotan.SPEC, staff_codes=("NPC_KT_FORTRESS_OFFICIAL",))
		own, staff = ["1", "100", "1.0", "2.0", "3.0"], ["22456", "24199", "154.38", "151.53", "811.03998"]
		source = {"later": {"NPC_KT_FORTRESS_OFFICIAL": ["1", "9001"]}, "laterNpcpos": [["9001"] + staff[1:]],
			"zones": [], "needed": [], "fortressRow": ["1", "3"], "regions": set(), "gates": {}, "fieldGateRegions": [],
			"pageRows": []}
		row = ["1", "22456", "NPC_KT_FORTRESS_OFFICIAL"]
		native = {text("npcpos.txt"): monsters.encode_rows([own])}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, native) as variant, \
				mock.patch.object(fortress.monsters, "tree_characters", return_value=[row]):
			standings = fortress.staff_owned(spec, variant, source, {})
			fortress.write_provisional(spec, variant, {}, source, [], standings)
			fortress.stage_staff(variant, standings)
			marker = json.loads((variant.root / spec.marker).read_text(encoding="utf-8"))
			self.assertEqual(fortress.staff_owned(spec, variant, source, marker), [staff])
			fortress.stage_staff(variant, standings)
			self.assertEqual(tables.table_rows(variant.read(text("npcpos.txt"))), [own, staff])
			variant.write(text("characterdata.txt"), monsters.encode_rows([["characterdata_5000.txt"]]))
			fortress.remove_owned(spec, variant, marker)
			self.assertEqual(tables.table_rows(variant.read(text("npcpos.txt"))), [own])


class UpgradesTest(unittest.TestCase):
	"""
	================
	UpgradesTest

	A zone names its structure's first level; the table leads to the rest.
	A structure v1.150 ships keeps its native rows, a level nobody ships
	is left out, and the off path takes exactly the imported ones.
	================
	"""

	GATE = "STRUCTURE_BIG_GATE_HT_0"
	NATIVE = ["1", "STRUCTURE_GUARD_TOWER_01", "STRUCTURE_GUARD_TOWER_01", "STRUCTURE_GUARD_TOWER_02", "xxx"]

	def test_the_levels_join_and_leave(self):
		rows = [["1", self.GATE + str(level), self.GATE + "1", self.GATE + str(level + 1), "xxx"] for level in range(1, 5)]
		table = text("siegestructupgradedata.txt")
		read = later_tables.Archive.of({"siegestructupgradedata.txt": monsters.encode_rows(rows + [self.NATIVE])})
		later = {self.GATE + str(level) for level in range(1, 5)} | {"STRUCTURE_GUARD_TOWER_01"}
		levels = upgrades.upgrade_levels(read, [self.GATE + "1", "STRUCTURE_GUARD_TOWER_01"], later)
		self.assertEqual(sorted(levels), sorted(later))
		imported = {code for code in later if code.startswith(self.GATE)}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, {table: monsters.encode_rows([self.NATIVE])}) as variant:
			for _ in range(2):
				self.assertEqual(upgrades.stage_upgrades(variant, levels, imported), 4)
			self.assertEqual(tables.table_rows(variant.read(table)), [self.NATIVE] + rows)
			upgrades.remove_upgrades(variant, imported)
			self.assertEqual(tables.table_rows(variant.read(table)), [self.NATIVE])


class ShopTest(unittest.TestCase):
	"""
	================
	ShopTest

	Hotan's and the Bandits' assistants and Hotan's clerk open the stores
	v1.150 left empty, with the ids it left free. An assistant sells what
	v1.188 lists for it, the clerk what Jangan's sells.
	================
	"""

	PARAMS = ["-1", "xxx"] * 4
	STORES = {"STORE_CH_OFFICIAL": 828, "STORE_KT_OFFICIAL": 830, "STORE_JA_BATTLEAIDE": 833, "STORE_HT_BATTLEAIDE": 835, "STORE_BJ_BATTLEAIDE": 838}
	# The two stores v1.150 opens: keeper, group id, tab group id, tab id, goods.
	OPEN = {
		"STORE_CH_OFFICIAL": ("NPC_CH_FORTRESS_OFFICIAL", "839", "910", "2059", "PACKAGE_HAMMER"),
		"STORE_JA_BATTLEAIDE": ("NPC_CH_FORTRESS_BATTLEAIDE1", "844", "915", "2064", "PACKAGE_SPEAR"),
	}

	def opened(self, code, keeper, group, tabs, tab, package):
		return {
			"refshopgroup.txt": [["1", "11", group, f"GROUP_{code}", keeper] + self.PARAMS],
			"refmappingshopgroup.txt": [["1", "11", f"GROUP_{code}", code]],
			"refmappingshopwithtab.txt": [["1", "11", code, f"{code}_GROUP1"]],
			"refshoptabgroup.txt": [["1", "11", tabs, f"{code}_GROUP1", "SN_STORE_GROUP1"]],
			"refshoptab.txt": [["1", "11", tab, f"{code}_TAB1", f"{code}_GROUP1", "SN_TAB"]],
			"refshopgoods.txt": [["1", "11", f"{code}_TAB1", package, "0"] + self.PARAMS],
		}

	def shipped(self):
		files = {
			"refshop.txt": [["1", "11", str(number), code] + self.PARAMS for code, number in self.STORES.items()],
			"refpackageitem.txt": [["1", "11", str(20605 + number), f"PACKAGE_{name}"] for number, name in enumerate(("HAMMER", "SPEAR", "DAGGER"))],
		}
		for code, row in self.OPEN.items():
			for name, rows in self.opened(code, *row).items():
				files.setdefault(name, []).extend(rows)
		return files

	def source(self, package):
		return later_tables.Archive.of({"refshopgoods.txt": monsters.encode_rows(
			[["1", "15", f"STORE_{letters}_TAB1", package, "0"] + self.PARAMS for letters in ("HT_BATTLEAIDE", "BJ_BATTLEAIDE", "KT_OFFICIAL")])})

	def test_each_keeper_opens_its_own_store_and_closes_it_again(self):
		native = self.shipped()
		wanted = {
			hotan.SPEC: {"STORE_KT_OFFICIAL": ("NPC_KT_FORTRESS_OFFICIAL", "841", "912", "2061", "PACKAGE_HAMMER"),
				"STORE_HT_BATTLEAIDE": ("NPC_KT_FORTRESS_BATTLEAIDE", "846", "917", "2066", "PACKAGE_DAGGER")},
			bandit.SPEC: {"STORE_BJ_BATTLEAIDE": ("NPC_CH_FORTRESS_BATTLEAIDE2", "849", "920", "2069", "PACKAGE_DAGGER")},
		}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, {text(name): monsters.encode_rows(rows) for name, rows in native.items()}) as variant:
			for spec, stores in wanted.items():
				for _ in range(2):
					self.assertEqual(shop.stage_shop(spec, variant, self.source("PACKAGE_DAGGER")), len(stores))
				opened = [self.opened(code, *row) for code, row in stores.items()]
				for name in opened[0]:
					added = [row for row in tables.table_rows(variant.read(text(name))) if row not in native[name]]
					self.assertEqual(added, [row for store in opened for row in store[name]], name)
				shop.remove_shop(spec, variant, True)
				for name, rows in native.items():
					self.assertEqual(tables.table_rows(variant.read(text(name))), rows, name)

	def test_a_package_v150_lacks_is_refused(self):
		files = {text(name): monsters.encode_rows(rows) for name, rows in self.shipped().items()}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, files) as variant:
			with self.assertRaisesRegex(ValueError, "PACKAGE_UNKNOWN"):
				shop.stage_shop(hotan.SPEC, variant, self.source("PACKAGE_UNKNOWN"))


class RuinsTest(unittest.TestCase):
	"""
	================
	RuinsTest

	A structure v1.150 does not list gets its damaged and destroyed looks
	from the source, in either client's layout, and loses them again.
	================
	"""

	# v1.150's file: a comment with a bare line feed, blank rows, two blocks.
	NATIVE = ("\ufeff//step\talways=0\nupgrade=2\t\r\n#TARGET\tGATE_JA\t\r\n#BSR\t2\tres\\ja.bsr\t\r\n\t\t\r\n"
		"#TARGET\tGATE_BJ\t\r\n#SOUND\t2\tSND_STRUCT1\t1\t\r\n").encode("utf-16-le")
	BY_TARGET = ("\ufeff#TARGET\tGATE_HT\t\t\r\n#BSR\t2\tres\\ht_destroy.bsr\t\r\n\t\r\n#SOUND\t2\tSND_STRUCT2\t1\r\n"
		"#EFFECT\t1\tmap\\fire.efp\t27\t39\t0\t0\t1\t0\t\r\n#TARGET\tGATE_BJ\r\n#SOUND\t2\tSND_LATER\t1\r\n").encode("utf-16-le")
	BY_ROW = ("\ufeffGATE_HT\t#BSR\t2\tres\\ht_destroy.bsr\r\nGATE_HT\t#SOUND\t2\tSND_STRUCT2\t1\r\n"
		"GATE_HT\t#EFFECT\t1\tmap\\fire.efp\t27\t39\t0\t0\t1\t0\r\nGATE_BJ\t#SOUND\t2\tSND_LATER\t1\r\n").encode("utf-16-le")

	def test_the_ruins_join_and_leave(self):
		path, codes = text(ruins.RUIN_TABLE), ["GATE_BJ", "GATE_HT"]
		for source in (self.BY_TARGET, self.BY_ROW):
			with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, {path: self.NATIVE}) as variant:
				read = later_tables.Archive.of({ruins.RUIN_TABLE: source})
				for _ in range(2):
					self.assertEqual(ruins.stage_ruins(variant, read, codes),
						{("Data", "res\\ht_destroy.bsr"), ("Particles", "map\\fire.efp")})
				found = ruins.blocks(variant.read(path).decode("utf-16-le"))
				self.assertEqual([row[:3] for row in found["GATE_HT"]],
					[["#BSR", "2", "res\\ht_destroy.bsr"], ["#SOUND", "2", "SND_STRUCT2"], ["#EFFECT", "1", "map\\fire.efp"]])
				self.assertEqual(found["GATE_BJ"], [["#SOUND", "2", "SND_STRUCT1", "1", ""]])
				ruins.remove_ruins(variant, codes)
				self.assertEqual(variant.read(path), self.NATIVE)


class NativeIdsTest(unittest.TestCase):
	"""
	================
	NativeIdsTest

	A v1.188 id names another row in v1.150: the structures' skills and
	the fortress's summon list move onto the shipped ids by codename
	(#5320).
	================
	"""

	def test_the_bandit_stone_casts_the_native_stone_aura(self):
		# v1.188's stone aura is 30252; v1.150's 30252 is a pet buff.
		stone = [str(index) for index in range(characters.NATIVE_CHARACTER_COLUMNS)]
		skills = ["30252"] + ["0"] * (characters.DEFAULT_SKILL_COUNT - 1)
		stone[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] = skills
		refs = {"STRUCTURE_FORT_STONE_BJ_01": stone}
		native = [["1", "25042", "x", "SKILL_FORT_STRUCTURE_FORT_STONE_01"],
			["1", "30252", "x", "SKILL_MALL_PET_SKILL_COLD_136"]]
		fortress.native_skill_ids(bandit.SPEC, refs, {30252: "SKILL_FORT_STRUCTURE_FORT_STONE_01"}, native)
		self.assertEqual(fortress.default_skills(stone), ["25042"] + ["0"] * (characters.DEFAULT_SKILL_COUNT - 1))
		with self.assertRaisesRegex(ValueError, "SKILL_ONLY_LATER"):
			stone[characters.NATIVE_DEFAULT_SKILL_AT] = "99"
			fortress.native_skill_ids(bandit.SPEC, refs, {99: "SKILL_ONLY_LATER"}, native)

	def test_summon_rows_take_the_shipped_ids_of_their_fortress(self):
		guard = [["1", "1", "19210"], ["1", "6", "19210"], ["0", "6", "19211"], ["1", "3", "19212"]]
		rows = fortress.summon_rows(bandit.SPEC, guard, "6", {"19210": "COS_GUARD_CH_SPEAR_01_001"},
			{"COS_GUARD_CH_SPEAR_01_001": "19235"})
		self.assertEqual(rows, [["1", "6", "19235"]])
		with self.assertRaisesRegex(ValueError, "19210"):
			fortress.summon_rows(bandit.SPEC, guard, "6", {}, {})

	def test_summons_join_the_table_and_leave_it(self):
		jangan = ["1", "1", "19375"]
		source_table = monsters.encode_rows([["1", "1", "100"], ["1", "6", "100"], ["1", "6", "101"]])
		read = later_tables.Archive.of({"siegefortressguard.txt": source_table})
		source = {"fortressRow": ["1", "6", "FORTRESS_BIJEOKDAN"],
			"later": {"MOB_FW_WHITETIGER_001": ["1", "100"], "COS_GUARD_CH_BOW_01_001": ["1", "101"]}}
		shipped = [["1", "19400", "MOB_FW_WHITETIGER_001"], ["1", "19240", "COS_GUARD_CH_BOW_01_001"]]
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp) as variant:
			variant.write(text("siegefortressguard.txt"), monsters.encode_rows([jangan]))
			# A rerun replaces the fortress's rows rather than adding twice.
			for _ in range(2):
				owned = fortress.stage_summons(bandit.SPEC, variant, read, source, shipped)
			self.assertEqual(owned, 6)
			self.assertEqual(tables.table_rows(variant.read(text("siegefortressguard.txt"))),
				[jangan, ["1", "6", "19400"], ["1", "6", "19240"]])
			fortress.remove_owned(bandit.SPEC, variant, {"summonFortress": owned, "files": []})
			self.assertEqual(tables.table_rows(variant.read(text("siegefortressguard.txt"))), [jangan])

	def test_a_source_with_no_summon_table_adds_none(self):
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp) as variant:
			self.assertIsNone(fortress.stage_summons(bandit.SPEC, variant, later_tables.Archive.of({}),
				{"fortressRow": ["1", "6"], "later": {}}, []))

	def test_forge_rows_take_the_shipped_ids_and_skip_what_v150_lacks(self):
		# v1.188's Bandit list: a barricade and the scroll v1.150 lacks;
		# Jangan's row is another fortress's.
		forge = [["1", "6", "10591", "6667", "122", "7"], ["1", "6", "24997", "1203834", "5472", "1320"],
			["1", "1", "10588", "1500000", "6819", "450"], ["0", "6", "10588", "1", "1", "1"]]
		later = {"10591": "ITEM_FORT_MANUAL_BARRICADE", "24997": "ITEM_FORT_SCROLL_HYEONGCHEON",
			"10588": "ITEM_FORT_TABLET_HANGA_GOLD"}
		native = {"ITEM_FORT_MANUAL_BARRICADE": "19231", "ITEM_FORT_TABLET_HANGA_GOLD": "19228"}
		rows, skipped = fortress.forge_rows(bandit.SPEC, forge, "6", later, native)
		self.assertEqual(rows, [["1", "6", "19231", "6667", "122", "7"]])
		self.assertEqual(skipped, ["ITEM_FORT_SCROLL_HYEONGCHEON"])
		# Hotan's list drops TAESE the same way.
		rows, skipped = fortress.forge_rows(hotan.SPEC, [["1", "3", "25000", "1", "1", "1"]], "3",
			{"25000": "ITEM_FORT_SCROLL_TAESE"}, native)
		self.assertEqual((rows, skipped), ([], ["ITEM_FORT_SCROLL_TAESE"]))
		with self.assertRaisesRegex(ValueError, "10591"):
			fortress.forge_rows(bandit.SPEC, forge, "6", {}, native)

	def test_forge_rows_join_the_table_and_leave_it(self):
		jangan = ["1", "1", "19228", "1500000", "6819", "450"]
		read = later_tables.Archive.of({
			"siegefortressitemforge.txt": monsters.encode_rows([["1", "1", "10588", "1", "1", "1"],
				["1", "6", "10591", "6667", "122", "7"], ["1", "6", "24997", "1203834", "5472", "1320"]]),
			"itemdata.txt": monsters.encode_rows([["1", "10588", "ITEM_FORT_TABLET_HANGA_GOLD"],
				["1", "10591", "ITEM_FORT_MANUAL_BARRICADE"], ["1", "24997", "ITEM_FORT_SCROLL_HYEONGCHEON"]])})
		source = {"fortressRow": ["1", "6", "FORTRESS_BIJEOKDAN"]}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp) as variant:
			variant.write(text("siegefortressitemforge.txt"), monsters.encode_rows([jangan]))
			variant.write(text("itemdata.txt"), monsters.encode_rows([["1", "19228", "ITEM_FORT_TABLET_HANGA_GOLD"],
				["1", "19231", "ITEM_FORT_MANUAL_BARRICADE"]]))
			# A rerun replaces the fortress's rows rather than adding twice.
			for _ in range(2):
				owned, skipped = fortress.stage_forge(bandit.SPEC, variant, read, source)
			self.assertEqual((owned, skipped), (6, ["ITEM_FORT_SCROLL_HYEONGCHEON"]))
			self.assertEqual(tables.table_rows(variant.read(text("siegefortressitemforge.txt"))),
				[jangan, ["1", "6", "19231", "6667", "122", "7"]])
			fortress.remove_owned(bandit.SPEC, variant, {"forgeFortress": owned, "files": []})
			self.assertEqual(tables.table_rows(variant.read(text("siegefortressitemforge.txt"))), [jangan])

	def test_a_source_with_no_forge_table_adds_none(self):
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp) as variant:
			self.assertEqual(fortress.stage_forge(bandit.SPEC, variant, later_tables.Archive.of({}),
				{"fortressRow": ["1", "6"]}), (None, []))


# ================
# text
#
# The game path of one textdata table.
# ================
def text(name):
	return pk2_fixture.text_path(name)


# ================
# scratch_variant
#
# A variant over a native client of files ({game path: bytes}) under
# folder; closed by its with block.
# ================
def scratch_variant(folder, files=None):
	native = pk2_fixture.native_client(Path(folder) / "client" / "native", files or {})
	return game_tree.variant_tree(native, Path(folder) / "out")


def vsro_mapinfo_row(page, image, world):
	return [page, "1", "fortress map", image, "1024", "1024", "964", "1024", "964", "1024",
		"77", "71", "81", "67", "48", "0", "48", "-48", world, "SN_FORTRESS_X", "0", "xxx", ""]


def vsro_localinfo_row(pin, kind, icon, destination, page):
	return ["1", pin, kind, icon, "nation", "fortress", "page name", destination, page,
		"162", "93", "28", "16", "20", "32", "0", "0", "0", "0", "0", "1", "xxx"]


class MapPageTest(unittest.TestCase):
	"""
	================
	MapPageTest

	The world-map page a fortress publishes (#3586): the source page
	row trimmed to the native width, its icon rows converted without
	the source's service column, and the art those rows draw.
	================
	"""

	def read(self, pages, pins):
		sources = {
			"worldmap_mapinfo.txt": monsters.encode_rows(pages),
			"worldmap_localinfo.txt": monsters.encode_rows(pins),
			"textdataname.txt": monsters.encode_rows([]),
			"textdata_object.txt": monsters.encode_rows(
				[["1", "SN_ZONE_14075", "kr", "0", "0", "0", "0", "0", "Fortress Heart", "0"]]),
		}
		return later_tables.Archive.of(sources)

	def page_sources(self):
		pages = [vsro_mapinfo_row("1001", r"interface\worldmap\map\map_fort_jangan.ddj", "INS_FORT_JA"),
			vsro_mapinfo_row("1002", r"interface\worldmap\map\map_fort_bijuckdan.ddj", "INS_FORT_BJ"),
			["1002"]]
		pins = [vsro_localinfo_row("91006", "2", r"interface\worldmap\map\fort_worldmap.ddj", "1001", "0"),
			vsro_localinfo_row("91009", "2", r"interface\worldmap\map\fort_small_worldmap.ddj", "1002", "0"),
			vsro_localinfo_row("95017", "2", r"icon\npc\fortress_manager.ddj", "0", "1002"),
			vsro_localinfo_row("95028", "2", r"icon\npc\fortress_manager.ddj", "0", "1003"),
			vsro_localinfo_row("14075", "1", "SN_ZONE_14075", "0", "1002"),
			vsro_localinfo_row("14086", "1", "SN_ZONE_14086", "0", "1002"),
			vsro_localinfo_row("99999", "3", "", "1002", "0"),
			["0"] + vsro_localinfo_row("95018", "2", r"icon\npc\fortress_battleaide.ddj", "0", "1002")[1:]]
		return pages, pins

	def test_the_page_and_its_icons_convert(self):
		pages, pins = fortress.map_page_rows(bandit.SPEC, self.read(*self.page_sources()))
		self.assertEqual([row[0] for row in pages], ["1002"])
		self.assertEqual(len(pages[0]), 19)
		self.assertEqual(pages[0][18], "INS_FORT_BJ")
		self.assertEqual([row[0] for row in pins], ["91009", "95017", "14075"])
		self.assertEqual(fortress.label_symbols(pins), {"SN_ZONE_14075"})
		for row in pins:
			self.assertEqual(len(row), 20)
		self.assertEqual(pins[0][1], "2")

	def test_a_spec_without_a_page_publishes_nothing(self):
		spec = dataclasses.replace(hotan.SPEC, map_page=None)
		self.assertEqual(fortress.map_page_rows(spec, self.read([], [])), ([], []))

	def test_a_page_the_source_lacks_is_refused(self):
		with self.assertRaisesRegex(ValueError, "worldmap_mapinfo"):
			fortress.map_page_rows(bandit.SPEC, self.read([], []))
		pages, pins = self.page_sources()
		with self.assertRaisesRegex(ValueError, "worldmap_localinfo"):
			fortress.map_page_rows(bandit.SPEC, self.read(pages, pins[:1]))

	def test_the_art_is_the_picture_the_icons_and_the_crest(self):
		pages, pins = fortress.map_page_rows(bandit.SPEC, self.read(*self.page_sources()))
		siege = ["1", "6", "FORTRESS_BIJEOKDAN", "kr", "SN_FORTRESS_BIJEOKDAN", "GATE_CH",
			"1", "200", "15", "20", "96", "500000", r"etc\fort_bijeokdan.ddj", "NPC_CH_FORTRESS_OFFICIAL"]
		self.assertEqual(fortress.map_art_paths(pages, pins, siege), [
			"icon/etc/fort_bijeokdan.ddj", "icon/npc/fortress_manager.ddj",
			"interface/worldmap/map/fort_small_worldmap.ddj",
			"interface/worldmap/map/map_fort_bijuckdan.ddj"])

	def test_the_off_path_reaps_the_page_and_its_icons(self):
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp) as variant:
			variant.write(text("worldmap_mapinfo.txt"), monsters.encode_rows([["1001", "1"], ["1002", "1"]]))
			variant.write(text("worldmap_localinfo.txt"), monsters.encode_rows([["91006", "2"], ["91009", "2"]]))
			prior = {"mapPageIds": [1002], "localInfoIds": [91009], "files": []}
			fortress.remove_owned(hotan.SPEC, variant, prior)
			self.assertEqual([row[0] for row in tables.table_rows(variant.read(text("worldmap_mapinfo.txt")))], ["1001"])
			self.assertEqual([row[0] for row in tables.table_rows(variant.read(text("worldmap_localinfo.txt")))], ["91006"])


# The region a field gate stands in, one inside the fortress, and the
# height both gates are authored at.
FIELD_REGION, INNER_REGION, GATE_HEIGHT = 24710, 14661, 80


def gate_row(identity, code, building, world="1"):
	region = FIELD_REGION if world == "1" else INNER_REGION
	return ["1", identity, code, building, "SN_" + code, str(region), "30", str(GATE_HEIGHT), "50", "100", "0", "0", world]


def building_row(identity, code):
	row = ["0"] * 58
	row[0], row[1], row[2], row[5] = "1", identity, code, "SN_" + code
	row[41] = str(INNER_REGION if code.endswith("INNER") else FIELD_REGION)
	row[43:46] = "30", str(GATE_HEIGHT), "50"
	return row


# A region navmesh whose ground is flat at height.
def flat_navmesh(height):
	corners = later_sectors.NVM_GROUND_CORNERS ** 2
	return (later_sectors.NVM_SIGNATURE + b"\0\0" + later_sectors.NVM_GROUND.pack(*[height] * corners)
		+ bytes(later_sectors.NVM_SURFACE_BYTES))


def link_row(near, far):
	return ["1", near, far] + ["0", "1", "0"] + ["0"] * 15


def banner_row(fortress_code):
	return ["1", "res\\flag.bsr", "70", "59", "1", "2", "3", "0", "0", "0", fortress_code, "// wall"]


class GatesTest(unittest.TestCase):
	"""
	================
	GatesTest

	The teleports and crest banners a later fortress brings: they join
	the variant's own rows, twice is once, and the off path takes out
	exactly them.
	================
	"""

	SPEC = dataclasses.replace(hotan.SPEC, gate_codes=("GATE_FIELD", "GATE_INNER"))

	def setUp(self):
		texts = [["1", "SN_" + code] + [""] * 9 for code in ("GATE_FIELD", "GATE_INNER", "STORE_FIELD", "STORE_INNER")]
		self.native = {
			"teleportdata.txt": [gate_row("5", "GATE_TOWN", "2096"), gate_row("353", "GATE_OTHER", "0")],
			"teleportbuilding.txt": [building_row("2096", "STORE_TOWN")],
			"teleportlink.txt": [link_row("5", "353")],
			"textdataname.txt": texts,
			"force_addobject.txt": [banner_row("FORTRESS_JANGAN")],
		}
		# The town gate has another id in the later client.
		self.source = later_tables.Archive.of({name: monsters.encode_rows(rows) for name, rows in {
			"teleportdata.txt": [gate_row("7", "GATE_TOWN", "2096"), gate_row("150", "GATE_FIELD", "24286"),
				gate_row("153", "GATE_INNER", "24289", "4"), gate_row("9", "GATE_UNRELATED", "0")],
			"teleportbuilding.txt": [building_row("24286", "STORE_FIELD"), building_row("24289", "STORE_INNER")],
			"teleportlink.txt": [link_row("150", "153"), link_row("153", "150"), link_row("153", "7"), link_row("7", "9")],
			"textdata_object.txt": [],
			"force_addobject.txt": [banner_row("FORTRESS_JANGAN"), banner_row("FORTRESS_HOTAN"), banner_row("FORTRESS_HOTAN")],
		}.items()})

	# The field gate's region is the variant's own and lies 30 units lower
	# there; the inner gate's region comes with the fortress.
	@staticmethod
	def grounds(region):
		return (flat_navmesh(50), flat_navmesh(20)) if region == FIELD_REGION else None

	def rows(self, variant, name):
		return tables.table_rows(variant.read(text(name)))

	def stage(self, variant):
		owned = gates.gate_source(self.SPEC, self.source)
		return {"gates": owned, "links": gates.stage_gates(self.SPEC, variant, self.source, owned, self.grounds),
			"flags": fortress.stage_flags(self.SPEC, variant, self.source)}

	def test_gates_and_banners_join_once_and_leave_whole(self):
		native = {text(name): monsters.encode_rows(rows) for name, rows in self.native.items()}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, native) as variant:
			staged = self.stage(variant)
			self.assertEqual(self.stage(variant), staged)
			self.assertEqual(staged["gates"]["buildings"], ["STORE_FIELD", "STORE_INNER"])
			self.assertEqual((staged["links"], staged["flags"]), (3, 2))
			placed = {row[2]: row for row in self.rows(variant, "teleportdata.txt")}
			self.assertEqual(sorted(placed), ["GATE_FIELD", "GATE_INNER", "GATE_OTHER", "GATE_TOWN"])
			self.assertEqual(placed["GATE_INNER"][12], "4")
			self.assertEqual((placed["GATE_FIELD"][7], placed["GATE_INNER"][7]), (str(GATE_HEIGHT - 30), str(GATE_HEIGHT)))
			heights = {row[2]: row[44] for row in self.rows(variant, "teleportbuilding.txt")}
			self.assertEqual((heights["STORE_FIELD"], heights["STORE_INNER"]), (str(GATE_HEIGHT - 30), str(GATE_HEIGHT)))
			buildings = {row[1]: row[2] for row in self.rows(variant, "teleportbuilding.txt")}
			self.assertEqual(buildings[placed["GATE_FIELD"][3]], "STORE_FIELD")
			links = {tuple(row[1:3]) for row in self.rows(variant, "teleportlink.txt")}
			field, inner = placed["GATE_FIELD"][1], placed["GATE_INNER"][1]
			self.assertEqual(links, {("5", "353"), (field, inner), (inner, field), (inner, "5")})
			self.assertEqual([row[10] for row in self.rows(variant, "force_addobject.txt")],
				["FORTRESS_JANGAN", "FORTRESS_HOTAN", "FORTRESS_HOTAN"])

			fortress.remove_owned(self.SPEC, variant, staged)
			for name, rows in self.native.items():
				self.assertEqual(self.rows(variant, name), rows, name)

	def test_a_removal_that_stops_partway_is_finished_by_the_next(self):
		native = {text(name): monsters.encode_rows(rows) for name, rows in self.native.items()}
		for writes in range(3):
			with self.subTest(writes=writes), tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, native) as variant:
				staged = self.stage(variant)
				write, left = variant.write, iter(range(writes))

				def stopping(path, data):
					if next(left, None) is None:
						raise KeyboardInterrupt
					write(path, data)

				with mock.patch.object(variant, "write", stopping), self.assertRaises(KeyboardInterrupt):
					gates.remove_gates(variant, staged["gates"])
				gates.remove_gates(variant, staged["gates"])
				for name in ("teleportdata.txt", "teleportbuilding.txt", "teleportlink.txt"):
					self.assertEqual(self.rows(variant, name), self.native[name], name)

	def test_the_ground_is_read_between_a_tiles_corners(self):
		slope = [column * 10.0 for _row in range(97) for column in range(97)]
		navmesh = (later_sectors.NVM_SIGNATURE + b"\0\0" + later_sectors.NVM_GROUND.pack(*slope)
			+ bytes(later_sectors.NVM_SURFACE_BYTES))
		self.assertAlmostEqual(later_sectors.nvm_ground_height(navmesh, 45.0, 1000.0), 22.5)

	def test_a_gate_the_source_lacks_is_refused(self):
		spec = dataclasses.replace(self.SPEC, gate_codes=("GATE_FIELD", "GATE_GONE"))
		with self.assertRaisesRegex(ValueError, "GATE_GONE"):
			gates.gate_source(spec, self.source)

	def test_a_gate_name_v150_lacks_is_refused(self):
		self.native["textdataname.txt"] = []
		native = {text(name): monsters.encode_rows(rows) for name, rows in self.native.items()}
		named = [["1", "SN_GATE_FIELD", "kr", "", "", "", "", "", "Gate", ""]]
		read = lambda name: monsters.encode_rows(named) if name == "textdata_object.txt" else self.source(name)
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, native) as variant:
			with self.assertRaisesRegex(ValueError, "gate names"):
				gates.stage_gates(self.SPEC, variant, read, gates.gate_source(self.SPEC, self.source), self.grounds)


class ShippedClosureTest(unittest.TestCase):
	"""
	================
	ShippedClosureTest

	The v1.188 sectors place models the dependency reader cannot parse;
	the walk admits them only when the variant already ships them.
	================
	"""

	def run_closure(self, result, native_files=(), output_files=()):
		native = {"Data/" + name: b"x" for name in native_files}
		with tempfile.TemporaryDirectory() as tmp, scratch_variant(tmp, native) as variant:
			for name in output_files:
				variant.write("Data/" + name, b"x")
			with mock.patch.object(fortress.sky, "copy_resource_closure", return_value=result) as walk:
				out = fortress.shipped_closure([], {}, variant)
			self.assertTrue(walk.call_args.kwargs["tolerate_gaps"])
			return out

	def test_a_missing_file_stops(self):
		with self.assertRaisesRegex(ValueError, "missing from every source"):
			self.run_closure({"files": [], "missingFiles": ["Data:res/a.bsr"], "unparsedFiles": []})

	def test_native_and_stage_one_files_pass(self):
		result = {"files": [], "missingFiles": [], "unparsedFiles": ["res/tree/bamboo.bsr", "res/tree/palm.bsr"]}
		self.assertIs(self.run_closure(result, native_files=["res/tree/bamboo.bsr"],
			output_files=["res/tree/palm.bsr"]), result)

	def test_an_unparsable_file_this_walk_brought_stops(self):
		result = {"files": ["Data/res/new.bsr"], "missingFiles": [], "unparsedFiles": ["res/new.bsr"]}
		with self.assertRaisesRegex(ValueError, "cannot parse: res/new.bsr"):
			self.run_closure(result, output_files=["res/new.bsr"])


class AddFortressTest(unittest.TestCase):
	"""
	================
	AddFortressTest

	#4848: the engine's own list_shard write went unread - the
	Constantinople suite drives its wrapper spec, never add_fortress
	with a spec of the test's own. A one-region fortress goes on and
	the characterdata index reads back naming the new shard.
	================
	"""

	def test_an_add_lists_the_character_shard_in_the_index(self):
		spec = fortress.FortressSpec(
			label="test fortress", source_label="test", flag="SRO_FORT_HOTAN",
			marker=".opensro-test-fortress.json",
			character_shard="characterdata_320000.txt",
			portonly_ifo="objectstring.test.portonly.ifo",
			region_code="RN_TEST", fortress_code="FORTRESS_TEST",
			name_symbol="SN_FORTRESS_TEST", world="INS_TEST",
			expected_regions=1, expected_zones=1,
			open_archive=tables.open_archive,
			verify_archives=lambda root: None,
			default_root=lambda: Path("."),
			object_texts=fortress.vsro_object_texts)
		structure = ["0"] * 104
		structure[0], structure[1], structure[2] = "1", "23000", "BLDG_TEST_GATE"
		structure[5] = "SN_BLDG_TEST_GATE"
		native_row = ["0"] * 120
		native_row[0], native_row[1], native_row[2] = "1", "100", "MOB_NATIVE"
		native_row[5] = "SN_MOB_NATIVE"
		with tempfile.TemporaryDirectory() as folder:
			base = Path(folder)
			native, output, source = base / "client" / "native", base / "out", base / "src"
			source.mkdir()
			media = later_fixtures.sharded("characterdata.txt",
				{"characterdata_6000.txt": [structure]})
			media.update({
				"regioncode.txt": later_fixtures.utf16([["1", "4660", "RN_TEST", ""]]),
				"eventzonedata.txt": later_fixtures.utf16(
					[["1", "7", "ZONE_TEST", "0", "0", "0", "0", "0", "0", "BLDG_TEST_GATE", "INS_TEST"]]),
				"npcpos.txt": later_fixtures.utf16([]),
				"siegefortress.txt": later_fixtures.utf16([["1", "1", "FORTRESS_TEST"]]),
				"textdataname.txt": later_fixtures.utf16([["textdata_object.txt"]]),
				"textdata_object.txt": later_fixtures.utf16([
					["1", "SN_FORTRESS_TEST", "kr", "", "", "", "", "", "Test fortress", ""],
					["1", "SN_BLDG_TEST_GATE", "kr", "", "", "", "", "", "Test gate", ""]]),
			})
			media.update(later_fixtures.sharded("textzonename.txt", {"textzonename_6000.txt": [
				["1", "99", "4660"] + ["0"] * 14]}))
			(source / "Media.pk2").write_bytes(archive_bytes(media))
			(source / "Map.pk2").write_bytes(pk2_fixture.archive_bytes({
				"18/52.m": tables.MAPM_SIGNATURE + bytes(tables.MAP_BLOCKS * tables.MAPM_BLOCK_BYTES),
				"18/52.o": b"o", "18/52.o2": b"JMXVMAPO1001" + bytes(36 * 4 * 2), "18/52.t": b"t",
				"tile2d.ifo": 'sig\n1\n00000 0 "nature" "tex.ddj"\n'.encode("cp949"),
				"object.ifo": "sig\n0\n".encode("cp949"),
				"tile2d/tex.ddj": b"texture"}))
			(source / "Data.pk2").write_bytes(pk2_fixture.archive_bytes({
				"navmesh/nv_1234.nvm": region_navmesh(),
				"navmesh/objectstring.ifo": (
					'JMXVOBJI1000\n1\n0x00000000 0x00000000 52 18 0x00000000 '
					'0x00000000 0x00000000 0x00000000 "ZONE_TEST"\n').encode("latin1")}))
			(source / "Particles.pk2").write_bytes(pk2_fixture.archive_bytes({}))
			tables_of_native = later_fixtures.sharded("characterdata.txt", {"characterdata_5000.txt": [native_row]})
			for name in ("eventzonedata.txt", "siegefortress.txt", "regioncode.txt", "textzonename.txt", "npcpos.txt"):
				tables_of_native[name] = later_fixtures.utf16([])
			tables_of_native["textdataname.txt"] = later_fixtures.utf16(
				[["1", "SN_NATIVE", "x", "", "", "Native", "", "", "", "", ""]])
			pk2_fixture.native_client(native, {
				**pk2_fixture.text_files(tables_of_native),
				"Map/tile2d.ifo": 'sig\n1\n00000 0 "nature" "tex.ddj"\n'.encode("cp949"),
				"Map/object.ifo": 'sig\n1\n00777 0 "res\\native\\other.bsr"\n'.encode("cp949"),
				"Data/navmesh/mapinfo.mfo": b"JMXVMFO 1000" + bytes(4108),
			})
			closure = lambda seeds, archives, variant: {"files": [], "missingSounds": [], "missingEffects": []}
			with mock.patch.dict("os.environ", {"SRO_FORT_HOTAN": "on"}):
				summary = fortress.add_fortress(spec, native, output, source=source, closure=closure)
			self.assertTrue(summary["enabled"])
			index = pk2_fixture.read_variant(native, output, text("characterdata.txt"))
			names = [row[0].lower() for row in tables.table_rows(index) if row]
			self.assertEqual(names, ["characterdata_5000.txt", "characterdata_320000.txt"])
			shard = tables.table_rows(pk2_fixture.read_variant(native, output, text("characterdata_320000.txt")))
			self.assertEqual([row[2] for row in shard], ["BLDG_TEST_GATE"])


if __name__ == "__main__":
	unittest.main()
