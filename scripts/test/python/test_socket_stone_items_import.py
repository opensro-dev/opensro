"""
===========================================================================

test_socket_stone_items_import.py - the socket stones' contract.

Behind SRO_SOCKET_ALCHEMY the import stages the v1.696 socket stones
(54 rows, ITEM_ETC_SOCKET_STONE_<kind>_<grade>, TID 3/3/11/8) and the
two socket tools in their own itemdata shard under marker-kept identities, with the later
client's English names and every row's params intact: the kind label,
the equipment class and the granted-skill codenames the server socket
    10|rules read (#3911). The skills the stones name stage first, in a shard of
their own. A stone miscast, one whose name no text table holds, or one
whose skill the later client lacks, refuses. A switch off reaps exactly
what it added.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_skill_fixtures as fixtures
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from cap110 import cap110_items as items
from cap110 import cap110_skills as skills
from content import later_items_import
from content import socket_stone_items_import as socket_items
from test_styria_items_import import later_row
from vsro import import_vsro_alexandria as tables

# The stone the param test reads back: a weapon stone with the full
# five granted skills.
PARAM_STONE = "ITEM_ETC_SOCKET_STONE_HEAL_E"
MISCAST = "ITEM_ETC_SOCKET_STONE_MPI_A"
UNNAMED = "ITEM_ETC_SOCKET_STONE_HR_F"
STONE_SKILLS = tuple(f"SKILL_{PARAM_STONE}_0{level}" for level in range(1, 6))
STAGED_SKILLS = STONE_SKILLS + (socket_items.MASK_SKILL,)
CAPTURE_SKILL = "SKILL_ITEM_ETC_SOCKET_STONE_CM_G_01"
CAPTURE_STONE = "ITEM_ETC_SOCKET_STONE_CM_G"
CAPTURE_LEVEL = "100"


# ================
# param_row
#
# The param stone as the later client authors it: the kind label, the
# weapon class and its five granted skills, at items.PARAM_FIRST on.
# ================
def param_row(code, identity):
	row = later_row(code, identity, socket_items.STONE_TYPE, "socket_stone_heal.ddj")
	cells = [
		("40", "SOCKET_STONE_HEAL_E"), ("1", "weapon"),
	] + [("0", skill) for skill in STONE_SKILLS]
	for i, (value, label) in enumerate(cells):
		row[items.PARAM_FIRST + 2 * i] = value
		row[items.PARAM_FIRST + 2 * i + 1] = label
	return row


# ================
# SocketStoneItemsImportTest
# ================
class SocketStoneItemsImportTest(unittest.TestCase):
	# ================
	# fixture
	#
	# A fake v1.696 client holding every stone (miscast or unnamed on
	# request), the param stone's skills and a decoy token, and an output
	# tree with one native item.
	# ================
	def fixture(self, base, miscast=None, unnamed=None, codes=STAGED_SKILLS, captions=socket_items.CAPTIONS, stone=None):
		rows = []
		for i, (code, authored) in enumerate(socket_items.SPEC.rows):
			if code == PARAM_STONE:
				rows.append(param_row(code, 26601))
				continue
			if stone and code == stone[items.CODENAME]:
				rows.append(stone)
				continue
			kind = ["3", "3", "1", "1"] if code == miscast else authored
			rows.append(later_row(code, 26000 + i, kind, "socket_stone.ddj"))
		rows.append(later_row("ITEM_ETC_SD_TOKEN_01", 27400, socket_items.STONE_TYPE, "token.ddj"))
		self.media = fixtures.later_media(rows, codes, (f"SN_{unnamed}",), captions)
		return fixtures.variant_tree(base)

	# ================
	# run_import
	# ================
	def run_import(self, later, native, output, flag="on"):
		return fixtures.run_import(socket_items.add_socket_stone_items, socket_items.FLAG, flag, self.media,
			(later, native, output))

	# ================
	# shard_rows
	# ================
	def shard_rows(self, text_root, shard=socket_items.ITEM_SHARD):
		return tables.table_rows((text_root / shard).read_bytes())

	# ================
	# manifest
	# ================
	def manifest(self, text_root):
		return [row[0].lower() for row in self.shard_rows(text_root, "itemdata.txt")]

	# ================
	# test_on_stages_every_stone
	# ================
	def test_on_stages_every_stone(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output)
			self.assertTrue(summary["enabled"])
			want = sorted(code for code, _ in socket_items.SPEC.rows)
			self.assertEqual(sorted(r[items.CODENAME] for r in self.shard_rows(text_root)), want)
			self.assertEqual(sorted(summary["items"]), want)
			self.assertTrue(all(identity > fixtures.NATIVE_ID for identity in summary["items"].values()))
			self.assertEqual(self.manifest(text_root), ["itemdata_5000.txt", socket_items.ITEM_SHARD])

	# ================
	# test_on_keeps_the_stones_params
	#
	# The slice the server rules will read: kind label, equipment class
	# and granted-skill codenames survive staging verbatim.
	# ================
	def test_on_keeps_the_stones_params(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			self.run_import(later, native, output)
			staged = next(r for r in self.shard_rows(text_root) if r[items.CODENAME] == PARAM_STONE)
			params = [staged[items.PARAM_FIRST + i] for i in range(14)]
			self.assertEqual(params, [
				"40", "SOCKET_STONE_HEAL_E", "1", "weapon",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_01",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_02",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_03",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_04",
				"0", "SKILL_ITEM_ETC_SOCKET_STONE_HEAL_E_05",
			])

	# ================
	# test_a_miscast_stone_refuses
	# ================
	def test_a_miscast_stone_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), miscast=MISCAST)
			with self.assertRaisesRegex(ValueError, f"socket stone row {MISCAST} is not of type 3/3/11/8"):
				self.run_import(later, native, output)

	# ================
	# test_a_stone_without_a_name_text_refuses
	#
	# The later Media text tables hold no stone names; an on-build
	# against a tree that lacks them stops here, never staging a
	# nameless item (where they are sourced is the next slice's first
	# question).
	# ================
	def test_a_stone_without_a_name_text_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), unnamed=UNNAMED)
			with self.assertRaisesRegex(ValueError, f"missing equipment names: \\['SN_{UNNAMED}'\\]"):
				self.run_import(later, native, output)

	# ================
	# test_on_stages_the_stones_skills_and_their_names
	# ================
	def test_on_stages_the_stones_skills_and_their_names(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			summary = self.run_import(later, native, output)
			self.assertEqual(sorted(summary["skills"]), sorted(STAGED_SKILLS))
			staged = {row[3]: int(row[1]) for row in self.shard_rows(text_root, socket_items.SKILL_SHARD)}
			self.assertEqual(staged, summary["skills"])
			self.assertEqual(self.shard_rows(text_root, socket_items.CHARACTER_SHARD), [])
			names = {row[1] for row in self.shard_rows(text_root, later_items_import.NAME_TABLE)}
			self.assertLessEqual({"SN_" + code for code in STAGED_SKILLS}, names)

	# ================
	# test_a_skill_the_client_lacks_refuses
	# ================
	def test_a_skill_the_client_lacks_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), codes=STONE_SKILLS[:-1] + (socket_items.MASK_SKILL,))
			with self.assertRaisesRegex(ValueError, STONE_SKILLS[-1]):
				self.run_import(later, native, output)

	# ================
	# capture_rows
	#
	# The transformation stone's skill as an import stages it, the later
	# client's naming the item filled.
	# ================
	def capture_rows(self, base, filled, runs=1):
		stone = later_row(CAPTURE_STONE, 26700, socket_items.STONE_TYPE, "socket_stone.ddj")
		stone[items.PARAM_FIRST + 2 * socket_items.FIRST_SKILL_PARAM + 1] = CAPTURE_SKILL
		authored = fixtures.named_skill_row

		def capture_row(identity, code):
			row = authored(identity, code)
			if code == CAPTURE_SKILL:
				row[skills.FIRST_PARAMETER:skills.CAPTURE_ITEM + 1] = [skills.CAPTURE_TAG, CAPTURE_LEVEL, filled]
			return row

		with mock.patch.object(fixtures, "named_skill_row", capture_row):
			later, native, output, text_root = self.fixture(base, codes=STAGED_SKILLS + (CAPTURE_SKILL,), stone=stone)
		for _ in range(runs):
			summary = self.run_import(later, native, output)
		rows = {row[skills.CODENAME]: row for row in self.shard_rows(text_root, socket_items.SKILL_SHARD)}
		return summary, rows[CAPTURE_SKILL][skills.FIRST_PARAMETER:skills.CAPTURE_ITEM + 1]

	# ================
	# test_the_transformation_stone_fills_the_staged_mask
	#
	# The build gives the mask an id of its own, on a rebuild too.
	# ================
	def test_the_transformation_stone_fills_the_staged_mask(self):
		for runs in (1, 2):
			with tempfile.TemporaryDirectory() as root:
				summary, words = self.capture_rows(Path(root), socket_items.MASK_LATER_ID, runs)
				mask = str(summary["items"][socket_items.MASK])
				self.assertNotEqual(mask, socket_items.MASK_LATER_ID)
				self.assertEqual(words, [skills.CAPTURE_TAG, CAPTURE_LEVEL, mask])

	# ================
	# test_a_capture_skill_of_another_item_refuses
	# ================
	def test_a_capture_skill_of_another_item_refuses(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, CAPTURE_SKILL + " fills item 10364"):
				self.capture_rows(Path(root), "10364")

	# ================
	# test_on_carries_the_clients_socket_words
	# ================
	def test_on_carries_the_clients_socket_words(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, text_root = self.fixture(Path(root))
			self.run_import(later, native, output)
			words = {row[1]: row[8] for row in self.shard_rows(text_root, later_items_import.UI_TABLE)}
			for symbol in socket_items.CAPTIONS:
				self.assertEqual(words[symbol], "English " + symbol)
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root), captions=socket_items.CAPTIONS[1:])
			with self.assertRaisesRegex(ValueError, socket_items.CAPTIONS[0]):
				self.run_import(later, native, output)

	# ================
	# test_a_rebuild_changes_nothing_and_off_restores_the_tree
	# ================
	def test_a_rebuild_changes_nothing_and_off_restores_the_tree(self):
		with tempfile.TemporaryDirectory() as root:
			later, native, output, _ = self.fixture(Path(root))
			before = fixtures.tree_files(output)
			self.run_import(later, native, output)
			staged = fixtures.tree_files(output)
			self.assertNotEqual(staged, before)
			self.run_import(later, native, output)
			self.assertEqual(fixtures.tree_files(output), staged)
			self.assertEqual(self.run_import(None, native, output, ""), {"enabled": False, "skills": {}})
			self.assertEqual(fixtures.tree_files(output), before)


if __name__ == "__main__":
	unittest.main()
