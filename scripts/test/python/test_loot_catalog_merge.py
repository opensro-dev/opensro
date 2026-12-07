"""
===========================================================================

test_loot_catalog_merge.py - the ISRO-R / vSRO merge rules of the catalog

Small hand-built sources for each rule generate_loot_catalog.py applies:
class row precedence per level, the live generation of a row, and empty
classes kept only while a lower class can take their roll.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)

import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
from build import generate_loot_catalog as catalog


# ================
# table
#
# A drop source with one class table whose rows are {level: probabilities}.
# ================
def table(width, rows):
	return {"classes": {"Equip": {"width": width, "rows": [[level, p] for level, p in sorted(rows.items())]}}}


# ================
# LootCatalogMergeTest
# ================
class LootCatalogMergeTest(unittest.TestCase):
	# ================
	# test_isro_row_wins_per_level_and_vsro_fills
	# ================
	def test_isro_row_wins_per_level_and_vsro_fills(self):
		drops = {"isro": table(3, {2: [0.0, 0.0, 0.5], 3: [0.0, 0.0, 0.0]}),
			"vsro": table(2, {1: [0.25, 0.0], 2: [0.1, 0.1], 3: [0.0, 0.75]})}
		rows, origins = catalog.merge_class_table(drops, "Equip")
		self.assertEqual(rows[:3], [[0.25, 0.0, 0.0], [0.0, 0.0, 0.5], [0.0, 0.75, 0.0]])
		self.assertEqual(origins["isro"], [[2, 2]])
		self.assertEqual(origins["vsro"], [[1, 1], [3, 3]])
		self.assertEqual(origins["none"], [[4, catalog.CATALOG_LEVELS]])

	# ================
	# test_newest_generation_is_live
	#
	# Two generations of one item and class: the newest-LSN page wins even
	# when it is the disabled one; another class of the item is its own row.
	# ================
	def test_newest_generation_is_live(self):
		def row(klass, lsn, service, absolute):
			return {"item": 7, "codename": "STONE", "class": klass, "service": service, "weight": 30,
				"absolute": absolute, "count": 1, "lsn": lsn}
		rows = [row(4, [10, 2, 1], 1, 0), row(4, [10, 9, 0], 1, 100), row(5, [3, 0, 0], 1, 0)]
		audit = []
		live = catalog.live_generations(rows, audit, "vsro")
		self.assertEqual([(r["class"], r["absolute"]) for r in live], [(4, 100), (5, 0)])
		self.assertEqual(audit, [{"source": "vsro", "item": "STONE", "class": 4, "kept": [1, 30, 100], "older": [[1, 30, 0]]}])
		rows.append(row(5, [4, 0, 0], 0, 0))
		# The newer class-5 generation is disabled; it alone is live.
		self.assertEqual([(r["class"], r["service"]) for r in catalog.live_generations(rows, [], "vsro")], [(4, 1), (5, 0)])
		with self.assertRaises(ValueError):
			catalog.live_generations([row(4, [1, 1, 1], 1, 0), row(4, [1, 1, 1], 1, 100)], [], "vsro")

	# ================
	# test_empty_class_falls_to_a_lower_class_or_is_zeroed
	# ================
	def test_empty_class_falls_to_a_lower_class_or_is_zeroed(self):
		rows = [[0.1, 0.0, 0.2], [0.0, 0.3, 0.0]]
		audit = []
		catalog.drop_itemless_classes("Equip", rows, {2}, audit)
		self.assertEqual(rows, [[0.0, 0.0, 0.2], [0.0, 0.0, 0.0]])
		self.assertEqual(audit, [{"table": "Equip", "class": 0, "fallsTo": None, "levels": [[1, 1]]},
			{"table": "Equip", "class": 1, "fallsTo": None, "levels": [[2, 2]]}])
		rows = [[0.0, 0.0, 0.2]]
		audit = []
		catalog.drop_itemless_classes("Equip", rows, {0}, audit)
		self.assertEqual(rows, [[0.0, 0.0, 0.2]])
		self.assertEqual(audit, [{"table": "Equip", "class": 2, "fallsTo": 0, "levels": [[1, 1]]}])



	# ================
	# test_equipment_row_carries_its_own_group
	#
	# A rare equipment row records ownGroup, the item's own class less
	# one, beside the bucket group class_for() placed it in: the
	# compile-time rebinding can move the bucket, never the item's own
	# class, and the runtime's per-class accounting reads ownGroup.
	# ================
	def test_equipment_row_carries_its_own_group(self):
		items = {"ITEM_CH_SWORD_09_A_RARE": {"id": 1, "type": [3, 1, 6, 2], "rarity": 2,
			"country": 0, "level": 76, "class": 25}}
		row = {"class": -1, "weight": 100, "absolute": 100, "count": 1}
		chosen = {"ITEM_CH_SWORD_09_A_RARE": ("vsro", [row])}
		audit = {"unplacedAssignments": []}
		equipment, consumables = catalog.project_assignments(chosen, items, audit)[:2]
		self.assertEqual(equipment, [{"codename": "ITEM_CH_SWORD_09_A_RARE", "country": 0, "group": 24,
			"ownGroup": 24, "rare": True, "type": "3:1:6:2", "weight": 100, "absolute": 100, "level": 76}])
		self.assertEqual(consumables, [])

	# ================
	# test_mall_stones_never_drop
	#
	# Type 11/7 holds Luck and Steady, which drop with the magic stones, and
	# the Astral, Immortal and repair stones, which the Item Mall sells: a
	# weighted assignment of one of those is refused, never placed.
	# ================
	def test_mall_stones_never_drop(self):
		names = ["ITEM_ETC_ARCHEMY_MAGICSTONE_ASTRAL_01", "ITEM_ETC_ARCHEMY_MAGICSTONE_ATHANASIA_01",
			"ITEM_ETC_ARCHEMY_MAGICSTONE_REPAIR_01"]
		items = {name: {"id": i + 1, "type": [3, 3, 11, 7], "rarity": 0, "country": 0, "level": 0}
			for i, name in enumerate(names)}
		row = {"class": 1, "weight": 300, "absolute": 100, "count": 1}
		chosen = {name: ("vsro", [row]) for name in names}
		audit = {"unplacedAssignments": []}
		equipment, consumables = catalog.project_assignments(chosen, items, audit)[:2]
		self.assertEqual((equipment, consumables), ([], []))
		self.assertEqual(sorted((x["item"], x["reason"]) for x in audit["unplacedAssignments"]),
			[(name, "mall-only-stone") for name in sorted(names)])

if __name__ == "__main__":
	unittest.main()
