"""
===========================================================================
test_cap110_monster_loot.py - the degree 10/11 drop table and its switches.
===========================================================================
"""
import copy
import json
import os
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from cap110 import cap110_monsters as monsters
from cap110 import cap110_monster_loot as loot


# ================
# utf16
# ================
def utf16(rows):
	return b"\xff\xfe" + ("\r\n".join("\t".join(row) for row in rows) + "\r\n").encode("utf-16-le")


# ================
# Cap110MonsterLootTest
# ================
class Cap110MonsterLootTest(unittest.TestCase):

	# ================
	# test_equipment_classes_keep_native_lower_levels
	# ================
	def test_equipment_classes_keep_native_lower_levels(self):
		code = "ITEM_CH_SWORD_11_A"
		item = ["0"] * 160
		item[0], item[2], item[14], item[15], item[33], item[61], item[158] = "1", code, "0", "0", "101", "31", "9"
		item[9:13] = ["3", "1", "6", "2"]
		base = {"equipment.json": {"version": 2, "widths": {"normal": 36, "rare": 60},
			"normal": [[0.0] * 36 for _ in range(180)], "rare": [[0.0] * 60 for _ in range(180)], "items": []},
			"properties.json": {"items": {}, "magic": [], "assignments": []}}
		before = copy.deepcopy(base)
		assignment = {"CodeName128": code, "Service": 1, "Prob_Relative": 100, "Prob_Absolute": 100}
		classes = [{"MonLevel": level, "ProbGroup31": 0.01} for level in range(101, 111)]
		got = loot.compile_field_equipment(base, [item], [assignment], classes, classes)
		self.assertEqual(base, before)
		self.assertEqual(got["Equipment"]["normal"][:100], base["equipment.json"]["normal"][:100])
		self.assertEqual(got["Equipment"]["normal"][109][30], 0.01)
		self.assertEqual(got["Equipment"]["items"][0]["group"], 30)
		with self.assertRaises(ValueError):
			loot.compile_field_equipment(base, [], [assignment], classes, classes)
		with self.assertRaises(ValueError):
			loot.compile_field_equipment(base, [item], [assignment], classes[:-1], classes)

	# ================
	# test_export_without_assignments_stages_the_native_catalog
	#
	# #1745 D3: the pinned export has no drop assignments; the staged
	# catalog is then the native compilation, classes and items unchanged.
	# ================
	def test_export_without_assignments_stages_the_native_catalog(self):
		base = {"equipment.json": {"version": 2, "widths": {"normal": 2, "rare": 2},
			"normal": [[0.0, 0.5]] * 180, "rare": [[0.25, 0.0]] * 180,
			"items": [{"codename": "ITEM_NATIVE", "group": 1}]},
			"properties.json": {"items": {"ITEM_NATIVE": {"codename": "ITEM_NATIVE", "type": [3, 1, 6, 2],
				"country": 0, "rarity": 0, "class": 2, "maxMagic": 4, "extra": 1}}, "magic": [], "assignments": []}}
		# A tree whose item index lists no shard.
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({"itemdata.txt": utf16([])}))
		with tempfile.TemporaryDirectory() as source:
			self.assertFalse(loot.has_assignments(Path(source)))
			with mock.patch.object(loot, "compile_catalogs", return_value=copy.deepcopy(base)):
				self.assertEqual(loot.stage_field_equipment(variant, Path(source)), 1)
		staged = json.loads(variant.read(pk2_fixture.text_path(loot.EQUIPMENT_FILE)))
		self.assertEqual(staged["Equipment"], base["equipment.json"])
		self.assertNotIn("extra", staged["Properties"]["items"]["ITEM_NATIVE"])

	# ================
	# test_client_only_build_mirrors_d10_and_joins_backup_gear
	#
	# #3405: with no export, D11 takes D10's banding over 102-110, the
	# backup's live expansion rows join the installed items only, the
	# rare rows above 94 stay unrollable, and an empty row is refused.
	# ================
	def test_client_only_build_mirrors_d10_and_joins_backup_gear(self):
		normal = [[0.0] * 36 for _ in range(180)]
		for level, groups in ((91, (27,)), (94, (28,)), (95, (28, 29)), (98, (29,)), (101, (29,))):
			for group in groups:
				normal[level - 1][group] = 0.0035
		for level in (92, 93):
			normal[level - 1] = list(normal[90])
		for level in (96, 97):
			normal[level - 1] = list(normal[94])
		for level in (99, 100):
			normal[level - 1] = list(normal[97])
		rows = {r["MonLevel"]: r for r in loot.mirrored_normal_classes(normal)}
		self.assertEqual(rows[101]["ProbGroup30"], 0.0035)
		self.assertEqual(rows[102]["ProbGroup31"], 0.0035)
		self.assertEqual(rows[105]["ProbGroup32"], 0.0035)
		self.assertEqual((rows[106]["ProbGroup32"], rows[106]["ProbGroup33"]), (0.0035, 0.0035))
		self.assertEqual(rows[110]["ProbGroup33"], 0.0035)
		self.assertNotIn(0.0035, [rows[105]["ProbGroup31"], rows[110]["ProbGroup32"]])

		code, missing, older = "ITEM_CH_SWORD_11_A", "ITEM_EU_SWORD_11_A", "ITEM_CH_BLADE_10_A"
		drops = {"assignments": [
			{"service": 1, "codename": code, "item": 1, "weight": 140, "absolute": 100, "class": -1, "lsn": [1]},
			{"service": 1, "codename": missing, "item": 2, "weight": 100, "absolute": 100, "class": -1, "lsn": [1]},
			{"service": 1, "codename": older, "item": 3, "weight": 100, "absolute": 100, "class": -1, "lsn": [1]},
			{"service": 0, "codename": older, "item": 3, "weight": 100, "absolute": 100, "class": -1, "lsn": [2]},
			{"service": 1, "codename": "ITEM_CH_SWORD_09_A", "item": 4, "weight": 100, "absolute": 100,
				"class": -1, "lsn": [1]},
		]}
		got = loot.backup_assignments(drops, {code, older, "ITEM_CH_SWORD_09_A"})
		self.assertEqual(got, [{"CodeName128": code, "Service": 1, "Prob_Relative": 140, "Prob_Absolute": 100}])
		# Armour carries its part code before the grade; it joins like a weapon.
		armour = ("ITEM_CH_M_HEAVY_10_HA_A", "ITEM_EU_W_CLOTHES_10_SA_C_RARE", "ITEM_CH_W_LIGHT_11_AA_A")
		armour_drops = {"assignments": [{"service": 1, "codename": c, "item": 10 + i, "weight": 100, "absolute": 100,
			"class": -1, "lsn": [1]} for i, c in enumerate(armour + ("ITEM_CH_M_HEAVY_09_HA_A",))]}
		joined = loot.backup_assignments(armour_drops, set(armour) | {"ITEM_CH_M_HEAVY_09_HA_A"})
		self.assertEqual([a["CodeName128"] for a in joined], sorted(armour))

		item = ["0"] * 160
		item[0], item[2], item[10], item[33], item[61], item[158] = "1", code, "1", "101", "31", "9"
		item[9:13] = ["3", "1", "6", "2"]
		rare = [[0.0] * 60 for _ in range(180)]
		rare[101][29] = 1e-9
		base = {"equipment.json": {"version": 2, "widths": {"normal": 36, "rare": 60},
			"normal": normal, "rare": rare, "items": []}, "properties.json": {"items": {}, "magic": [], "assignments": []}}
		compiled = loot.compile_field_equipment(base, [item], got, list(rows.values()), loot.authored_classes(rare))
		loot.require_expansion_rows(compiled)
		self.assertGreater(compiled["Equipment"]["normal"][104][31], 0)
		self.assertEqual([i["group"] for i in compiled["Equipment"]["items"]], [30])
		self.assertFalse(any(p > 1e-6 for p in compiled["Equipment"]["rare"][101]))
		compiled["Equipment"]["normal"][104] = [0.0] * 36
		with self.assertRaisesRegex(ValueError, "level 105"):
			loot.require_expansion_rows(compiled)

	# ================
	# test_the_gear_switch_alone_stages_the_drop_table
	#
	# #5013: the gear decides whether its drop table exists. The field
	# monsters need the table as well; with both off a build removes the
	# one an earlier build left.
	# ================
	def test_the_gear_switch_alone_stages_the_drop_table(self):
		normal = [[0.0] * 36 for _ in range(180)]
		for level in range(91, 102):
			normal[level - 1][27] = 0.0035
		base = {"equipment.json": {"version": 2, "widths": {"normal": 36, "rare": 60}, "normal": normal,
			"rare": [[0.0] * 60 for _ in range(180)], "items": []},
			"properties.json": {"items": {}, "magic": [], "assignments": []}}
		with tempfile.TemporaryDirectory() as root:
			native, output = pk2_fixture.native_client(Path(root) / "client" / "native", {}), Path(root) / "output"
			text_root = pk2_fixture.variant_text(output)
			text_root.mkdir(parents=True)
			(text_root / "itemdata.txt").write_bytes(utf16([]))
			staged = text_root / loot.EQUIPMENT_FILE

			# ================
			# build
			# ================
			def build(items, field):
				env = {"SRO_CAP110_ITEMS": items, "SRO_CAP110_MONSTERS": field, monsters.SOURCE_ENV: ""}
				with mock.patch.dict(os.environ, env), mock.patch.object(loot, "compile_catalogs", return_value=base), \
					mock.patch.object(loot, "read_source", return_value={"assignments": []}):
					return loot.add_equipment_loot(native, output)
			for items, field in (("on", ""), ("", "on")):
				with self.subTest(items=items, field=field):
					self.assertEqual(build(items, field), {"enabled": True, "rows": 0, "assignments": "native"})
					rows = json.loads(staged.read_text(encoding="utf-8"))["Equipment"]["normal"]
					self.assertEqual(rows[101][30], 0.0035)
			self.assertEqual(build("", ""), {"enabled": False})
			self.assertFalse(staged.exists())

	# ================
	# test_no_export_names_no_assignments
	# ================
	def test_no_export_names_no_assignments(self):
		self.assertFalse(loot.has_assignments(None))


if __name__ == "__main__":
	unittest.main()
