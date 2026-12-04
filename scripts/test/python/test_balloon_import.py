"""
===========================================================================

test_balloon_import.py - the mall balloon import (#4668)

The balloon half of the mall avatar import: selection and family, the
paired model resources, the buff-skill shard and its index line, the
balloon mall tab and its label, and the off path taking them back out.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import later_fixtures
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from avatars import mall_avatar_import as importer
from avatars.balloon_import import SKILL_DESCRIPTION_KEYS, SKILL_NAME_KEY
from cap110 import cap110_items as items
from cap110 import cap110_skills as skills
from test_cap110_items import archive_bytes, utf16
from test_mall_avatar_import import FIRST_ID, avatar, native_row


# ================
# balloon
#
# One later mall balloon row: the balloon item type, no authored worn
# model, the drop box and icon, and its buff skill in the parameter cell
# the summon scrolls use for their creature.
# ================
def balloon(code, identity, skill):
	row = avatar(code, identity)
	row[9:13] = ["3", "3", "13", "1"]
	row[52:55] = ["xxx", "item/etc/drop_ch_eventbox.bsr", "item/etc/mall_balloon_a_edenp_dmg_up.ddj"]
	row[items.PARAM_DESCRIPTION] = skill
	return row


# ================
# balloon_skill
# ================
def balloon_skill(code, identity):
	row = ["0"] * skills.SKILL_COLUMNS
	row[skills.SERVICE], row[skills.IDENTITY], row[skills.CODENAME] = "1", str(identity), code
	row[SKILL_NAME_KEY] = "SN_" + code
	for column in SKILL_DESCRIPTION_KEYS:
		row[column] = "SD_" + code
	return row


BALLOON_CODE = "ITEM_MALL_BALLOON_A_EDENP_DMG_UP"
BALLOON_SKILL = "SKILL_MALL_BALLOON_A_EDENP_DMG_UP_01"
BALLOON_ID = FIRST_ID + 20
BALLOON_SKILL_ID = 31165


class BalloonTests(unittest.TestCase):
	# ================
	# test_balloons_are_selected_with_their_kind_and_family
	# ================
	def test_balloons_are_selected_with_their_kind_and_family(self):
		rows = [
			balloon(BALLOON_CODE, BALLOON_ID, BALLOON_SKILL),
			balloon("ITEM_EVENT_BALLOON_A_EDENP_DMG_UP", BALLOON_ID + 1, BALLOON_SKILL),
			avatar("ITEM_MALL_AVATAR_M_TURKEY", BALLOON_ID + 2),
		]
		added, summary = importer.select_avatars([native_row(10)], rows)
		codes = {row[items.CODENAME] for row in added}
		self.assertIn(BALLOON_CODE, codes)
		self.assertNotIn("ITEM_EVENT_BALLOON_A_EDENP_DMG_UP", codes)
		self.assertEqual(importer.avatar_kind(BALLOON_CODE), "balloon")
		self.assertEqual(importer.avatar_kind("ITEM_MALL_BALLOON_B_ROC_STR"), "balloon")
		self.assertEqual(importer.balloon_family("ITEM_MALL_BALLOON_B_ROC_STR"), "roc")
		self.assertTrue(importer.is_balloon(added[0]) or importer.is_balloon(added[1]))

	# ================
	# test_balloon_resources_are_the_family_pair
	# ================
	def test_balloon_resources_are_the_family_pair(self):
		row = balloon(BALLOON_CODE, BALLOON_ID, BALLOON_SKILL)
		paths = {"res/item/etc/mall_balloon_l_edenp.bsr", "res/item/etc/mall_balloon_r_edenp.bsr", "res/item/etc/drop_ch_eventbox.bsr"}
		archives = {"Data": (b"", paths), "Media": (b"", {"icon/item/etc/mall_balloon_a_edenp_dmg_up.ddj"})}
		missing = importer.resource_check(archives, {"Data": set(), "Media": set()})
		self.assertEqual(missing(row), [])
		paths.remove("res/item/etc/mall_balloon_l_edenp.bsr")
		self.assertEqual(missing(row), ["model"])

	# ================
	# test_balloon_left_rows_name_the_other_half
	# ================
	def test_balloon_left_rows_name_the_other_half(self):
		row = balloon("ITEM_MALL_BALLOON_A_MUJIGI_DMG_UP", BALLOON_ID, "SKILL_MALL_BALLOON_A_MUJIGI_DMG_UP_01")
		left = importer.balloon_left_rows([row])
		self.assertEqual(left[0][items.MODEL], "item\\etc\\mall_balloon_l_mujigi.bsr")
		self.assertEqual(row[items.MODEL], "xxx")
		self.assertEqual(importer.BALLOON_MODEL.format(family="mujigi"), "item\\etc\\mall_balloon_r_mujigi.bsr")

	# ================
	# test_balloon_listing_uses_the_balloon_tab_at_the_attach_tier
	# ================
	def test_balloon_listing_uses_the_balloon_tab_at_the_attach_tier(self):
		package = "PACKAGE_" + BALLOON_CODE[5:]
		later = {name: [] for name, _ in importer.MALL_TABLES}
		later["refpackageitem.txt"].append(["1", "15", "70010", package, "32", "EXPAND_TERM_ALL", "SN_" + BALLOON_CODE, "SN_" + BALLOON_CODE + "_TT_DESC", "icon.ddj"] + ["-1", "xxx"] * 4)
		later["refscrapofpackageitem.txt"].append(["1", "15", package, BALLOON_CODE] + ["0"] * 16 + ["-1", "xxx"] * 4 + ["80010"])
		later["refpricepolicyofitem.txt"].append(["1", "15", package, "2", "0", "999"] + ["-1", "xxx"] * 4)
		later["refshopgoods.txt"].append(["1", "15", importer.BALLOON_TAB, package, "3"] + ["-1", "xxx"] * 4)
		current = {name: [] for name, _ in importer.MALL_TABLES}
		rows, summary = importer.mall_rows(later, [balloon(BALLOON_CODE, BALLOON_ID, BALLOON_SKILL)], current, {1})
		self.assertEqual(summary["listed"], 1)
		self.assertEqual(rows["refshopgoods.txt"][0][importer.GOODS_TAB], importer.BALLOON_TAB)
		price = rows["refpricepolicyofitem.txt"][0]
		self.assertEqual(price[:5], ["1", "11", package, "2", "15"])

	# ================
	# test_balloon_tab_is_carried_once
	# ================
	def test_balloon_tab_is_carried_once(self):
		later = [["1", "15", "4425", importer.BALLOON_TAB, "MALL_AVATAR_GROUP1", importer.BALLOON_LABEL, "xxx"]]
		current = [["1", "11", "1982", "MALL_AVATAR_HAT", "MALL_AVATAR_GROUP1", "UIIT_STT_SILKMALL_HAT", "xxx"]]
		row = importer.carried_tab(current, later, importer.BALLOON_TAB)
		self.assertEqual(row[importer.TAB_CODE], importer.BALLOON_TAB)
		self.assertEqual(row[5], importer.BALLOON_LABEL)
		self.assertIsNone(importer.carried_tab(current + [row], later, importer.BALLOON_TAB))

	# ================
	# stage
	#
	# A native tree and a later client holding one balloon, its skill,
	# its mall listing, tab and label.
	# ================
	def stage(self, root):
		native, output, later = root / "native", root / "variant", root / "later"
		(pk2_fixture.variant_text(output)).mkdir(parents=True)
		later.mkdir()
		item_index = later_fixtures.index("itemdata_5000.txt")
		skill_index = later_fixtures.index("skilldata_5000.txt")
		base = {"itemdata.txt": item_index, "itemdata_5000.txt": utf16([native_row(10)])}
		base["skilldata.txt"] = skill_index
		base["skilldata_5000.txt"] = utf16([balloon_skill("SKILL_NATIVE_ONE", 1)])
		base["textdataname.txt"] = utf16([])
		for name, _ in importer.MALL_TABLES:
			base[name] = utf16([])
		base[importer.SHOP_TAB_TABLE] = utf16([["1", "11", "1982", "MALL_AVATAR_HAT", "MALL_AVATAR_GROUP1", "UIIT_STT_SILKMALL_HAT"]])
		base["textuisystem.txt"] = utf16([["1", "UIIT_STT_SILKMALL", "ko", "", "", "cn", "tw", "ja", "Item Mall", "vi"]])
		row = balloon(BALLOON_CODE, BALLOON_ID, BALLOON_SKILL)
		skill = balloon_skill(BALLOON_SKILL, BALLOON_SKILL_ID)
		texts = [
			["1", row[5], "ko", "", "tw", "cn", "de", "ja", "Eden Balloon", "vi"],
			["1", "SN_" + BALLOON_SKILL, "ko", "", "tw", "cn", "de", "ja", "Eden Balloon Buff", "vi"],
			["1", "SD_" + BALLOON_SKILL, "ko", "", "tw", "cn", "de", "ja", "Buff text", "vi"],
		]
		package = "PACKAGE_" + BALLOON_CODE[5:]
		files = {
			"itemdata.txt": item_index, "itemdata_5000.txt": utf16([row]),
			"skilldata.txt": skill_index, "skilldata_5000.txt": utf16([skill]),
			"textdata_equip&skill.txt": utf16(texts),
			"textdata_object.txt": utf16([]), "textdata_new.txt": utf16([]),
			"refpackageitem.txt": utf16([["1", "15", "70010", package, "32", "EXPAND_TERM_ALL", "SN_" + BALLOON_CODE, "SN_" + BALLOON_CODE + "_TT_DESC", "icon.ddj"] + ["-1", "xxx"] * 4]),
			"refscrapofpackageitem.txt": utf16([["1", "15", package, BALLOON_CODE] + ["0"] * 16 + ["-1", "xxx"] * 4 + ["80010"]]),
			"refpricepolicyofitem.txt": utf16([["1", "15", package, "2", "0", "999"] + ["-1", "xxx"] * 4]),
			"refshopgoods.txt": utf16([["1", "15", importer.BALLOON_TAB, package, "0"] + ["-1", "xxx"] * 4]),
			importer.SHOP_TAB_TABLE: utf16([["1", "15", "4425", importer.BALLOON_TAB, "MALL_AVATAR_GROUP1", importer.BALLOON_LABEL, "xxx"]]),
			"textuisystem.txt": utf16([["1", importer.BALLOON_LABEL, "ko", "", "tw", "cn", "de", "ja", "Balloon", "vi"]]),
		}
		(later / "Media.pk2").write_bytes(archive_bytes(files))
		(later / "Data.pk2").write_bytes(archive_bytes({}))
		(later / "Particles.pk2").write_bytes(archive_bytes({}))
		pk2_fixture.native_client(native, pk2_fixture.text_files(base))
		return native, output, later

	# ================
	# table
	# ================
	def table(self, native, output, name):
		return importer.tables.table_rows(pk2_fixture.read_variant(native, output, pk2_fixture.text_path(name)))

	# ================
	# test_build_imports_the_balloon_its_skill_and_its_tab
	# ================
	def test_build_imports_the_balloon_its_skill_and_its_tab(self):
		with tempfile.TemporaryDirectory() as folder:
			native, output, later = self.stage(Path(folder))
			patched = (
				patch.object(importer.shared, "copy_asset_closure", return_value=[]),
				patch.object(importer, "resource_check", return_value=lambda row: []),
			)
			closure, check = patched
			with closure, check:
				summary = importer.add_avatars(later, native, output)
				self.assertEqual(summary["balloons"], 1)
				self.assertEqual(summary["skills"]["added"], 1)
				self.assertEqual(summary["skills"]["idMap"][BALLOON_SKILL], {"source": BALLOON_SKILL_ID, "target": BALLOON_SKILL_ID})
				items_shard = self.table(native, output, importer.OUTPUT_SHARD)
				self.assertEqual(items_shard[0][items.MODEL], "item\\etc\\mall_balloon_r_edenp.bsr")
				skill_rows = self.table(native, output, importer.BALLOON_SKILL_SHARD)
				self.assertEqual(skill_rows[0][skills.CODENAME], BALLOON_SKILL)
				self.assertEqual(skill_rows[0][skills.IDENTITY], str(BALLOON_SKILL_ID))
				index = pk2_fixture.read_variant(native, output, pk2_fixture.text_path(importer.SKILL_INDEX)).decode("utf-16")
				self.assertIn(importer.BALLOON_SKILL_SHARD, index)
				goods = self.table(native, output, "refshopgoods.txt")
				self.assertEqual(goods[0][importer.GOODS_TAB], importer.BALLOON_TAB)
				tabs = {row[importer.TAB_CODE] for row in self.table(native, output, importer.SHOP_TAB_TABLE)}
				self.assertIn(importer.BALLOON_TAB, tabs)
				labels = {row[1]: row[8] for row in self.table(native, output, "textuisystem.txt") if len(row) > 8}
				self.assertEqual(labels[importer.BALLOON_LABEL], "Balloon")
				with patch.dict(os.environ, {importer.FLAG: "off"}):
					self.assertFalse(importer.add_avatars(later, native, output)["enabled"])
				self.assertFalse((pk2_fixture.variant_text(output) / importer.BALLOON_SKILL_SHARD).exists())
				index = pk2_fixture.read_variant(native, output, pk2_fixture.text_path(importer.SKILL_INDEX)).decode("utf-16")
				self.assertNotIn(importer.BALLOON_SKILL_SHARD, index)

if __name__ == "__main__":
	unittest.main()
