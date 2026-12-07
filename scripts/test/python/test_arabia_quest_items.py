"""
===========================================================================
test_arabia_quest_items.py - the Arabia quests' items (#4134).

They follow the continent's switch, inside its layer.

	py -3 -B -m unittest discover -s scripts/test/python

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
from cap110 import cap110_monsters as monsters
import unittest

from content import alexandria_npcs as characters
from content import arabia_quest_items as quest_items
from cap110 import cap110_items as items
from cap110 import cap110_rewards as rewards
from vsro import import_vsro_alexandria as tables


# ================
# item
#
# A later-client item row of the given kind.
# ================
def item(code, kind=quest_items.QUEST_ITEM_KIND, identity=100, service="1"):
	row = ["0"] * items.ITEM_COLUMNS
	row[items.SERVICE], row[items.IDENTITY], row[items.CODENAME], row[items.PLACEHOLDER_NAME] = service, str(identity), code, "korean"
	row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] = kind
	for column in range(items.PARAM_FIRST, items.PARAM_LAST, items.PARAM_STRIDE):
		row[column], row[column + 1] = "-1", items.UNUSED
	return row


# ================
# indexed
# ================
def indexed(*rows):
	return {row[items.CODENAME]: row for row in rows}


# ================
# ArabiaQuestItemsTest
# ================
class ArabiaQuestItemsTest(unittest.TestCase):
	# ================
	# test_the_continent_switch_decides
	# ================
	def test_the_continent_switch_decides(self):
		self.assertTrue(quest_items.enabled({"SRO_ARABIA": "on"}))
		self.assertTrue(quest_items.enabled({"SRO_ARABIA": "1"}))
		self.assertFalse(quest_items.enabled({"SRO_ARABIA": "off"}))
		self.assertFalse(quest_items.enabled({}))

	# ================
	# test_only_new_arabia_quest_items_are_selected
	# ================
	def test_only_new_arabia_quest_items_are_selected(self):
		later = indexed(item("ITEM_QNO_AR_007_01"), item("ITEM_QNO_AR_006_01"), item("ITEM_QNO_AR_008_01", service="0"),
			item("ITEM_QNO_SD_HW_002_1"), item("ITEM_QNO_AR_009_01"), item("ITEM_ETC_GOLD_01", kind=("3", "3", "5", "0")))
		held = indexed(item("ITEM_QNO_AR_009_01"))
		got = quest_items.select_quest_items(later, held)
		self.assertEqual([row[items.CODENAME] for row in got], ["ITEM_QNO_AR_006_01", "ITEM_QNO_AR_007_01"])

	# ================
	# test_a_row_of_another_kind_refuses
	# ================
	def test_a_row_of_another_kind_refuses(self):
		later = indexed(item("ITEM_QNO_AR_006_01", kind=("3", "3", "11", "4")))
		with self.assertRaises(ValueError):
			quest_items.select_quest_items(later, {})

	# ================
	# test_a_link_to_an_item_the_build_lacks_refuses
	# ================
	def test_a_link_to_an_item_the_build_lacks_refuses(self):
		row = item("ITEM_QNO_AR_006_01")
		row[items.PARAM_FIRST + 1] = "ITEM_UNKNOWN"
		with self.assertRaises(ValueError):
			quest_items.select_quest_items(indexed(row), {})
		held = indexed(item("ITEM_UNKNOWN", kind=("3", "3", "11", "4")))
		self.assertEqual(len(quest_items.select_quest_items(indexed(row), held)), 1)

	# ================
	# test_a_client_without_the_items_refuses
	# ================
	def test_a_client_without_the_items_refuses(self):
		with self.assertRaises(ValueError):
			quest_items.select_quest_items(indexed(item("ITEM_ETC_GOLD_01", kind=("3", "3", "5", "0"))), {})

	# ================
	# test_identities_are_fresh_and_retained_across_rebuilds
	# ================
	def test_identities_are_fresh_and_retained_across_rebuilds(self):
		selected = [item("ITEM_QNO_AR_006_01", identity=40329), item("ITEM_QNO_AR_007_01", identity=40330)]
		first = rewards.convert_rows(selected, {40329, 40330, 41000}, {})
		identities = [int(row[items.IDENTITY]) for row in first]
		self.assertEqual(len(set(identities)), 2)
		self.assertTrue(all(identity not in {40329, 40330, 41000} for identity in identities))
		again = rewards.convert_rows(selected, {40329, 40330, 41000}, {"ITEM_QNO_AR_007_01": identities[1]})
		self.assertEqual(int(again[1][items.IDENTITY]), identities[1])

	# ================
	# test_held_rows_read_the_shards_in_their_disk_case
	#
	# itemdata.txt spells the authored case (ItemData_...) while the
	# archive stores another; the held rows still read, the tree folding
	# the case as the client does.
	# ================
	def test_held_rows_read_the_shards_in_their_stored_case(self):
		encode = lambda rows: b"\xff\xfe" + characters.table_text(rows).encode("utf-16-le")
		shard = encode([["ITEM_QNO_AR_006_01"]])
		variant = pk2_fixture.scratch_variant(self, pk2_fixture.text_files({
			"itemdata.txt": encode([[quest_items.OUTPUT_SHARD.upper()], ["ItemData_90000.txt"]]),
			"itemdata_90000.txt": shard,
		}))
		self.assertEqual(quest_items.held_item_rows(variant), tables.table_rows(shard))

	# ================
	# test_switch_off_drops_the_shard_and_its_index_line
	#
	# The index is read back: a listed but missing shard stops every
	# later read of the tree, so the line must go with the file (#4848).
	# ================
	def test_switch_off_drops_the_shard_and_its_index_line(self):
		variant = pk2_fixture.scratch_variant(self)
		variant.write(pk2_fixture.text_path("itemdata.txt"),
			monsters.encode_rows([["itemdata_5000.txt"], [quest_items.OUTPUT_SHARD]]))
		variant.write(pk2_fixture.text_path(quest_items.OUTPUT_SHARD), b"rows")
		quest_items.remove_owned(variant, {})
		self.assertFalse(variant.exists(pk2_fixture.text_path(quest_items.OUTPUT_SHARD)))
		self.assertEqual(tables.table_rows(variant.read(pk2_fixture.text_path("itemdata.txt"))),
			[["itemdata_5000.txt"]])

	# ================
	# test_the_shard_is_its_own
	# ================
	def test_the_shard_is_its_own(self):
		self.assertNotEqual(quest_items.OUTPUT_SHARD, rewards.OUTPUT_SHARD)
		self.assertEqual(quest_items.OUTPUT_SHARD, "itemdata_200001.txt")
		self.assertTrue(quest_items.MARKER.startswith(".opensro-arabia-"))


if __name__ == "__main__":
	unittest.main()
