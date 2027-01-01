"""
===========================================================================

test_siege_engine_effects.py - what the catapult and the ram look like (#4982).

Behind SRO_FORTRESS_SIEGE_ENGINES the later client's swing, effect stages and
profile of both engines join the build's skilleffect.txt, once, and no other
row. A later client without one of the attacks refuses by name. A switch off
restores the tree.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import later_skill_fixtures as fixtures
import tempfile
import unittest
from pathlib import Path

from cap110 import cap110_skill_effects as effects
from content import siege_engine_effects as siege
from content import siege_engine_recipes
from test_cap110_skill_effects import stage_row
from test_hunting2_import import utf16
from test_tomb_general_skills_import import animation_set
from vsro import import_vsro_alexandria as tables

OTHER = "CSKILL_COS_T_BEHEMOTH_ATTACK01"


# ================
# SiegeEngineEffectsTest
# ================
class SiegeEngineEffectsTest(unittest.TestCase):
	# ================
	# fixture
	# ================
	def fixture(self, base, skills=siege.SKILLS):
		later, native, output, text_root = fixtures.variant_tree(base)
		profiles = [[code, code, "7.0"] + ["none"] * 5 + ["0,14,-20", "hit_2_wood", "none", "0", ""]
			for code in (*siege.CHARACTERS, "COS_T_BEHEMOTH")]
		sections = [["#section", "characterinfo"], *profiles,
			["#section", "skillaniset2"], *(animation_set(code) for code in (*skills, OTHER)),
			["#section", "skilleffectset"], *(stage_row(code, "SHOT", "shot.efp").split("\t") for code in (*skills, OTHER))]
		self.media = fixtures.later_media([], (), extra_tables=(("skilleffect.txt", sections),))
		(text_root / "skilleffect.txt").write_bytes(utf16(
			[["#section", "characterinfo"], ["#section", "skillaniset2"], ["#section", "skilleffectset"]]))
		return later, native, output, text_root

	# ================
	# run_import
	# ================
	def run_import(self, roots, flag="on"):
		return fixtures.run_import(siege.add_siege_engine_effects, siege_engine_recipes.FLAG, flag, self.media, roots[:3])

	# ================
	# presented
	# ================
	def presented(self, roots):
		text = tables.decode_table((roots[3] / "skilleffect.txt").read_bytes())
		return (sorted(base for _, base, _ in effects.animset_rows(text)), effects.effect_set_keys(text),
			effects.characterinfo_codenames(text))

	# ================
	# test_on_stages_both_engines_once
	# ================
	def test_on_stages_both_engines_once(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.run_import(roots)
			self.run_import(roots)
			self.assertEqual(self.presented(roots), (sorted(siege.SKILLS), set(siege.SKILLS), set(siege.CHARACTERS)))

	# ================
	# test_a_missing_attack_refuses_by_name
	# ================
	def test_a_missing_attack_refuses_by_name(self):
		with tempfile.TemporaryDirectory() as root:
			with self.assertRaisesRegex(ValueError, siege.SKILLS[1]):
				self.run_import(self.fixture(Path(root), skills=siege.SKILLS[:1]))

	# ================
	# test_off_takes_everything_out_again
	# ================
	def test_off_takes_everything_out_again(self):
		with tempfile.TemporaryDirectory() as root:
			roots = self.fixture(Path(root))
			self.run_import(roots)
			self.assertEqual(self.run_import(roots, "off"), {"enabled": False})
			self.assertEqual(self.presented(roots), ([], set(), set()))
			self.assertFalse((roots[2] / siege.MARKER).exists())


if __name__ == "__main__":
	unittest.main()
