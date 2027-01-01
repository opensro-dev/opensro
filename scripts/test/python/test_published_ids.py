"""
===========================================================================

test_published_ids.py - released ids stay with their codes (#3815)

A full variant build numbers its imports afresh, so a flag that adds rows
to an early importer moved every later importer's ids. These pin the rule
published_ids owns and the refresh tool that writes its pin.

===========================================================================
"""
import os
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import json
import random
import tempfile
import unittest
from pathlib import Path

from cap110 import cap110_items as items
from core import game_tree
from core import pin_published_identities as pin_tool
from core import published_ids
from test_cap110_items import weapon


class PublishedIdsTest(unittest.TestCase):
	# ================
	# test_a_flag_that_adds_an_early_code_moves_no_released_id
	#
	# #3815: SRO_ROC's armour took the ids an import after it had shipped.
	# Under the pin the released codes keep theirs and the newcomer goes
	# above every released id.
	# ================
	def test_a_flag_that_adds_an_early_code_moves_no_released_id(self):
		pinned = {"ITEM_HONOR_A": 501, "ITEM_HONOR_B": 502, "ITEM_STONE": 503}
		fresh = published_ids.allocate(published_ids.OBJECTS, {500}, ["ITEM_ROC", "ITEM_HONOR_A", "ITEM_HONOR_B"], {},
			pinned)
		self.assertEqual(fresh, {"ITEM_ROC": 504, "ITEM_HONOR_A": 501, "ITEM_HONOR_B": 502})
		# Without the pin a fresh build hands 501 to the newcomer.
		self.assertEqual(published_ids.allocate(published_ids.OBJECTS, {500}, ["ITEM_ROC", "ITEM_HONOR_A"], {}, {}),
			{"ITEM_ROC": 501, "ITEM_HONOR_A": 502})

	# ================
	# test_overlay_drops_a_previous_id_the_pin_gives_another_code
	# ================
	def test_overlay_drops_a_previous_id_the_pin_gives_another_code(self):
		pinned = {"A": 10, "OTHER": 11}
		held, merged = published_ids.overlay(pinned, ["A", "B"], {11}, {"A": 20, "B": 10, "C": 30})
		# 11 is already in the tree, so it is not held twice.
		self.assertEqual(held, set())
		self.assertEqual(merged, {"A": 10, "C": 30})
		held, _ = published_ids.overlay(pinned, ["A"], set(), {})
		self.assertEqual(held, {11})

	# ================
	# test_a_collide_refusal_names_the_codes
	#
	# The refusal once said only "published identities collide"; a release
	# had to be rerun by hand to learn the eight Qin-Shi species behind it.
	# ================
	def test_a_collide_refusal_names_the_codes(self):
		with self.assertRaisesRegex(ValueError, r"MOB_B=7 \(already taken\), MOB_C=8 \(also MOB_A\)"):
			published_ids.allocate_identities({7}, ["MOB_D"], {"MOB_A": 8, "MOB_B": 7, "MOB_C": 8})

	# ================
	# test_a_pinned_live_collision_stays_with_the_item
	#
	# r202 shipped five ids under a monster and a pet scroll at once, and
	# the client keeps one object per id (#3994). The refresh settles it in
	# the pin: the scroll a player can hold keeps the id, the monster moves
	# into "former" and is numbered afresh, and an unsettled pin refuses.
	# ================
	def test_a_pinned_live_collision_stays_with_the_item(self):
		pin = {"format": published_ids.PIN_FORMAT, "characters": {"MOB_ARABIA_MUSTAFA": 50331, "MOB_OTHER": 50330},
			"items": {"ITEM_PRE_COS_P_TOGUIDOL_SCROLL": 50331}}
		settled = published_ids.settle_shared(pin)
		self.assertEqual(settled["characters"], {"MOB_OTHER": 50330})
		self.assertEqual(settled["former"], {"characters": {"MOB_ARABIA_MUSTAFA": [50331]}})
		self.assertEqual(published_ids.settle_shared(settled), settled)
		with tempfile.TemporaryDirectory() as folder:
			path = Path(folder) / "pin.json"
			saved = os.environ[published_ids.PIN_VARIABLE]
			os.environ[published_ids.PIN_VARIABLE] = str(path)
			try:
				path.write_text(json.dumps(pin), encoding="utf-8")
				with self.assertRaises(ValueError):
					published_ids.published(published_ids.OBJECTS)
				path.write_text(json.dumps(settled), encoding="utf-8")
				pinned = published_ids.published(published_ids.OBJECTS)
				self.assertEqual(pinned, {"MOB_OTHER": 50330, "ITEM_PRE_COS_P_TOGUIDOL_SCROLL": 50331})
				self.assertEqual(published_ids.former_ids("characters"), {"MOB_ARABIA_MUSTAFA": [50331]})
				# Whichever importer runs first, the monster never takes 50331.
				monsters = published_ids.allocate(published_ids.OBJECTS, set(), ["MOB_ARABIA_MUSTAFA"], {}, pinned)
				self.assertEqual(monsters, {"MOB_ARABIA_MUSTAFA": 50332})
				scrolls = published_ids.allocate(published_ids.OBJECTS, {50332}, ["ITEM_PRE_COS_P_TOGUIDOL_SCROLL"], {},
					pinned)
				self.assertEqual(scrolls, {"ITEM_PRE_COS_P_TOGUIDOL_SCROLL": 50331})
			finally:
				os.environ[published_ids.PIN_VARIABLE] = saved
		# Two items under one id has no holder to prefer, so it refuses.
		with self.assertRaises(ValueError):
			published_ids.settle_shared({**pin, "items": {"ITEM_PRE_COS_P_TOGUIDOL_SCROLL": 50331, "ITEM_TWIN": 50331}})
		# A kept id another row of the tree holds still refuses.
		with self.assertRaises(ValueError):
			published_ids.allocate(published_ids.OBJECTS, {7}, ["A"], {}, {"A": 7})

	# ================
	# test_a_remembered_id_the_tree_holds_moves_unless_released
	#
	# rel-758af8655: two imports remembered one skill id, and the refusal
	# stopped the build. allocate_unheld moves the unreleased one; a
	# released id a tree row holds still refuses.
	# ================
	def test_a_remembered_id_the_tree_holds_moves_unless_released(self):
		got = published_ids.allocate_unheld(published_ids.SKILLS, {700}, ["PSKILL_FOX"], {"PSKILL_FOX": 700}, {})
		self.assertEqual(got, {"PSKILL_FOX": 701})
		with self.assertRaises(ValueError):
			published_ids.allocate(published_ids.SKILLS, {700}, ["PSKILL_FOX"], {"PSKILL_FOX": 700}, {})
		with self.assertRaises(ValueError):
			published_ids.allocate_unheld(published_ids.SKILLS, {700}, ["SKILL_LEARNED"], {}, {"SKILL_LEARNED": 700})

	# ================
	# test_occupied_objects_reads_every_object_table
	#
	# #3994: the gears stones read the item tables alone and took the fox
	# pets' character ids. Every object table counts; the asker's own
	# shard and the manifests do not.
	# ================
	# test_allocate_asks_the_pin_and_numbers_as_the_whole_set_did
	#
	# allocate asks the pin one id at a time (published_ids.Taken) so a
	# variant step keys by the answers it used, not the pin's bytes
	# (#4337). Over random pins, stagings, tree ids and previous maps it
	# numbers exactly as the whole released set did, and a step that
	# hands out no fresh id never asks for the top id.
	# ================
	def test_allocate_asks_the_pin_and_numbers_as_the_whole_set_did(self):
		def whole_set(pinned, occupied, codes, previous):
			staged = set(codes)
			own = {code: pinned[code] for code in codes if code in pinned}
			held = {identity for code, identity in pinned.items() if code not in staged} - set(occupied) - set(own.values())
			owned = held | set(own.values())
			merged = {code: identity for code, identity in previous.items() if code not in own and identity not in owned}
			merged.update(own)
			return published_ids.allocate_identities(set(occupied) | held, codes, merged)

		generator = random.Random(4337)
		for _ in range(400):
			names = [f"C{index}" for index in range(12)]
			pinned = {code: generator.randint(1, 40) for code in generator.sample(names, generator.randint(0, 8))}
			pinned = {code: identity for identity, code in {identity: code for code, identity in pinned.items()}.items()}
			codes = generator.sample(names, generator.randint(0, 6))
			occupied = set(generator.sample(range(1, 60), generator.randint(0, 6)))
			previous = {code: generator.randint(41, 80) for code in codes if generator.random() < 0.5}
			try:
				expected = whole_set(pinned, occupied, codes, previous)
			except ValueError:
				expected = ValueError
			published_ids.start_recording()
			try:
				view = published_ids.PinView(pinned, "objects")
				got = published_ids.allocate(published_ids.OBJECTS, occupied, codes, previous, view)
			except ValueError:
				got = ValueError
			asked = published_ids.stop_recording()
			self.assertEqual(got, expected, (pinned, codes, occupied, previous))
			if got is not ValueError and set(got.items()) <= set(previous.items()) | set(pinned.items()):
				self.assertNotIn("top", {kind for _, kind, _ in asked}, (pinned, codes, occupied, previous))

	# ================
	# test_the_gate_band_keys_by_the_ids_under_its_limit
	#
	# The gate imports test building ids only, all under the server's
	# limit, so they ask the pin for the ids under it: a release that pins
	# an item above the band leaves their key, one inside it moves it
	# (#4337). Taken whole, every release reran four steps.
	# ================
	def test_the_gate_band_keys_by_the_ids_under_its_limit(self):
		with tempfile.TemporaryDirectory() as folder:
			path = Path(folder) / "pin.json"
			saved = os.environ[published_ids.PIN_VARIABLE]
			os.environ[published_ids.PIN_VARIABLE] = str(path)

			def write(items):
				path.write_text(json.dumps({"format": published_ids.PIN_FORMAT, "items": items}), encoding="utf-8")

			try:
				write({"AVATAR": 27751, "LATER": 60000})
				published_ids.start_recording()
				taken = published_ids.taken_objects(game_tree.files_tree(Path(folder) / "none"), below=50000)
				asked = published_ids.stop_recording()
				self.assertEqual(taken, {27751})
				self.assertEqual({kind for _, kind, _ in asked}, {"below"})
				key = published_ids.observation_key(asked)
				write({"AVATAR": 27751, "LATER": 60000, "NEXT": 60001})
				self.assertEqual(published_ids.observation_key(asked), key)
				write({"AVATAR": 27751, "LATER": 60000, "GATE": 27760})
				self.assertNotEqual(published_ids.observation_key(asked), key)
			finally:
				os.environ[published_ids.PIN_VARIABLE] = saved

	# ================
	def test_occupied_objects_reads_every_object_table(self):
		with tempfile.TemporaryDirectory() as folder:
			root = Path(folder) / game_tree.TEXTDATA_FOLDER
			root.mkdir(parents=True)
			tree = lambda: game_tree.files_tree(folder)
			(root / "itemdata.txt").write_text("itemdata_5000.txt\n", encoding="utf-8")
			(root / "itemdata_5000.txt").write_text("1\t10\tITEM_A\n", encoding="utf-8")
			(root / "characterdata_130000.txt").write_text("1\t50853\tCOS_P_FOX_001\n", encoding="utf-8")
			(root / "teleportbuilding.txt").write_text("1\t27751\tSTORE_GATE\n", encoding="utf-8")
			(root / "itemdata_190000.txt").write_text("1\t50854\tITEM_STONE\n", encoding="utf-8")
			(root / "skilldata_5000.txt").write_text("1\t99\tSKILL_X\n", encoding="utf-8")
			self.assertEqual(published_ids.occupied_objects(tree(), ("ITEMDATA_190000.txt",)), {10, 50853, 27751})
			stones = published_ids.allocate(published_ids.OBJECTS, published_ids.occupied_objects(tree(), ("itemdata_190000.txt",)),
				["ITEM_STONE"], {}, {})
			self.assertEqual(stones, {"ITEM_STONE": 50854})
			self.assertEqual(published_ids.shared_objects(tree()), {})
			(root / "itemdata_190000.txt").write_text("1\t50853\tITEM_STONE\n", encoding="utf-8")
			self.assertEqual(published_ids.shared_objects(tree()), {50853: ["COS_P_FOX_001", "ITEM_STONE"]})

	# ================
	# test_equipment_keeps_released_ids_across_the_roc_flag
	# ================
	def test_equipment_keeps_released_ids_across_the_roc_flag(self):
		# The Roc's piece sorts after the sword, as ITEM_ROC_ sorts last.
		roc = weapon("ITEM_ROC_CH_M_CLOTHES_AA_SET", 60, item_class=30)
		roc[items.TYPE_THIRD], roc[items.TYPE_FOURTH] = "1", "5"
		piece = weapon("ITEM_CH_M_HEAVY_10_BA_A", 50)
		piece[items.TYPE_THIRD] = "3"
		_, off = items.merge_equipment([], [roc, piece], pinned={"ITEM_CH_M_HEAVY_10_BA_A": 900, "ITEM_EU_GONE": 901})
		self.assertEqual(off["idMap"]["ITEM_CH_M_HEAVY_10_BA_A"]["target"], 900)
		_, on = items.merge_equipment([], [roc, piece], roc=True,
			pinned={"ITEM_CH_M_HEAVY_10_BA_A": 900, "ITEM_EU_GONE": 901})
		self.assertEqual(on["idMap"]["ITEM_CH_M_HEAVY_10_BA_A"]["target"], 900)
		self.assertGreater(on["idMap"][roc[items.CODENAME]]["target"], 901)

	# ================
	# test_the_pin_reads_the_named_file_or_none
	# ================
	def test_the_pin_reads_the_named_file_or_none(self):
		self.assertEqual(published_ids.published(published_ids.OBJECTS), {})
		with tempfile.TemporaryDirectory() as folder:
			path = Path(folder) / "pin.json"
			path.write_text(json.dumps({"format": published_ids.PIN_FORMAT, "items": {"A": 5}, "skills": {"S": 5}}),
				encoding="utf-8")
			saved = os.environ[published_ids.PIN_VARIABLE]
			os.environ[published_ids.PIN_VARIABLE] = str(path)
			try:
				self.assertEqual(published_ids.published(published_ids.OBJECTS), {"A": 5})
				self.assertEqual(published_ids.published(published_ids.SKILLS), {"S": 5})
				path.write_text(json.dumps({"items": {"A": 5}}), encoding="utf-8")
				with self.assertRaises(ValueError):
					published_ids.published(published_ids.OBJECTS)
			finally:
				os.environ[published_ids.PIN_VARIABLE] = saved


	# ================
	# test_a_built_tree_that_moved_a_released_object_is_named
	#
	# #4019: a summoned fox names its pet by id, so a build that numbered a
	# pinned code afresh locked its owner out. moved_objects names the
	# code, its pinned id and its built id; a code at its pinned id and an
	# unpinned code are not named.
	# ================
	def test_a_built_tree_that_moved_a_released_object_is_named(self):
		with tempfile.TemporaryDirectory() as folder:
			path = Path(folder) / "pin.json"
			path.write_text(json.dumps({"format": published_ids.PIN_FORMAT, "release": "abc", "skills": {},
				"characters": {"COS_P_FOX_001": 51295}, "items": {"ITEM_STONE": 50853}}), encoding="utf-8")
			root = Path(folder) / game_tree.TEXTDATA_FOLDER
			root.mkdir(parents=True)
			(root / "itemdata_10000.txt").write_text("1\t50853\tITEM_STONE\n1\t7\tITEM_NEW\n", encoding="utf-8")
			(root / "characterdata_10000.txt").write_text("1\t51295\tCOS_P_FOX_001\n", encoding="utf-8")
			saved = os.environ[published_ids.PIN_VARIABLE]
			os.environ[published_ids.PIN_VARIABLE] = str(path)
			try:
				self.assertEqual(published_ids.moved_objects(game_tree.files_tree(folder)), {})
				(root / "characterdata_10000.txt").write_text("1\t51300\tCOS_P_FOX_001\n", encoding="utf-8")
				self.assertEqual(published_ids.moved_objects(game_tree.files_tree(folder)), {"COS_P_FOX_001": (51295, 51300)})
			finally:
				os.environ[published_ids.PIN_VARIABLE] = saved


class PinToolTest(unittest.TestCase):
	# ================
	# test_a_refresh_keeps_a_dropped_code_and_refuses_a_move
	# ================
	def test_a_refresh_keeps_a_dropped_code_and_refuses_a_move(self):
		self.assertEqual(pin_tool.merge_pin({"OFF": 7, "A": 1}, {"A": 1, "NEW": 2}), {"A": 1, "NEW": 2, "OFF": 7})
		with self.assertRaises(ValueError):
			pin_tool.merge_pin({"A": 1}, {"A": 3})
		with self.assertRaises(ValueError):
			pin_tool.pin_rows([{"codename": "A", "id": 1}, {"codename": "A", "id": 2}])

	# ================
	# test_build_pin_reads_the_three_catalogue_files
	# ================
	def test_build_pin_reads_the_three_catalogue_files(self):
		with tempfile.TemporaryDirectory() as folder:
			for file, key, rows in (("monsters.json", "monsters", [{"codename": "MOB", "id": 3}]),
					("items.json", "items", [{"codename": "ITEM", "id": 4}]),
					("skills.json", "skills", [{"codename": "SKILL", "id": 3}])):
				(Path(folder) / file).write_text(json.dumps({"release": "abc", key: rows}), encoding="utf-8")
			textdata = served_textdata(folder, "1\t3\tMOB\n", "1\t4\tITEM\n")
			document = pin_tool.build_pin(folder, {"items": {"OLD": 9}}, textdata)
		self.assertEqual(document, {"format": published_ids.PIN_FORMAT, "release": "abc",
			"characters": {"MOB": 3}, "items": {"ITEM": 4, "OLD": 9}, "skills": {"SKILL": 3}})

	# ================
	# test_build_pin_pins_every_served_object
	#
	# #4019: the catalogue lists monsters only, so a pet, a gate and an
	# unlisted item a player's records name by id were never pinned and
	# the next full build moved them. The served textdata pins them all,
	# a disabled row too; a code the catalogue numbers differently from
	# the textdata refuses, and a textdata with no object tables refuses
	# rather than pin nothing.
	# ================
	def test_build_pin_pins_every_served_object(self):
		with tempfile.TemporaryDirectory() as folder:
			for file, key, rows in (("monsters.json", "monsters", [{"codename": "MOB", "id": 3}]),
					("items.json", "items", []), ("skills.json", "skills", [])):
				(Path(folder) / file).write_text(json.dumps({"release": "abc", key: rows}), encoding="utf-8")
			textdata = served_textdata(folder, "1\t3\tMOB\n1\t51295\tCOS_P_FOX_001\n0\t51296\tCOS_P_FOX_002\n",
				"1\t50853\tITEM_STONE\n")
			(textdata / "teleportbuilding.txt").write_text("1\t49997\tSTORE_SD_GATE1\n", encoding="utf-8")
			document = pin_tool.build_pin(folder, {}, textdata)
			self.assertEqual(document["characters"],
				{"COS_P_FOX_001": 51295, "COS_P_FOX_002": 51296, "MOB": 3, "STORE_SD_GATE1": 49997})
			self.assertEqual(document["items"], {"ITEM_STONE": 50853})
			with self.assertRaises(ValueError):
				pin_tool.build_pin(folder, {}, served_textdata(folder, "1\t8\tMOB\n", "1\t4\tITEM\n"))
			with self.assertRaises(ValueError):
				pin_tool.build_pin(folder, {}, Path(folder))

	# ================
	# test_build_pin_pins_every_served_skill
	#
	# The catalogue lists the skills a player learns. A monster's skill and a
	# scroll's effect were never pinned, so new rows in an early import moved
	# them: five bosses used the wrong attacks (#7223), and a running effect is
	# saved by its number. A disabled row still holds its number.
	# ================
	def test_build_pin_pins_every_served_skill(self):
		with tempfile.TemporaryDirectory() as folder:
			for file, key, rows in (("monsters.json", "monsters", []), ("items.json", "items", []),
					("skills.json", "skills", [{"codename": "SKILL_LEARNED", "id": 3}])):
				(Path(folder) / file).write_text(json.dumps({"release": "abc", key: rows}), encoding="utf-8")
			textdata = served_textdata(folder, "1\t3\tMOB\n", "1\t4\tITEM\n",
				"1\t3\t0\tSKILL_LEARNED\tx\n1\t35780\t0\tMSKILL_BOSS\tx\n0\t36514\t0\tSKILL_SCROLL\tx\n")
			document = pin_tool.build_pin(folder, {}, textdata)
			self.assertEqual(document["skills"], {"MSKILL_BOSS": 35780, "SKILL_LEARNED": 3, "SKILL_SCROLL": 36514})
			skills = textdata / "skilldata_5000.txt"
			skills.write_text("1\t8\t0\tSKILL_LEARNED\tx\n", encoding="utf-8")
			with self.assertRaises(ValueError):
				pin_tool.build_pin(folder, {}, textdata)
			skills.unlink()
			with self.assertRaises(ValueError):
				pin_tool.build_pin(folder, {}, textdata)

	# ================
	# test_a_refresh_settles_a_shared_id_and_keeps_the_former_map
	#
	# A refresh from a catalogue that still lists a monster on a scroll's
	# id settles it, and the former map of the previous pin carries over.
	# ================
	def test_a_refresh_settles_a_shared_id_and_keeps_the_former_map(self):
		with tempfile.TemporaryDirectory() as folder:
			for file, key, rows in (("monsters.json", "monsters", [{"codename": "MOB", "id": 4}]),
					("items.json", "items", [{"codename": "ITEM", "id": 4}]),
					("skills.json", "skills", [])):
				(Path(folder) / file).write_text(json.dumps({"release": "abc", key: rows}), encoding="utf-8")
			textdata = served_textdata(folder, "1\t7\tNPC\n", "1\t8\tITEM_B\n")
			document = pin_tool.build_pin(folder, {"former": {"characters": {"OLD_MOB": [2]}}}, textdata)
		self.assertEqual(document["characters"], {"NPC": 7})
		self.assertEqual(document["former"], {"characters": {"MOB": [4], "OLD_MOB": [2]}})


# ================
# served_textdata
#
# A served textdata folder under folder with one character shard and one
# item shard holding the given rows.
# ================
def served_textdata(folder, characters, items, skills="1\t3\t0\tSKILL\tx\n"):
	root = Path(folder) / "textdata"
	root.mkdir(exist_ok=True)
	(root / "characterdata_10000.txt").write_text(characters, encoding="utf-8")
	(root / "itemdata_10000.txt").write_text(items, encoding="utf-8")
	(root / "skilldata_5000.txt").write_text(skills, encoding="utf-8")
	return root


if __name__ == "__main__":
	unittest.main()
