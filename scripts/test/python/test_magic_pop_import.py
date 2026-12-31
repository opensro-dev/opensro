"""
===========================================================================
test_magic_pop_import.py - the v1.696 Magic POP pool import's contract.

On by default (SRO_MAGIC_POP_V1696 unset), the import writes the v1.696
pool's set 1 and 2 rows with each reward rewritten to this tree's id by
codename, the machine map and the category tree verbatim, and stages the
event gear the tree lacks in its own shard with the socket parameter
reset and the stats of this tree's normal item of the same name (#6657),
and the lose set's expendables with their parameters verbatim.
Degree 11 rows and the WITHHELD prizes leave the pool and are not
imported; a prize with no import lane, or an unknown reward id, refuses.
Off (or no v1.696 client) reaps every output and leaves the tree as the
earlier steps wrote it.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from core import pin_file
from content import berserk_look_import as looks
from content import magic_pop_import as pop
from avatars import mall_avatar_import as avatars
from core import sro_pk2
from test_nasrun_import import archive_bytes, utf16
from core import build_env
from core import game_tree

# Native ids the output tree holds (v1.150 rows) and the later ids of the
# fixture's v1.696 rows; the import must never keep a later id.
NATIVE_BOX = 10129
NATIVE_STONE = 10130
NATIVE_GEAR = 4140
LATER_EVENT_SWORD = 25833
LATER_EVENT_BOW = 25834
LATER_DEGREE11 = 25859
LATER_SP_SCROLL = 33239
LATER_FLOWER = 41182
LATER_PET2 = 41130
LATER_POTION = 70001
# The shard level caps the degree-10 gate reads (variant_gates.gate_level_cap).
CAP_90 = {"SRO_LEVEL_CAP": "90"}
CAP_100 = {"SRO_LEVEL_CAP": "100"}
# The same shard with the degree-10 equipment import on.
CAP_100_ITEMS = {**CAP_100, shared.FLAG: "on"}
# The fixture's normal items: their ids start here, and every stat cell
# holds this where the later client's row holds LATER_STAT (#6657).
FIRST_TWIN = 5000
NORMAL_STAT = "1680.0"
LATER_STAT = "1815.0"
NORMAL_TABLE = "itemdata_5000.txt"


# ================
# gear_row
#
# One v1.696 event Seal row: a weapon of the given class, the socket
# parameter authored in its twentieth pair as the later client does.
# ================
def gear_row(code, identity, item_class, sockets="3"):
	row = ["0"] * items.ITEM_COLUMNS
	row[items.SERVICE], row[items.IDENTITY], row[items.CODENAME] = "1", str(identity), code
	row[items.NAME_KEY], row[items.DESCRIPTION_KEY] = "SN_" + code.replace("ITEM_EVENT_", "ITEM_"), "xxx"
	row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] = ["3", "1", "6", "2"]
	row[items.RACE] = "0"
	row[items.CLASS] = str(item_class)
	row[items.MODEL] = "item\\china\\weapon\\sword_01.bsr"
	row[pop.STAT_FIRST:items.PARAM_FIRST] = [LATER_STAT] * (items.PARAM_FIRST - pop.STAT_FIRST)
	row[items.DROP_MODEL] = "item\\etc\\drop_ch_equip_rare.bsr"
	row[items.ICON] = "item\\china\\weapon\\sword_01.ddj"
	for column in range(items.PARAM_FIRST, items.PARAM_END, items.PARAM_STRIDE):
		row[column], row[column + 1] = "-1", items.UNUSED
	row[pop.SOCKET_PARAM], row[pop.SOCKET_PARAM + 1] = sockets, pop.SOCKET_LABEL
	return row


# ================
# normal_twins
#
# This tree's normal item of each event gear row in rows up to max_degree,
# with its own stats.
# ================
def normal_twins(rows, max_degree):
	twins = []
	for row in rows:
		if not row[items.CODENAME].startswith(pop.EVENT_PREFIX) or not 1 <= pop.gear_degree(row) <= max_degree:
			continue
		twin = list(row)
		twin[items.IDENTITY] = str(FIRST_TWIN + len(twins))
		twin[items.CODENAME] = pop.normal_code(row[items.CODENAME])
		twin[pop.STAT_FIRST:items.PARAM_FIRST] = [NORMAL_STAT] * (items.PARAM_FIRST - pop.STAT_FIRST)
		twins.append(twin)
	return twins


# ================
# plain_row
# ================
def plain_row(code, identity, kind=("3", "3", "1", "1")):
	row = ["0"] * items.ITEM_COLUMNS
	row[items.SERVICE], row[items.IDENTITY], row[items.CODENAME] = "1", str(identity), code
	row[items.NAME_KEY], row[items.DESCRIPTION_KEY] = "SN_" + code, "xxx"
	row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] = list(kind)
	return row


# ================
# flower_row
#
# The v1.696 summon flower: an expendable whose first parameter names the
# structure it places.
# ================
def flower_row():
	row = plain_row("ITEM_ETC_SUMMON_FLOWER_01", LATER_FLOWER, ("3", "3", "3", "20"))
	row[items.PARAM_FIRST], row[items.PARAM_FIRST + 1] = "0", "STRUCTURE_SUMMON_FLOWER_01"
	return row


# ================
# flower_kind_row
#
# One v1.696 structure row (104 columns): 1/2/1/8, its model and the
# default skill id in the later layout's column 83.
# ================
def flower_kind_row(number, identity, skill):
	row = ["0"] * 104
	row[0], row[1], row[2] = "1", str(identity), f"STRUCTURE_SUMMON_FLOWER_{number:02d}"
	row[4], row[5] = row[2], "SN_" + row[2]
	row[9:13] = ["1", "2", "1", "8"]
	row[14] = "3"
	row[52] = f"Item\\etc\\summon_flower_{number:02d}.bsr"
	row[59] = "100000"
	row[83] = str(skill)
	return row


# ================
# skill_row
#
# One v1.696 skilldata row in the 118-column shape: the id, the codename
# and a tail whose tags stage_kinds only has to read the identity from.
# ================
def skill_row(identity, code):
	row = ["0"] * 118
	row[0], row[1], row[3] = "1", str(identity), code
	return row


# ================
# effect_rows
#
# The later client's presentation shards: one animation set and one
# effect stage per flower skill and structure effect.
# ================
def stage_row(identity, name, base):
	row = ["0"] * 30
	row[0], row[1], row[2], row[3] = "1", str(identity), name, base
	row[4], row[6], row[16] = "ACT_L", "FALSE", "MOV_NONE,0,0,0"
	return row


def effect_rows():
	anims, stages = [], []
	for number in range(1, 6):
		base = f"EFFECT_AM_STRUCTURE_SUMMON_FLOWER_{number:02d}"
		anims.append(["1", str(2768 + number), base, base, "0", "FALSE"])
		stages.append(stage_row(6145 + number * 2 - 1, base + "_1", base))
		stages.append(stage_row(6146 + number * 2 - 1, base + "_2", base))
	for identity in (37193, 37194, 37195, 37196, 37197):
		anims.append(["1", str(2768 + identity - 37192), f"SKILL_{identity}", f"SKILL_SUMMON_FLOWER_{identity - 37192:02d}", "0", "FALSE"])
	anims.append(["1", "2775", "SKILL_SUMMON_FLOWER_01_DEAD", "SKILL_SUMMON_FLOWER_01_DEAD", "0", "0"])
	stages.append(stage_row(6157, "SKILL_SUMMON_FLOWER_01_DEAD", "SKILL_SUMMON_FLOWER_01_DEAD"))
	# The panda Berserk's auras; the third belongs to a mode not imported.
	for number in (1, 2, 3):
		base = f"HWANLOOKS_PANDA_{number:02d}"
		anims.append(["1", str(2800 + number), base, base, "0", "FALSE"])
		stages.append(stage_row(6200 + number, base, base))
	return anims, stages


# ================
# pool_row
#
# One v1.696 gachaitemset row: twenty columns, the level cap at 16.
# ================
def pool_row(set_id, reward, weight, entry, min_level=1, enabled="1"):
	return [enabled, str(set_id), str(reward), str(weight), "1", str(entry), "0", "1",
		"[BIIV]<M:str,1,3><M:int,1,3><O:3>", "0", "xxx", "0", "xxx", "0", "xxx",
		str(min_level), str(weight), str(weight), str(weight), str(weight)]


# ================
# text_row
# ================
def text_row(key, english):
	row = ["1", key] + ["0"] * 13
	row[8] = english
	return row


# ================
# tree_row
# ================
def tree_row(group, sub):
	return ["1", "3", "1", "6", "2", "100", group, "101", sub, "15"]



# ================
# TextView
#
# The variant's tables as the build reads them: through the variant tree
# over the native client, each read on a tree opened for it (a test runs
# the import between reads, and the import opens its own).
# ================
class TextView:
	def __init__(self, native, output):
		self.native, self.output = native, output

	def table(self, name):
		return pk2_fixture.read_variant(self.native, self.output, pk2_fixture.text_path(name))

	def has(self, name):
		return self.has_file(pk2_fixture.text_path(name))

	def has_file(self, game_path):
		with game_tree.variant_tree(self.native, self.output) as variant:
			return variant.exists(game_path)

	def laid_tables(self):
		folder = pk2_fixture.variant_text(self.output)
		return [path.name for path in folder.iterdir()] if folder.is_dir() else []


# ================
# MagicPopImportTest
# ================
class MagicPopImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A scratch world: a fake v1.696 Media.pk2 with the pool, its items and
	# tables, and an output tree holding the native rows, the machine NPC
	# and the text tables. pool_rows and later_items override the defaults;
	# the tree holds the normal gear of the prizes up to twin_degree.
	# ================
	def fixture(self, base, pool_rows=None, later_items=None, machine=pop.MACHINE_CODENAME, extra_names=(), twin_degree=9):
		later, native, output = base / "later", base / "native", base / "output"
		later.mkdir()
		tables = {}
		if later_items is None:
			later_items = [
				gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", LATER_EVENT_SWORD, 1),
				gear_row("ITEM_EVENT_CH_BOW_09_A_RARE", LATER_EVENT_BOW, 25, sockets="0"),
				gear_row("ITEM_EVENT_CH_SWORD_11_A_RARE", LATER_DEGREE11, 31),
				plain_row("ITEM_EVENT_SKILLPOINT_SCROLL", LATER_SP_SCROLL, ("3", "3", "3", "12")),
				flower_row(),
				plain_row("ITEM_EVENT_PET2_SCROLL_ASS_DINOSAUR_A", LATER_PET2, ("3", "2", "1", "3")),
				# Native in this tree under another id: the pool takes the native id.
				plain_row("ITEM_ETC_E060517_MON_GENERATION_BOX", 99999, ("3", "3", "15", "1")),
				plain_row("ITEM_CH_TBLADE_07_A_RARE", 88888, ("3", "1", "6", "4")),
			]
		if pool_rows is None:
			pool_rows = [
				pool_row(1, LATER_EVENT_SWORD, 3000, 1),
				pool_row(1, LATER_EVENT_BOW, 30, 2, min_level=81),
				pool_row(1, LATER_DEGREE11, 5, 3, min_level=101),
				pool_row(1, LATER_PET2, 300, 4),
				pool_row(1, 88888, 30, 5),
				pool_row(2, LATER_SP_SCROLL, 100, 6),
				pool_row(2, LATER_FLOWER, 1300, 7),
				pool_row(2, 99999, 50, 8),
				pool_row(3, LATER_EVENT_SWORD, 3000, 9),
				pool_row(1, LATER_EVENT_SWORD, 3000, 10, enabled="0"),
			]
		names = [text_row("SN_ITEM_CH_BOW_09_A_RARE", "Bow nine"),
			text_row("SN_ITEM_EVENT_SKILLPOINT_SCROLL", "Skill point scroll"),
			text_row("SN_ITEM_ETC_SUMMON_FLOWER_01", "Summon flower")] + [
			text_row(f"SN_SKILL_SUMMON_FLOWER_{number:02d}", f"Flower skill {number}") for number in range(1, 6)
		] + list(extra_names)
		anims, stages = effect_rows()
		self.media = archive_bytes({
			"itemdata.txt": utf16([["itemdata_25000.txt"]]),
			"itemdata_25000.txt": utf16(later_items),
			"characterdata.txt": utf16([["characterdata_41300.txt"]]),
			"characterdata_41300.txt": utf16([
				flower_kind_row(number, 41224 + number, 37192 + number) for number in range(1, 6)
			]),
			"skilldata.txt": utf16([["skilldata_37200.txt"]]),
			# v1.696 has five flower skill rows; the death base is an
			# animation/effect base alone, with no skilldata row.
			"skilldata_37200.txt": utf16([
				skill_row(37192 + number, f"SKILL_SUMMON_FLOWER_{number:02d}") for number in range(1, 6)
			]),
			# v1.696 ships the old table as a stub; the rows live in the shards.
			"skilleffect.txt": utf16([["0"]]),
			"Skillaniset.txt": utf16(anims),
			"Skilleffectset.txt": utf16(stages),
			"characterinfo.txt": utf16([
				["1", str(1386 + number), f"STRUCTURE_SUMMON_FLOWER_{number:02d}",
					"STRUCTURE_SUMMON_FLOWER_01", "1.8", "none", "none", "none",
					"SKILL_SUMMON_FLOWER_01_DEAD", "none", "0,14,-20", "none", "none", "0", "0"]
				for number in range(1, 6)
			]),
			"textdata_equip&skill.txt": utf16(names),
			"textdata_object.txt": utf16([
				["1", str(10433 + number), f"SN_STRUCTURE_SUMMON_FLOWER_{number:02d}", "flower",
					"0", "0", "0", "0", "0", "Flower", "0", "0", "0", "Flower", "Flower", "Flower", "Flower"]
				for number in range(1, 6)
			]),
			"gachaitemset.txt": utf16(pool_rows),
			"gachanpcmap.txt": utf16([["1", "9251", "1", "2", "3", "4"]]),
			"refgachatreeforclientuidata.txt": utf16([
				tree_row("UIIT_CTL_WK_CH_WEAPON", "UIIT_CTL_WK_CH_WEAPON_SWORD"),
				tree_row("UIIT_CTL_WK_CH_WEAPON", "UIIT_CTL_WK_CH_WEAPON_BOW"),
			]),
			"textuisystem.txt": utf16([["textuisystem_100.txt"]]),
			# The v1.696 UI layout: id, key at 2, English at 9.
			"textuisystem_100.txt": utf16([
				["1", "77", "UIIT_CTL_WK_CH_WEAPON_BOW", "0", "0", "0", "0", "0", "0", "Bow"],
			]),
		})
		native_items = [plain_row("ITEM_CH_TBLADE_07_A_RARE", NATIVE_GEAR, ("3", "1", "6", "4")),
			plain_row("ITEM_ETC_E060517_MON_GENERATION_BOX", NATIVE_BOX, ("3", "3", "15", "1")),
			plain_row("ITEM_ETC_ARCHEMY_MAGICSTONE_LUCK_10", NATIVE_STONE, ("3", "3", "11", "7"))]
		native_items += normal_twins(later_items, twin_degree)
		machine_row = ["1", str(pop.MACHINE_ID), machine]
		tables.update({
			"itemdata.txt": utf16([["itemdata_5000.txt"]]),
			"itemdata_5000.txt": utf16(native_items),
			"characterdata.txt": utf16([["characterdata_9000.txt"]]),
			"characterdata_9000.txt": utf16([machine_row]),
			"skilldata.txt": utf16([["skilldata_9000.txt"]]),
			"skilldata_9000.txt": utf16([]),
			# The native section order (characterInfo first, where the
			# section writer inserts rows).
			"skilleffect.txt": utf16([
				["#section", "characterInfo"], ["#section", "skillaniset2"], ["#section", "skilleffectset"],
			]),
			pop.NAME_TABLE: utf16([text_row("SN_ITEM_CH_SWORD_01_A_RARE", "Sword one")]),
			pop.UI_TABLE: utf16([
				["1", "UIIT_CTL_WK_CH_WEAPON", "Weapon", "", "", "Weapon", "Weapon", "Weapon", "Weapon", "Weapon"],
				["1", "UIIT_CTL_WK_CH_WEAPON_SWORD", "Sword", "", "", "Sword", "Sword", "Sword", "Sword", "Sword"]]),
		})
		pk2_fixture.native_client(native, pk2_fixture.text_files(tables))
		self.before = tables
		return later, native, output, TextView(native, output)

	# ================
	# run_import
	# ================
	def run_import(self, later, native, output, env):
		data = self.media
		index = {shared.normalized_path(entry.path): entry for entry in sro_pk2.read_directory(data)}
		self.closure_rows = []
		data_index = {**index, **{name: name for name in getattr(self, "data_files", {})}}

		def open_archives(stack, root, source):
			self.assertIs(source, avatars.V1696_SOURCE)
			return {"Media": (data, index), "Data": (data, data_index), "Particles": (data, index)}, \
				{"Media": "fixture", "Data": "fixture", "Particles": "fixture"}

		self.closure_worn = {}
		self.model_seeds = []

		def copy_asset_closure(rows, variant, archives, worn=True):
			self.closure_rows += [row[items.CODENAME] for row in rows]
			self.closure_worn.update({row[items.CODENAME]: worn for row in rows})
			path = "icon/item/china/weapon/event_fixture.ddj"
			variant.write(f"Media/{path}", b"icon")
			return [{"archive": "Media", "path": path, "source": "later", "sha256": "x"}]

		def copy_resource_closure(seeds, variant, archives, posture=None):
			self.model_seeds += sorted(seed[1] for seed in seeds)
			path = "etc/summon_flower_01.bsr"
			variant.write(f"Data/{path}", b"model")
			return [{"archive": "Data", "path": path, "source": "later", "sha256": "x"}]

		with mock.patch.object(avatars, "open_archives", open_archives), \
				mock.patch.object(pin_file, "require_pinned_archives", lambda *args: None), \
				mock.patch.object(shared, "copy_asset_closure", copy_asset_closure), \
				mock.patch.object(shared, "copy_resource_closure", copy_resource_closure):
			return pop.add_magic_pop(native, output, later, env=env)

	# ================
	# pool
	#
	# The written pool as (set, reward id, entry) rows.
	# ================
	def pool(self, text_root):
		rows = [line.split("\t") for line in
			text_root.table(pop.POOL_TABLE).decode("utf-16").splitlines() if line.strip()]
		for row in rows:
			self.assertEqual(len(row), pop.POOL_COLUMNS)
		return rows

	# ================
	# test_default_is_on
	# ================
	def test_default_is_on(self):
		self.assertTrue(pop.flag_enabled({}))
		self.assertTrue(pop.flag_enabled({pop.FLAG: "on"}))
		for value in ("0", "off", "false", " OFF "):
			self.assertFalse(pop.flag_enabled({pop.FLAG: value}))

	# ================
	# test_pool_keeps_normal_sets_and_remaps_by_codename
	# ================
	def test_pool_keeps_normal_sets_and_remaps_by_codename(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, {})
			self.assertTrue(summary["enabled"])
			rows = self.pool(text_root)
			by_entry = {row[pop.POOL_ENTRY]: row for row in rows}
			# Sets 3/4, disabled rows, degree 11, withheld and retired prizes leave.
			self.assertEqual(sorted(by_entry), ["1", "2", "5", "7", "8"])
			self.assertEqual({row[pop.POOL_SET] for row in rows}, {"1", "2"})
			# Native items take the tree's id, never the later one.
			self.assertEqual(by_entry["5"][pop.POOL_REWARD], str(NATIVE_GEAR))
			self.assertEqual(by_entry["8"][pop.POOL_REWARD], str(NATIVE_BOX))
			# Imported items take their fresh ids.
			self.assertEqual(by_entry["1"][pop.POOL_REWARD], str(summary["items"]["ITEM_EVENT_CH_SWORD_01_A_RARE"]))
			self.assertEqual(by_entry["2"][pop.POOL_REWARD], str(summary["items"]["ITEM_EVENT_CH_BOW_09_A_RARE"]))
			# Every other column is the later row's.
			self.assertEqual(by_entry["2"][pop.POOL_MIN_LEVEL], "81")
			self.assertEqual(by_entry["1"][8], "[BIIV]<M:str,1,3><M:int,1,3><O:3>")
			self.assertEqual(summary["pool"]["perSet"], {"1": 3, "2": 2})
			# The lose set keeps its native prizes (owner, 2026-11-28) but
			# the skill point scroll, which no server gives an effect
			# (owner, 2026-12-14): its row leaves, its item stays.
			self.assertNotIn("6", by_entry)
			self.assertIn("ITEM_EVENT_SKILLPOINT_SCROLL", summary["items"])
			self.assertEqual(by_entry["7"][pop.POOL_REWARD], str(summary["items"]["ITEM_ETC_SUMMON_FLOWER_01"]))
			self.assertEqual(summary["pool"]["dropped"], {
				"dropped: PET2 fellow pet scroll": 1, "dropped: degree 11": 1,
				"retired: native item without an effect": 1,
			})

	# ================
	# test_tier_odds_and_degree_ten_gear
	#
	# The owner's balance (2026-11-30): a degree's Star chance is the
	# authored one, Moon pays 2/3 and Sun 1/3 of it; on a cap-90 shard
	# degree-10 gear leaves the pool, and so does the Luck stone (a shop
	# good), while the degree-10 argument never touches expendables as
	# such.
	# ================
	def test_tier_odds_degree_ten_and_shop_stones(self):
		later, native, output, text_root, summary = self.degree_ten_run(CAP_90)
		rows = self.pool(text_root)
		by_entry = {row[pop.POOL_ENTRY]: row for row in rows}
		self.assertEqual(sorted(by_entry), ["1", "2", "3", "6"])
		self.assertEqual(by_entry["1"][pop.POOL_CHANCE], "3000")
		self.assertEqual(by_entry["2"][pop.POOL_CHANCE], "2000")
		self.assertEqual(by_entry["3"][pop.POOL_CHANCE], "1000")
		self.assertEqual(summary["pool"]["dropped"], {
			"dropped: degree 10 gear": 1, "dropped: shop stone": 1,
		})
		self.assertNotIn("ITEM_EVENT_CH_BOW_10_A_RARE", summary["items"])

	# ================
	# test_degree_ten_gear_opens_with_the_cap
	#
	# From cap 91 up (the cap-100 shard) degree-10 gear is a prize: it
	# stays in the pool and its item is staged like any other gear.
	# ================
	def test_degree_ten_gear_opens_with_the_cap(self):
		later, native, output, text_root, summary = self.degree_ten_run(CAP_100)
		by_entry = {row[pop.POOL_ENTRY]: row for row in self.pool(text_root)}
		self.assertEqual(sorted(by_entry), ["1", "2", "3", "4", "6"])
		self.assertEqual(summary["pool"]["dropped"], {"dropped: shop stone": 1})
		self.assertIn("ITEM_EVENT_CH_BOW_10_A_RARE", summary["items"])
		self.assertEqual(by_entry["4"][pop.POOL_REWARD], str(summary["items"]["ITEM_EVENT_CH_BOW_10_A_RARE"]))

	# ================
	# degree_ten_run
	#
	# The tier-odds fixture imported under a level cap: three degree-1
	# tiers, a degree-10 bow (cap column 91), a Luck stone and a flower.
	# The temporary directory lives until the test ends.
	# ================
	def degree_ten_run(self, env, twin_degree=9):
		later_items = [
			gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", 41001, 1),
			gear_row("ITEM_EVENT_CH_BLADE_01_B_RARE", 41002, 2),
			gear_row("ITEM_EVENT_CH_SPEAR_01_C_RARE", 41003, 3),
			gear_row("ITEM_EVENT_CH_BOW_10_A_RARE", 41004, 28),
			plain_row("ITEM_ETC_ARCHEMY_MAGICSTONE_LUCK_10", 41005, ("3", "3", "11", "7")),
			flower_row(),
		]
		pool_rows = [
			pool_row(1, 41001, 3000, 1), pool_row(1, 41002, 3000, 2),
			pool_row(1, 41003, 3000, 3), pool_row(1, 41004, 8, 4, min_level=91),
			pool_row(1, 41005, 5000, 5), pool_row(2, LATER_FLOWER, 1300, 6),
		]
		extra_names = [text_row("SN_ITEM_CH_BLADE_01_B_RARE", "Blade one"),
			text_row("SN_ITEM_CH_SPEAR_01_C_RARE", "Spear one"),
			text_row("SN_ITEM_CH_BOW_10_A_RARE", "Bow ten")]
		root = tempfile.TemporaryDirectory()
		self.addCleanup(root.cleanup)
		later, native, output, text_root = self.fixture(Path(root.name), pool_rows, later_items,
			extra_names=extra_names, twin_degree=twin_degree)
		return later, native, output, text_root, self.run_import(later, native, output, env)

	# ================
	# gear_stats
	#
	# The distinct stat cells of each staged prize, by codename.
	# ================
	def gear_stats(self, text_root):
		rows = [line.split("\t") for line in
			text_root.table(pop.ITEM_SHARD).decode("utf-16").splitlines() if line.strip()]
		return {row[items.CODENAME]: set(row[pop.STAT_FIRST:items.PARAM_FIRST]) for row in rows if pop.gear_degree(row)}

	# ================
	# test_prizes_take_the_normal_items_stats
	#
	# A prize is the normal item of its name (#6657): v1.696 rebalanced
	# its weapons and accessories, this tree's normal gear keeps its own
	# stats. Degree 10 takes them from the equipment import's rows.
	# ================
	def test_prizes_take_the_normal_items_stats(self):
		_, _, _, text_root, summary = self.degree_ten_run(CAP_100_ITEMS, twin_degree=10)
		stats = self.gear_stats(text_root)
		self.assertEqual(sorted(stats), ["ITEM_EVENT_CH_BLADE_01_B_RARE", "ITEM_EVENT_CH_BOW_10_A_RARE",
			"ITEM_EVENT_CH_SPEAR_01_C_RARE", "ITEM_EVENT_CH_SWORD_01_A_RARE"])
		self.assertEqual(set.union(*stats.values()), {NORMAL_STAT})
		self.assertEqual(summary["laterStats"], [])

	# ================
	# test_prizes_follow_the_normal_items
	#
	# A later build over a tree whose normal gear moved restages the
	# prizes with the new stats under the ids players already hold.
	# ================
	def test_prizes_follow_the_normal_items(self):
		later, native, output, text_root, summary = self.degree_ten_run(CAP_100_ITEMS, twin_degree=10)
		moved = text_root.table(NORMAL_TABLE).decode("utf-16").replace(NORMAL_STAT, "1700.0")
		with game_tree.variant_tree(native, output) as variant:
			variant.write(pk2_fixture.text_path(NORMAL_TABLE), moved.encode("utf-16"))
		again = self.run_import(later, native, output, CAP_100_ITEMS)
		self.assertEqual(set.union(*self.gear_stats(text_root).values()), {"1700.0"})
		self.assertEqual(again["items"], summary["items"])

	# ================
	# test_degree_ten_without_normal_gear
	#
	# The equipment import is its own switch. With it off the tree has no
	# normal degree-10 item to match: the prize keeps the later stats and
	# the summary names it. With it on, a missing item is a broken build.
	# ================
	def test_degree_ten_without_normal_gear(self):
		_, _, _, text_root, summary = self.degree_ten_run(CAP_100)
		stats = self.gear_stats(text_root)
		self.assertEqual(stats["ITEM_EVENT_CH_BOW_10_A_RARE"], {LATER_STAT})
		self.assertEqual(stats["ITEM_EVENT_CH_SPEAR_01_C_RARE"], {NORMAL_STAT})
		self.assertEqual(summary["laterStats"], ["ITEM_EVENT_CH_BOW_10_A_RARE"])
		with self.assertRaisesRegex(ValueError, "ITEM_EVENT_CH_BOW_10_A_RARE has no normal item"):
			self.degree_ten_run(CAP_100_ITEMS)

	# ================
	# test_prize_without_its_normal_item_refuses
	#
	# Every tree holds the normal gear up to degree 9, and a row of
	# another kind under the normal name is no twin.
	# ================
	def test_prize_without_its_normal_item_refuses(self):
		with self.assertRaisesRegex(ValueError, "ITEM_EVENT_CH_BLADE_01_B_RARE has no normal item"):
			self.degree_ten_run(CAP_90, twin_degree=0)
		row = gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", LATER_EVENT_SWORD, 1)
		for column in (items.TYPE_FOURTH, items.RACE, items.CLASS):
			twin = normal_twins([row], 9)[0]
			twin[column] = "9"
			with self.assertRaisesRegex(ValueError, "is not the kind of ITEM_CH_SWORD_01_A_RARE"):
				pop.take_normal_stats(row, {twin[items.CODENAME]: twin}, False)

	# ================
	# test_imports_missing_gear_and_lose_expendables
	#
	# Missing gear is staged with its socket parameter reset and a worn
	# mesh; a missing lose-set expendable keeps every parameter and is
	# carried (icon and drop model only).
	# ================
	def test_imports_missing_gear_and_lose_expendables(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, {})
			gear = ["ITEM_EVENT_CH_BOW_09_A_RARE", "ITEM_EVENT_CH_SWORD_01_A_RARE"]
			carried = ["ITEM_ETC_SUMMON_FLOWER_01", "ITEM_EVENT_SKILLPOINT_SCROLL"]
			self.assertEqual(sorted(summary["items"]), sorted(gear + carried))
			self.assertEqual(sorted(self.closure_rows), sorted(summary["items"]))
			self.assertEqual(self.closure_worn, {**{code: True for code in gear}, **{code: False for code in carried}})
			for identity in summary["items"].values():
				self.assertNotIn(identity, (LATER_EVENT_SWORD, LATER_EVENT_BOW, LATER_SP_SCROLL, LATER_FLOWER, NATIVE_GEAR, NATIVE_BOX))
			shard = {row[items.CODENAME]: row for row in (line.split("\t") for line in
				text_root.table(pop.ITEM_SHARD).decode("utf-16").splitlines() if line.strip())}
			self.assertEqual(sorted(shard), sorted(gear + carried))
			for code in gear:
				self.assertEqual(shard[code][pop.SOCKET_PARAM:pop.SOCKET_PARAM + 2], ["-1", items.UNUSED])
			for code in gear + carried:
				self.assertEqual(shard[code][items.PLACEHOLDER_NAME], items.UNUSED)
			# A carried prize keeps the later row's parameters as authored.
			self.assertEqual(shard["ITEM_ETC_SUMMON_FLOWER_01"][items.PARAM_FIRST + 1], "STRUCTURE_SUMMON_FLOWER_01")
			manifest = text_root.table("itemdata.txt").decode("utf-16")
			self.assertIn(pop.ITEM_SHARD, manifest)
			names = text_root.table(pop.NAME_TABLE).decode("utf-16")
			self.assertIn("Bow nine", names)
			self.assertEqual(summary["texts"], ["SN_ITEM_CH_BOW_09_A_RARE", "SN_ITEM_ETC_SUMMON_FLOWER_01",
				"SN_ITEM_EVENT_SKILLPOINT_SCROLL"] + [
				f"SN_SKILL_SUMMON_FLOWER_{number:02d}" for number in range(1, 6)])
			again = self.run_import(later, native, output, {})
			self.assertEqual(again["items"], summary["items"])
			self.assertEqual(text_root.table(pop.NAME_TABLE).decode("utf-16").count("Bow nine"), 1)
			self.assertEqual(text_root.table("itemdata.txt").decode("utf-16").count(pop.ITEM_SHARD), 1)

	# ================
	# test_flowers_stage_kinds_skills_and_effects
	#
	# All five structure kinds are staged in this layer's character shard
	# with remapped ids, their default-skill links rewritten, their names and
	# characterinfo rows added, and their ambient animation sets present.
	# The event flower items stay out.
	# ================
	def test_flowers_stage_kinds_skills_and_effects(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, {})
			kinds = {row[2]: row for row in
				(line.split("\t") for line in text_root.table(pop.CHARACTER_SHARD).decode("utf-16").splitlines()
					if line.strip())}
			self.assertEqual(sorted(kinds), sorted(f"STRUCTURE_SUMMON_FLOWER_{number:02d}" for number in range(1, 6)))
			skills = {row[3]: int(row[1]) for row in
				(line.split("\t") for line in text_root.table(pop.SKILL_SHARD).decode("utf-16").splitlines()
					if line.strip())}
			self.assertEqual(set(skills), {f"SKILL_SUMMON_FLOWER_{number:02d}" for number in range(1, 6)})
			self.assertNotIn(37193, skills.values())
			for number in range(1, 6):
				kind = kinds[f"STRUCTURE_SUMMON_FLOWER_{number:02d}"]
				self.assertEqual(int(kind[89]), skills[f"SKILL_SUMMON_FLOWER_{number:02d}"])
			manifest = text_root.table("characterdata.txt").decode("utf-16")
			self.assertIn(pop.CHARACTER_SHARD, manifest)
			names = {row[1]: row for row in
				(line.split("\t") for line in text_root.table(pop.NAME_TABLE).decode("utf-16").splitlines()
					if line.strip())}
			self.assertIn("Flower", names["SN_STRUCTURE_SUMMON_FLOWER_01"][8])
			# The skills' own names are staged; v1.696 ships no skill
			# description rows, so those are reported, never invented.
			for number in range(1, 6):
				text = names[f"SN_SKILL_SUMMON_FLOWER_{number:02d}"][8]
				self.assertEqual(text, f"Flower skill {number}")
			self.assertEqual(sorted(summary["absentTexts"]),
				[f"SN_SKILL_SUMMON_FLOWER_{number:02d}_TT_DESC" for number in range(1, 6)])
			effects = text_root.table("skilleffect.txt").decode("utf-16")
			self.assertIn("EFFECT_AM_STRUCTURE_SUMMON_FLOWER_01", effects)
			self.assertIn("STRUCTURE_SUMMON_FLOWER_01", effects)
			self.assertIn("SKILL_SUMMON_FLOWER_01_DEAD", effects)
			self.assertEqual(sorted(self.model_seeds),
				[f"res/item/etc/summon_flower_{number:02d}.bsr" for number in range(1, 6)])
			self.assertNotIn("ITEM_EVENT_SUMMON_FLOWER_02", summary["items"])
			again = self.run_import(later, native, output, {})
			self.assertEqual(again["characters"], summary["characters"])
			self.assertEqual(again["skills"], summary["skills"])

	# ================
	# test_berserk_look_suits
	#
	# A look scroll brings the suits' own files, whole, and the auras of its
	# first two Berserks; the off path takes both out again. Without the
	# scroll no suit is laid.
	# ================
	def test_berserk_look_suits(self):
		code, reward = "ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA", 60000
		files = {"res/item/hwanlooks/ch_m_panda.bsr": b"body", "prim/mtrl/item/hwanlooks/panda.ddj": b"skin",
			"prim/ani/char/china/man/stand.ban": b"clip"}
		suit = {name for name in files if "hwanlooks" in name}
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root),
				later_items=[plain_row(code, reward, ("3", "3", "13", "13")), gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", LATER_EVENT_SWORD, 1)],
				pool_rows=[pool_row(1, LATER_EVENT_SWORD, 3000, 1), pool_row(2, reward, 100, 2)],
				extra_names=[text_row("SN_" + code, "Berserk panda")])
			with mock.patch.object(looks.sro_pk2, "payload", self.payload_of(files)):
				self.data_files = files
				summary = self.run_import(later, native, output, {})
			self.assertEqual({row["path"] for row in summary["assets"] if "hwanlooks" in row["path"]}, suit)
			for name in files:
				self.assertEqual(text_root.has_file(f"Data/{name}"), name in suit, name)
			effects = text_root.table("skilleffect.txt").decode("utf-16")
			self.assertIn("HWANLOOKS_PANDA_01", effects)
			self.assertIn("HWANLOOKS_PANDA_02", effects)
			self.assertNotIn("HWANLOOKS_PANDA_03", effects)
			pop.add_magic_pop(native, output, None, env={pop.FLAG: "off"})
			self.assertFalse(any(text_root.has_file(f"Data/{name}") for name in files))
			self.assertNotIn("HWANLOOKS", text_root.table("skilleffect.txt").decode("utf-16"))
		self.assertEqual(looks.copy_look_suits(["ITEM_ETC_SUMMON_FLOWER_01"], None, None), [])
		with self.assertRaisesRegex(ValueError, "no Berserk look suits"):
			looks.copy_look_suits([code], None, {"Data": (b"", {})})

	# ================
	# payload_of
	#
	# The archive reader over files beside the fixture archive's own.
	# ================
	def payload_of(self, files):
		real = sro_pk2.payload
		return lambda data, entry: files[entry] if isinstance(entry, str) else real(data, entry)

	# ================
	# test_off_reaps_the_flower_closure
	#
	# The off path takes the flower kinds, skills, effects and skill names
	# back out: the shards leave both manifests and the tree, and the
	# skilleffect.txt and textdataname.txt rows this layer added are gone.
	# ================
	def test_off_reaps_the_flower_closure(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, {})
			self.assertTrue(summary["enabled"])
			self.assertTrue(text_root.has(pop.CHARACTER_SHARD))
			self.assertTrue(text_root.has(pop.SKILL_SHARD))
			reaped = pop.add_magic_pop(native, output, None, env={pop.FLAG: "off"})
			self.assertFalse(reaped["enabled"])
			for name in (pop.CHARACTER_SHARD, pop.SKILL_SHARD):
				self.assertFalse(text_root.has(name), name)
			for manifest, shard in (("characterdata.txt", pop.CHARACTER_SHARD), ("skilldata.txt", pop.SKILL_SHARD)):
				self.assertNotIn(shard, text_root.table(manifest).decode("utf-16"))
			names = text_root.table(pop.NAME_TABLE).decode("utf-16")
			self.assertNotIn("SN_STRUCTURE_SUMMON_FLOWER_01", names)
			self.assertNotIn("SN_SKILL_SUMMON_FLOWER_01", names)
			effects = text_root.table("skilleffect.txt").decode("utf-16")
			self.assertNotIn("STRUCTURE_SUMMON_FLOWER_01", effects)
			self.assertNotIn("SKILL_SUMMON_FLOWER_01_DEAD", effects)
			self.assertFalse((output / pop.MARKER).exists())

	# ================
	# test_tables_and_labels
	# ================
	def test_tables_and_labels(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output, {})
			npc = text_root.table(pop.NPC_MAP_TABLE).decode("utf-16")
			self.assertEqual(npc.strip(), "1\t9251\t1\t2\t3\t4")
			tree = [line for line in text_root.table(pop.TREE_TABLE).decode("utf-16").splitlines() if line]
			self.assertEqual(len(tree), 2)
			# The one label the tree's UI table lacked, in the later English.
			self.assertEqual(summary["uiTexts"], ["UIIT_CTL_WK_CH_WEAPON_BOW"])
			ui = text_root.table(pop.UI_TABLE).decode("utf-16")
			self.assertIn("UIIT_CTL_WK_CH_WEAPON_BOW\tBow", ui)
			self.assertEqual(ui.count("UIIT_CTL_WK_CH_WEAPON\t"), 1)
			# The native pool table is never written.
			self.assertFalse(text_root.has("gachaitemset.txt"))

	# ================
	# test_off_reaps_every_output
	# ================
	def test_off_reaps_every_output(self):
		for env in ({pop.FLAG: "off"}, {build_env.V1696_ROOT_ENV: ""}):
			with tempfile.TemporaryDirectory() as root:
				later, native, output, text_root = self.fixture(Path(root))
				summary = self.run_import(later, native, output, {})
				icon = "Media/" + summary["assets"][0]["path"]
				self.assertTrue(text_root.has_file(icon))
				# The second case names no client: the root argument is unset too.
				result = pop.add_magic_pop(native, output, later if pop.FLAG in env else None, env=env)
				self.assertFalse(result["enabled"])
				# Every table reads native again, and nothing else of the
				# import's stays laid.
				after = {name: text_root.table(name) for name in self.before}
				self.assertEqual(after, self.before)
				self.assertLessEqual(set(text_root.laid_tables()), set(self.before))
				self.assertFalse((output / pop.MARKER).exists())
				self.assertFalse(text_root.has_file(icon))

	# ================
	# test_unknown_reward_refuses
	# ================
	def test_unknown_reward_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), pool_rows=[
				pool_row(1, LATER_EVENT_SWORD, 3000, 1), pool_row(2, 99999, 50, 2), pool_row(1, 123456, 5, 3)])
			with self.assertRaisesRegex(ValueError, "unknown item 123456"):
				self.run_import(later, native, output, {})

	# ================
	# test_prize_without_lane_refuses
	#
	# A missing prize that is neither withheld, degree 1-10 equipment, nor
	# a lose-set expendable: an expendable in the win set, and a lose-set
	# prize that is no expendable.
	# ================
	def test_prize_without_lane_refuses(self):
		for set_id, kind, reason in ((1, ("3", "3", "1", "1"), "not degree 1-"), (2, ("3", "2", "1", "3"), "not an expendable")):
			with self.subTest(set_id=set_id), tempfile.TemporaryDirectory() as root:
				later_items = [gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", LATER_EVENT_SWORD, 1),
					plain_row("ITEM_ETC_UNKNOWN_SCROLL", LATER_POTION, kind),
					plain_row("ITEM_ETC_E060517_MON_GENERATION_BOX", 99999, ("3", "3", "15", "1"))]
				later, native, output, _ = self.fixture(Path(root), later_items=later_items, pool_rows=[
					pool_row(1, LATER_EVENT_SWORD, 3000, 1), pool_row(2, 99999, 50, 2), pool_row(set_id, LATER_POTION, 50, 3)])
				with self.assertRaisesRegex(ValueError, "ITEM_ETC_UNKNOWN_SCROLL has no import lane \\(" + reason):
					self.run_import(later, native, output, {})

	# ================
	# test_unread_parameter_refuses
	# ================
	def test_unread_parameter_refuses(self):
		row = gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", LATER_EVENT_SWORD, 1)
		row[items.PARAM_FIRST], row[items.PARAM_FIRST + 1] = "1", "ITEM_CH_SWORD_12_A_RARE"
		with self.assertRaisesRegex(ValueError, "authors parameter"):
			pop.convert_gear(row, 400000)
		row = gear_row("ITEM_EVENT_CH_SWORD_01_A_RARE", LATER_EVENT_SWORD, 1)
		row[pop.SOCKET_PARAM + 1] = "SOMETHING_ELSE"
		with self.assertRaisesRegex(ValueError, "authors parameter"):
			pop.convert_gear(row, 400000)

	# ================
	# test_degree_filter
	#
	# Degree 11 gear never converts, even if a row reaches the converter.
	# ================
	def test_degree_filter(self):
		self.assertEqual(pop.gear_degree(gear_row("ITEM_EVENT_CH_BOW_10_A_RARE", 1, 28)), 10)
		with self.assertRaisesRegex(ValueError, "no import lane"):
			pop.convert_gear(gear_row("ITEM_EVENT_CH_SWORD_11_A_RARE", LATER_DEGREE11, 31), 400000)

	# ================
	# test_withheld_table
	# ================
	def test_withheld_table(self):
		cases = {
			"ITEM_EVENT_PET2_SCROLL_ASS_DINOSAUR_A": "dropped",
			"ITEM_PRE_PET2_SCROLL_ENC_CAT_A": "dropped",
			"ITEM_EVENT_AVATAR_M_NASRUN_UNIQUE": "pending: event Spirit",
			"ITEM_EVENT_AVATAR_W_AMALRUN_UNIQUE": "pending: event Spirit",
			"ITEM_EVENT_AVATAR_M_SPARTA_HAT": "pending: event avatar",
			"ITEM_ETC_E090429_ROC_M": "pending: Roc flag",
			"ITEM_ETC_E090429_GACHA_ROC_W": "pending: Roc flag",
			"ITEM_ETC_E060529_GACHA_GOLDDRAGONFLAG_F": "pending: gold dragon flag",
			"ITEM_ETC_ARCHEMY_MAGICSTONE_LUCK_01": "dropped: shop stone",
			"ITEM_ETC_ARCHEMY_MAGICSTONE_SOLID_10": "dropped: shop stone",
		}
		for code, reason in cases.items():
			self.assertTrue((pop.withheld_reason(code) or "").startswith(reason), code)
		for code in ("ITEM_EVENT_CH_SWORD_01_A_RARE", "ITEM_ETC_E060517_MON_GENERATION_BOX",
				"ITEM_ETC_E060529_GOLDDRAGONFLAG_M", "ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01",
				# The lose set ships as native (owner, 2026-11-28).
				"ITEM_EVENT_SKILLPOINT_SCROLL", "ITEM_EVENT_ARCHEMY_REINFORCE_RATIO_100",
				"ITEM_ETC_SUMMON_FLOWER_05", "ITEM_ETC_WHAN_LOOK_CHANGE_C_PANDA"):
			self.assertIsNone(pop.withheld_reason(code), code)

	# ================
	# test_wrong_machine_refuses
	# ================
	def test_wrong_machine_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), machine="NPC_CH_SOMEONE")
			with self.assertRaisesRegex(ValueError, pop.MACHINE_CODENAME):
				self.run_import(later, native, output, {})

	# ================
	# test_marker
	# ================
	def test_marker(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root))
			summary = self.run_import(later, native, output, {})
			marker = json.loads((output / pop.MARKER).read_text(encoding="utf-8"))
			self.assertEqual(marker["format"], pop.FORMAT)
			self.assertEqual(marker["items"], summary["items"])


if __name__ == "__main__":
	unittest.main()
