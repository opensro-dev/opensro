"""
===========================================================================

test_closure_walk.py - the one resource closure walk (#4757)

cap110_item_import.walk_closure serves the equipment, world layer, pet
and Sky Temple family importers. Before #4757 two copies of the loop each
held rules the other lacked; these tests pin the union under every policy:
a bare particle name and a sound-root path resolve for every importer, an
unknown archive stops the walk, KEEP never rewrites a held file, and each
gap policy records or refuses exactly its misses. The audit is injected,
and the later archives are real archives laid from {path: bytes}.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import pk2_fixture
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from cap110 import cap110_item_import as walk
from core import game_tree

STRICT = walk.closure_policy()
SKY = walk.closure_policy(walk.WALK_EVERYTHING, walk.CLOSURE_KEEP, walk.CLOSURE_GAPS_MEDIA)
TOLERANT = walk.closure_policy(walk.WALK_EVERYTHING, walk.CLOSURE_KEEP, walk.CLOSURE_GAPS_ALL)


# ================
# ClosureWalkTests
# ================
class ClosureWalkTests(unittest.TestCase):

	# ================
	# setUp
	#
	# A scratch native client (its files in self.native_files, {game path:
	# bytes}) and a variant over it; archives hold later files as {path:
	# bytes}, and the audit answers from self.graph by path.
	# ================
	def setUp(self):
		self.folder = tempfile.TemporaryDirectory()
		self.root = Path(self.folder.name)
		self.native, self.output = self.root / "client" / "native", self.root / "out"
		self.native_files = {}
		self.graph, self.unparsable = {}, set()
		self.later = {"Data": {}, "Particles": {}}

	def tearDown(self):
		self.folder.cleanup()

	def variant(self):
		pk2_fixture.native_client(self.native, self.native_files)
		return game_tree.variant_tree(self.native, self.output)

	def place_variant(self, game_path, raw):
		with self.variant() as variant:
			variant.write(game_path, raw)

	def read(self, game_path):
		with self.variant() as variant:
			return variant.read(game_path)

	def laid(self, game_path):
		with self.variant() as variant:
			return variant.laid_file(game_path) is not None

	# ================
	# archives
	#
	# The later archives in the walk's shape ({name: (data, index)}), laid
	# from self.later as real archives.
	# ================
	def archives(self):
		opened = {}
		for name, files in self.later.items():
			data = pk2_fixture.archive_bytes(files)
			opened[name] = (data, {walk.normalized_path(entry.path): entry for entry in walk.sro_pk2.read_directory(data)})
		return opened

	def audit(self, requests):
		# audit_outcomes' answer: each resource's dependencies, or its own refusal.
		return [ValueError("unparsable") if request["path"] in self.unparsable else self.graph.get(request["path"], [])
			for request in requests]

	def fresh_output(self):
		if self.output.exists():
			shutil.rmtree(self.output)

	def run_walk(self, seeds, policy):
		with patch.object(walk, "audit_outcomes", side_effect=self.audit), \
				self.variant() as variant:
			return walk.walk_closure(seeds, variant, self.archives(), policy)

	# ================
	# test_a_sound_root_path_resolves_for_every_policy
	#
	# A BSR authoring sound\prim\snd\... names the archive's prim/snd/...
	# file; the equipment walk lacked this rule before #4757.
	# ================
	def test_a_sound_root_path_resolves_for_every_policy(self):
		self.later["Data"].update({"res/mob.bsr": b"model", "prim/snd/roar.wav": b"roar"})
		self.graph["res/mob.bsr"] = ["sound/prim/snd/roar.wav"]
		for policy in (STRICT, SKY):
			with self.subTest(policy=policy["gaps"]):
				self.fresh_output()
				result = self.run_walk({("Data", "res/mob.bsr")}, policy)
				self.assertIn("Data/prim/snd/roar.wav", result["files"])
				self.assertEqual(self.read("Data/prim/snd/roar.wav"), b"roar")

	# ================
	# test_a_bare_particle_name_resolves_for_every_policy
	#
	# An effect program naming orb.bms with no folder means the one
	# Particles path ending in it; the Sky Temple walk lacked this rule.
	# Two candidates refuse under RAISE and are a recorded miss otherwise.
	# ================
	def test_a_bare_particle_name_resolves_for_every_policy(self):
		self.later["Particles"].update({"system/a.efp": b"effect", "geometry/orb.bms": b"mesh"})
		self.graph["system/a.efp"] = [{"archive": "Particles", "path": "orb.bms"}]
		for policy in (STRICT, SKY):
			with self.subTest(policy=policy["gaps"]):
				self.fresh_output()
				result = self.run_walk({("Particles", "system/a.efp")}, policy)
				self.assertIn("Particles/geometry/orb.bms", result["files"])
		self.fresh_output()
		self.native_files["Particles/other/orb.bms"] = b"second"
		with self.assertRaisesRegex(ValueError, "ambiguous or missing particle resource: orb.bms"):
			self.run_walk({("Particles", "system/a.efp")}, STRICT)
		result = self.run_walk({("Particles", "system/a.efp")}, TOLERANT)
		self.assertEqual(result["missingFiles"], ["Particles:orb.bms"])

	# ================
	# test_an_archive_the_walk_was_not_given_stops_it
	# ================
	def test_an_archive_the_walk_was_not_given_stops_it(self):
		self.later["Data"]["res/mob.bsr"] = b"model"
		self.graph["res/mob.bsr"] = [{"archive": "Music", "path": "theme.ogg"}]
		for policy in (STRICT, SKY, TOLERANT):
			with self.subTest(policy=policy["gaps"]):
				with self.assertRaisesRegex(ValueError, "resource closure left the later archives"):
					self.run_walk({"res/mob.bsr"}, policy)

	# ================
	# test_keep_parses_held_files_and_rewrite_copies_them
	#
	# KEEP walks through a native file and an earlier import's file but
	# writes neither; REWRITE (the standalone equipment overlay) ignores
	# what the variant already held. A native file is read where the
	# archive holds it under either policy and never laid again.
	# ================
	def test_keep_parses_held_files_and_rewrite_replaces_them(self):
		self.native_files["Data/res/mob.bsr"] = b"native"
		self.place_variant("Data/res/earlier.bmt", b"earlier")
		self.later["Data"].update({"res/earlier.bmt": b"later", "res/skin.ddj": b"texture"})
		self.graph.update({"res/mob.bsr": ["res/earlier.bmt"], "res/earlier.bmt": ["res/skin.ddj"]})
		kept = self.run_walk({"res/mob.bsr"}, SKY)
		self.assertEqual(kept["files"], ["Data/res/skin.ddj"])
		self.assertEqual([record["source"] for record in kept["records"]], ["native", "output", "later"])
		self.assertEqual(self.read("Data/res/earlier.bmt"), b"earlier")
		rewritten = self.run_walk({"res/mob.bsr"}, STRICT)
		self.assertEqual([record["source"] for record in rewritten["records"]], ["native", "later", "later"])
		self.assertFalse(self.laid("Data/res/mob.bsr"))
		self.assertEqual(self.read("Data/res/earlier.bmt"), b"later")

	# ================
	# test_each_gap_policy_records_or_refuses_its_misses
	#
	# RAISE stops at any miss; MEDIA records a missing sound or effect
	# program and stops at a missing mesh; ALL records the mesh and an
	# unparsable model too.
	# ================
	def test_each_gap_policy_records_or_refuses_its_misses(self):
		self.later["Data"].update({"res/mob.bsr": b"model", "res/broken.bsr": b"bad"})
		self.graph["res/mob.bsr"] = ["res/cry.wav", "res/appear.efp"]
		with self.assertRaisesRegex(ValueError, "missing Data resource: res/appear.efp"):
			self.run_walk({"res/mob.bsr"}, STRICT)
		media = self.run_walk({"res/mob.bsr"}, SKY)
		self.assertEqual((media["missingSounds"], media["missingEffects"]), (["res/cry.wav"], ["res/appear.efp"]))
		self.graph["res/mob.bsr"].append("res/body.bms")
		with self.assertRaisesRegex(ValueError, "missing Data resource: res/body.bms"):
			self.run_walk({"res/mob.bsr"}, SKY)
		self.unparsable.add("res/broken.bsr")
		tolerant = self.run_walk({"res/mob.bsr", "res/broken.bsr"}, TOLERANT)
		self.assertEqual(tolerant["missingFiles"], ["Data:res/body.bms"])
		self.assertEqual(tolerant["unparsedFiles"], ["res/broken.bsr"])


if __name__ == "__main__":
	unittest.main()
