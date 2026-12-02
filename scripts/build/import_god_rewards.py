"""
===========================================================================

import_god_rewards.py - the Forgotten World's database rewards, as committed evidence

Port-only, not native. The v1.150 client has none of the Forgotten World
kinds, so the loot snapshot (import_loot_evidence.py) excluded every rule
they own. This keeps the pinned retail v1.188 shard's rules for the
MOB_GOD_ bosses and treasure boxes: the enabled random assignments
(_RefMonster_AssignedItemRndDrop) and the enabled members of the six
groups they name (_RefDropItemGroup), whatever client holds the items
(forgotten-world-drops-v1188.md claims 1 and 2). The GOD build
(god_rewards.py) joins them to the items a variant installs.

The 22 ENVY_DROP Hole fixed rows are the entry chain's (#4879,
import_temple_entry_evidence.py): this importer checks their option block
and leaves exactly those (monster, item) pairs out rather than carrying
them twice.

Run only when updating evidence:

	python -B scripts/build/import_god_rewards.py --vsro <SRO_VT_SHARD.bak>

===========================================================================
"""

import argparse
import hashlib
from pathlib import Path

from build.import_loot_evidence import write_json
from build.import_roc_rewards import read_tables, reward_document
from build.import_temple_entry_evidence import FW_DROP_PAIRS
from build.loot_sql_pages import Backup

OUTPUT = Path(__file__).resolve().parents[1] / "data" / "god" / "rewards-source.json"
FORMAT = "opensro-god-rewards-source-v1"
# The pinned retail v1.188 shard the evidence was read from.
SOURCE_SHA256 = "b4d85a043ebce36c8704768dce0dfa63ff9418c8489241d8441b7902e28fa37a"
# This retail backup differs from the older loot snapshot source: its
# _RefObjCommon Service is INT32, so ID is at +8, not +4.
OBJECT_ID_OFFSET = 8


# ================
# is_god
# ================
def is_god(monster):
	return monster.startswith("MOB_GOD_")


# ================
# document
#
# The evidence of one open backup: the wanted monsters' enabled rules and
# their groups' enabled members, in the Roc source's format.
# ================
def document(backup):
	fixed, random, members = read_tables(backup, is_god, OBJECT_ID_OFFSET, FW_DROP_PAIRS)
	return reward_document(fixed, random, members, hashlib.sha256(backup.raw).hexdigest(), FORMAT)


# ================
# project
# ================
def project(path):
	backup = Backup(path)
	try:
		return document(backup)
	finally:
		backup.close()


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro", type=Path, required=True)
	parser.add_argument("--output", type=Path, default=OUTPUT)
	args = parser.parse_args()
	result = project(args.vsro)
	if result["sha256"] != SOURCE_SHA256:
		raise SystemExit("not the finding's pinned v1.188 shard")
	write_json(args.output, result)
	print("fixed", len(result["fixed"]), "random", len(result["random"]), "groups", len(result["groups"]))


if __name__ == "__main__":
	main()
