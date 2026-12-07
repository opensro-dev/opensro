"""
===========================================================================
test_later_shard_bands.py - one importer owns one shard file.

Every optional layer writes its kinds into a shard of its own and, on
its off path, unlinks that shard whether or not it ever wrote it. Two
layers naming one shard file therefore delete each other's rows: a
build with the first on and the second off loses the first. These
tests pin the band rule the importers' headers state. Discovery reads
both declaration shapes: a module-level shard assignment, and a source
profile's shard entries (the pet import's per-source dicts), across the
character, skill and item tables.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
import importlib
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from content import arabia_import as arabia
from content import battle_arena_import as battle_arena
from cap110 import cap110_monsters as cap110
from content import colosseum_import as colosseum
from content_imports import require_native_tree
from content import constantinople_import as constantinople
from content import export_world_import as export_world
from content import gears_stone_import as gears
from content import god_import as god
from content import honor_items as honor
from content import hunting2_import as hunting2
from content import jupiter_import as jupiter
from content import magic_cube_import as magic_cubes
from content import magic_pop_import as magic_pop
from content import muhan_import as muhan
from content import pet_import as pets
from content import pharaoh_temple_import as pharaoh_temple
from content import reset_scroll_import as reset_scrolls
from content import roc_import as roc
from content import skytemple_import as skytemple
from content import styria_import as styria
from content import styria_items_import as styria_items
from content import switch_scroll_import as switch_scrolls
from content import temple_quest_items_import as temple_quest_items
from content import temple_talisman_import as temple_talismans
from content import winter_event_import as winter
from core import build_env

SCRIPTS = Path(__file__).resolve().parents[2]
CONTENT_PACKAGES = ("core", "variant", "vsro", "cap110", "content", "avatars")
# A module-level shard assignment, the shape most importers' headers use.
SHARD_ASSIGNMENT = re.compile(r"^(CHARACTER|SKILL|ITEM)_SHARD = ", re.MULTILINE)
# A source profile's shard entries (pet_import's per-source dicts): the
# other shape a staged shard is declared in.
PROFILE_SHARD_KEYS = ("char_shard", "skill_shard", "item_shard")
PROFILE_ASSIGNMENT = re.compile(r'"(?:char_shard|skill_shard|item_shard)"\s*:')


# ================
# shard_owners
#
# Every scripts/ module that stages its own character, skill or item shard,
# found by its module-level assignment and confirmed by importing it, so
# a new importer joins the band rule without anyone listing it (a hand
# list let a missing entry pass, opensro-web's #3762 reading).
# ================
def shard_owners():
	owners = []
	# The packages the content Python lives in (#5038).
	for path in sorted(p for package in CONTENT_PACKAGES for p in (SCRIPTS / package).glob("*.py")):
		source = path.read_text(encoding="utf-8")
		if not SHARD_ASSIGNMENT.search(source) and not PROFILE_ASSIGNMENT.search(source):
			continue
		module = importlib.import_module(f"{path.parent.name}.{path.stem}")
		if shard_names(module):
			owners.append(module)
	return tuple(owners)


LAYER_FLAGS = (arabia.FLAG, muhan.FLAG, winter.FLAG)


# ================
# shard_names
# ================
def shard_names(module):
	# One module names a validation pattern ITEM_SHARD (cap110_item_import):
	# only a string constant declares a staged file.
	names = [getattr(module, name) for name in ("CHARACTER_SHARD", "SKILL_SHARD", "ITEM_SHARD")
		if isinstance(getattr(module, name, None), str)]
	for value in vars(module).values():
		if isinstance(value, dict):
			names += [value[key] for key in PROFILE_SHARD_KEYS if isinstance(value.get(key), str)]
	return names


SHARD_OWNERS = shard_owners()


# ================
# TestShardBands
# ================
class TestShardBands(unittest.TestCase):
	def test_the_owners_include_every_known_importer(self):
		# The discovery itself: the importers the band rule was written for.
		for module in (arabia, battle_arena, cap110, colosseum, constantinople, export_world, gears, god, honor,
			hunting2, jupiter, magic_cubes, magic_pop, muhan, pets, pharaoh_temple, reset_scrolls, roc, skytemple,
			styria, styria_items, switch_scrolls, temple_quest_items, temple_talismans, winter):
			self.assertIn(module, SHARD_OWNERS)

	def test_every_shard_has_one_owner(self):
		owners = {}
		for module in SHARD_OWNERS:
			for name in shard_names(module):
				self.assertNotIn(name, owners, f"{name} is owned by both {owners.get(name)} and {module.__name__}")
				owners[name] = module.__name__

	def test_muhan_off_leaves_the_arabia_shards(self):
		# The next release's posture: Arabia on, Muhan off. Muhan runs
		# after Arabia in variant_later_layers, so its off reap must not
		# touch what Arabia just staged.
		with tempfile.TemporaryDirectory() as temp:
			native, out = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			text_root = pk2_fixture.variant_text(out)
			text_root.mkdir(parents=True)
			(text_root / arabia.CHARACTER_SHARD).write_bytes(b"arabia kinds")
			(text_root / arabia.SKILL_SHARD).write_bytes(b"arabia skills")
			(text_root / "skilldata.txt").write_bytes(cap110.encode_rows([["skilldata_5000.txt"], [arabia.SKILL_SHARD]]))
			env = {key: value for key, value in os.environ.items() if key not in LAYER_FLAGS}
			with mock.patch.dict(os.environ, env, clear=True):
				self.assertEqual(muhan.add_muhan(native, out), {"enabled": False})
			self.assertEqual((text_root / arabia.CHARACTER_SHARD).read_bytes(), b"arabia kinds")
			self.assertEqual((text_root / arabia.SKILL_SHARD).read_bytes(), b"arabia skills")
			manifest = {row[0] for row in arabia.tables.table_rows((text_root / "skilldata.txt").read_bytes()) if row}
			self.assertIn(arabia.SKILL_SHARD, manifest)

	def test_winter_off_leaves_the_muhan_shards(self):
		require_native_tree(self)
		# The winter layer runs after Muhan in variant_later_layers, so
		# its off path must not touch what Muhan just staged. Since #4925
		# that path is "no v1.696 client", not the event switch, so the
		# client's root is cleared too (#5006).
		with tempfile.TemporaryDirectory() as temp:
			native, out = Path(temp) / "native", Path(temp) / "out"
			pk2_fixture.native_client(native, {})
			text_root = pk2_fixture.variant_text(out)
			text_root.mkdir(parents=True)
			(text_root / muhan.CHARACTER_SHARD).write_bytes(b"muhan kinds")
			(text_root / muhan.SKILL_SHARD).write_bytes(b"muhan skills")
			(text_root / "skilldata.txt").write_bytes(cap110.encode_rows([["skilldata_5000.txt"], [muhan.SKILL_SHARD]]))
			env = {key: value for key, value in os.environ.items() if key not in (*LAYER_FLAGS, build_env.V1696_ROOT_ENV)}
			with mock.patch.dict(os.environ, env, clear=True):
				self.assertFalse(winter.add_winter_monsters(native, out)["enabled"])
			self.assertEqual((text_root / muhan.CHARACTER_SHARD).read_bytes(), b"muhan kinds")
			self.assertEqual((text_root / muhan.SKILL_SHARD).read_bytes(), b"muhan skills")
			manifest = {row[0] for row in cap110.tables.table_rows((text_root / "skilldata.txt").read_bytes()) if row}
			self.assertIn(muhan.SKILL_SHARD, manifest)


if __name__ == "__main__":
	unittest.main()
