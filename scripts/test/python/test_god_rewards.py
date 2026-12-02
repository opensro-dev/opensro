"""
===========================================================================
test_god_rewards.py - the Forgotten World's database rewards (#4892).

	The evidence importer keeps the MOB_GOD_ bosses' enabled rules and the
	enabled members of their groups, checks every fixed row's option block,
	and leaves the entry chain's Hole rows to their own importer. The join
	keeps the installed members at their authored weights, lists the rules
	that wait (the 32 talismans, #4898), and writes no file when nothing
	is kept. A rule the server cannot represent or evidence from another
	backup refuses.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import copy
import hashlib
import json
import struct
import tempfile
import unittest
from pathlib import Path

from content import god_rewards as rewards  # noqa: E402
from build import import_god_rewards as evidence  # noqa: E402
from build import import_roc_rewards as roc  # noqa: E402
import later_fixtures  # noqa: E402
from build.import_temple_entry_evidence import FW_DROP_PAIRS  # noqa: E402

# One synthetic SQL row, at a record offset clear of the variable-field
# block the decoder reads.
AT = 96
SHIELD = "ITEM_CH_SHIELD_11_SET_A_RARE"
TALISMAN = "ITEM_TALISMAN_TOGUI_RED_TEARS"


# ================
# row_page
#
# A page holding one record. field, when given, is the row's one variable
# field (a codename, or a fixed row's rent code).
# ================
def row_page(field=None):
	page = bytearray(8192)
	if field is not None:
		encoded = field.encode("ascii")
		struct.pack_into("<H", page, AT + 2, 100)
		struct.pack_into("<H", page, AT + 100, 1)
		struct.pack_into("<H", page, AT + 103, 1)
		struct.pack_into("<H", page, AT + 105, 107 + len(encoded))
		page[AT + 107:AT + 107 + len(encoded)] = encoded
	return page


# ================
# object_page
# ================
def object_page(identity, code):
	page = row_page(code)
	struct.pack_into("<I", page, AT + 8, identity)
	return page


# ================
# fixed_page
# ================
def fixed_page(monster, item, options=b"", rent="xxx"):
	page = row_page(rent)
	struct.pack_into("<II", page, AT + 4, monster, item)
	page[AT + 13] = 0
	page[AT + 14], page[AT + 15] = 1, 1
	struct.pack_into("<f", page, AT + 16, 0.5)
	page[AT + 20:AT + 20 + len(options)] = options
	return page


# ================
# random_page
# ================
def random_page(monster, group, service=1, distinct=0, low=1, high=1, chance=0.5, params=(0, 0)):
	page = bytearray(8192)
	page[AT + 4] = service
	struct.pack_into("<II", page, AT + 5, monster, group)
	page[AT + 13] = distinct
	page[AT + 14], page[AT + 15] = low, high
	struct.pack_into("<f", page, AT + 16, chance)
	struct.pack_into("<II", page, AT + 20, *params)
	return page


# ================
# group_page
# ================
def group_page(group, item, service=1, chance=1.0):
	page = bytearray(8192)
	page[AT + 4] = service
	struct.pack_into("<II", page, AT + 5, group, item)
	struct.pack_into("<f", page, AT + 13, chance)
	return page


# ================
# FakeBackup
#
# Only the reader's seam: raw bytes for the digest and named_rows of
# decoded pages.
# ================
class FakeBackup:
	def __init__(self, objects, fixed=(), random=(), groups=()):
		self.raw = b"fixture-shard"
		self.rows = {"_RefObjCommon": [(0, AT, object_page(identity, code)) for identity, code in objects],
			"_RefMonster_AssignedItemDrop": [(0, AT, page) for page in fixed],
			"_RefMonster_AssignedItemRndDrop": [(0, AT, page) for page in random],
			"_RefDropItemGroup": [(0, AT, page) for page in groups]}

	def named_rows(self, name):
		return iter(self.rows.get(name, ()))


# ================
# item_row
# ================
def item_row(identity, code, types=("3", "1", "6", "2")):
	row = ["0"] * 13
	row[0], row[1], row[2] = "1", str(identity), code
	row[9:13] = types
	return row


# ================
# EvidenceTest
# ================
class EvidenceTest(unittest.TestCase):
	# ================
	# test_the_fixture_keeps_god_and_drops_disabled_and_owned_pairs
	#
	# The entry chain owns exact (monster, item) pairs (#4879). On an owned
	# monster, an owned pair goes and any other fixed row stays.
	# ================
	def test_the_fixture_keeps_god_and_drops_disabled_and_owned_pairs(self):
		owned_monster, owned_item = sorted(FW_DROP_PAIRS)[0]
		backup = FakeBackup(
			objects=[(1, "MOB_GOD_TOGUI_TREASUREBOX_A1"), (2, owned_monster), (3, TALISMAN),
				(4, owned_item), (5, "MOB_RM_ROC"), (6, "ITEM_ROC_CH_M_CLOTHES_AA_SET")],
			fixed=[fixed_page(1, 3), fixed_page(2, 4, options=roc.INSERT_ARTEFACT), fixed_page(2, 3)],
			random=[random_page(1, 6), random_page(1, 7, service=0), random_page(5, 1)],
			groups=[group_page(6, 3), group_page(6, 3, service=0), group_page(7, 6), group_page(1, 6)])
		document = evidence.document(backup)
		self.assertEqual(document["format"], evidence.FORMAT)
		self.assertEqual(document["sha256"], hashlib.sha256(b"fixture-shard").hexdigest())
		self.assertEqual([(row["monster"], row["item"]) for row in document["fixed"]],
			[(owned_monster, TALISMAN), ("MOB_GOD_TOGUI_TREASUREBOX_A1", TALISMAN)])
		self.assertNotIn((owned_monster, owned_item), [(row["monster"], row["item"]) for row in document["fixed"]])
		self.assertEqual([(row["monster"], row["group"]) for row in document["random"]],
			[("MOB_GOD_TOGUI_TREASUREBOX_A1", 6)])
		self.assertEqual(list(document["groups"]), ["6"])
		self.assertEqual(document["groups"]["6"], [{"codename": TALISMAN, "probability": 1.0}])

	# ================
	# test_an_unknown_option_block_refuses
	# ================
	def test_an_unknown_option_block_refuses(self):
		backup = FakeBackup(objects=[(1, "MOB_GOD_TOGUI_TREASUREBOX_A1"), (3, TALISMAN)],
			fixed=[fixed_page(1, 3, options=b"\x01")])
		with self.assertRaisesRegex(ValueError, "unrecognised fixed reward options"):
			evidence.document(backup)
		backup = FakeBackup(objects=[(1, "MOB_GOD_TOGUI_TREASUREBOX_A1"), (3, TALISMAN)],
			fixed=[fixed_page(1, 3, options=roc.INSERT_ARTEFACT)])
		self.assertEqual(evidence.document(backup)["fixed"][0]["options"], "insert-artefact")


# ================
# JoinTest
# ================
class JoinTest(unittest.TestCase):
	# ================
	# evidence
	# ================
	def evidence(self):
		return json.loads(rewards.SOURCE.read_text(encoding="utf-8"))

	# ================
	# assert_authored_members
	#
	# Every named group joins exactly the members the evidence authors,
	# in its order and at their authored weights.
	# ================
	def assert_authored_members(self, rules, source, groups):
		for group in groups:
			authored = [{"Codename": member["codename"], "Probability": member["probability"]}
				for member in source["groups"][group]]
			self.assertEqual(rules["Groups"][str(rewards.GROUP_BASE + int(group))], authored)

	# ================
	# test_the_evidence_is_the_pinned_backup
	# ================
	def test_the_evidence_is_the_pinned_backup(self):
		source = self.evidence()
		self.assertEqual(source["format"], rewards.SOURCE_FORMAT)
		self.assertEqual(source["sha256"], rewards.SOURCE_SHA256)
		self.assertEqual(source["fixed"], [])
		self.assertEqual(len({row["monster"] for row in source["random"]}), 44)
		self.assertEqual(len(source["random"]), 52)
		self.assertEqual({key: len(value) for key, value in source["groups"].items()},
			{"6": 8, "7": 8, "8": 8, "9": 8, "10": 2, "11": 16})

	# ================
	# test_degree_eleven_groups_join_and_the_talismans_wait
	#
	# The variant installs the 18 degree-11 set pieces (SRO_CAP110_ITEMS)
	# and none of the 32 talismans, so the Shipwreck boss's four shield and
	# four weapon rules join and every talisman rule waits.
	# ================
	def test_degree_eleven_groups_join_and_the_talismans_wait(self):
		source = self.evidence()
		installed = {member["codename"]: item_row(at, member["codename"])
			for at, group in enumerate(("10", "11")) for member in source["groups"][group]}
		rules, waiting = rewards.project_rewards(source, installed)
		self.assertEqual([(rule["Monster"], rule["Group"]) for rule in rules["Random"]],
			[(f"MOB_GOD_GHOST_UNDINE_B{n}", group) for n in range(1, 5) for group in (3000010, 3000011)])
		self.assertEqual(sorted(rules["Groups"]), ["3000010", "3000011"])
		self.assertEqual(len(waiting), 44)
		self.assertTrue(all("group " in what for what in waiting))

	# ================
	# test_the_installed_talismans_join_their_44_rules
	#
	# The temple stages the 32 talismans (#4898), so with the degree-11
	# pieces absent their four groups still keep their members: the 44
	# talisman rules join and only the eight rare-set rules wait.
	# ================
	def test_the_installed_talismans_join_their_44_rules(self):
		source = self.evidence()
		installed = {member["codename"]: item_row(at, member["codename"], types=("3", "3", "12", "5"))
			for at, group in enumerate(("6", "7", "8", "9")) for member in source["groups"][group]}
		rules, waiting = rewards.project_rewards(source, installed)
		self.assertEqual(len(rules["Random"]), 44)
		self.assertEqual(sorted(rules["Groups"]), ["3000006", "3000007", "3000008", "3000009"])
		self.assert_authored_members(rules, source, ("6", "7", "8", "9"))
		joined = [member["Codename"] for group in sorted(rules["Groups"]) for member in rules["Groups"][group]]
		self.assertEqual(len(joined), 32)
		self.assertTrue(all(code.startswith("ITEM_TALISMAN_") for code in joined))
		self.assertEqual(len(waiting), 8)
		self.assertTrue(all(what.split("/group ")[1] in ("10", "11") for what in waiting))

	# ================
	# test_the_talismans_and_degree_eleven_join_every_rule
	#
	# Both item layers staged: every one of the 52 rules joins and none
	# waits.
	# ================
	def test_the_talismans_and_degree_eleven_join_every_rule(self):
		source = self.evidence()
		installed = {member["codename"]: item_row(at, member["codename"])
			for at, group in enumerate(("6", "7", "8", "9", "10", "11")) for member in source["groups"][group]}
		rules, waiting = rewards.project_rewards(source, installed)
		self.assertEqual(len(rules["Random"]), 52)
		self.assertEqual(sorted(rules["Groups"]), ["3000006", "3000007", "3000008", "3000009", "3000010", "3000011"])
		self.assert_authored_members(rules, source, ("6", "7", "8", "9", "10", "11"))
		self.assertEqual(waiting, [])

	# ================
	# test_nothing_kept_writes_no_file
	# ================
	def test_nothing_kept_writes_no_file(self):
		with tempfile.TemporaryDirectory() as root:
			text_root = Path(root)
			later_fixtures.write_sharded(text_root, "itemdata.txt", {"itemdata_5000.txt": [item_row(1, "ITEM_ETC_OTHER")]})
			summary = rewards.add_rewards(text_root)
			self.assertEqual(summary["random"], 0)
			self.assertEqual(len(summary["waiting"]), 52)
			self.assertFalse((text_root / rewards.REWARDS_FILE).exists())

	# ================
	# test_installed_members_are_kept_at_their_authored_weights
	# ================
	def test_installed_members_are_kept_at_their_authored_weights(self):
		source = self.evidence()
		installed = [member["codename"] for group in ("10", "11") for member in source["groups"][group]]
		with tempfile.TemporaryDirectory() as root:
			text_root = Path(root)
			later_fixtures.write_sharded(text_root, "itemdata.txt",
				{"itemdata_5000.txt": [item_row(at, code) for at, code in enumerate(installed)]})
			summary = rewards.add_rewards(text_root)
			written = json.loads((text_root / rewards.REWARDS_FILE).read_text(encoding="utf-8"))
			self.assertEqual(summary["random"], 8)
			self.assertEqual(summary["members"], 18)
			self.assertEqual(len(summary["waiting"]), 44)
			self.assertEqual(sorted(written["Groups"]), ["3000010", "3000011"])
			self.assertEqual(written["Groups"]["3000010"][0]["Probability"],
				source["groups"]["10"][0]["probability"])

	# ================
	# test_unrepresentable_rules_and_other_evidence_refuse
	# ================
	def test_unrepresentable_rules_and_other_evidence_refuse(self):
		for mutate, message in (
			(lambda source: source["random"][0].update(params=[1, 0]), "random parameters"),
			(lambda source: source["random"][0].update(min=4, max=3), "out of range"),
			(lambda source: source.update(sha256="0" * 64), "pinned"),
		):
			source = copy.deepcopy(self.evidence())
			mutate(source)
			with self.subTest(message=message), self.assertRaisesRegex(ValueError, message):
				rewards.project_rewards(source, {})
		source = copy.deepcopy(self.evidence())
		source["fixed"] = [{"monster": "MOB_GOD_TOGUI_TREASUREBOX_A1", "item": SHIELD, "plus": 0, "min": 1,
			"max": 1, "probability": 1.0, "rent": "xxx", "options": "insert-artefact"}]
		with self.assertRaisesRegex(ValueError, "options name equipment"):
			rewards.project_rewards(source, {SHIELD: item_row(1, SHIELD)})
