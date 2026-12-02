"""
===========================================================================

test_build_env.py - the build's one switch reader

A switch is on for 1/on/true and off for 0/off/false in any case and
padding; any other word stops the build. Unset takes the registry's
Default (what the server does), else the build-only default, else stops
the build. deployed_switch asks the deployed profile before the registry
(#2024); switch never does, so a native build stays native. The
variant code key keys an unset flag on its registry Default.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path)
import json
import tempfile
import unittest
from pathlib import Path

from core import build_env

REGISTRY = '''var Registry = []Setting{
	{Env: "SRO_TOMB", NomadVar: "tomb", Default: "on", Catalogue: true},
	{Env: "SRO_OTHER", NomadVar: "other", Default: "off"},
}
'''


# ================
# server
#
# A scratch server root holding a profile and the registry.
# ================
def server(base, profile):
	(base / "config").mkdir(parents=True)
	(base / build_env.SHARD_PROFILE).write_text(json.dumps(profile), encoding="utf-8")
	(base / build_env.SHARD_REGISTRY).parent.mkdir(parents=True)
	(base / build_env.SHARD_REGISTRY).write_text(REGISTRY, encoding="utf-8")
	return base


class Words(unittest.TestCase):
	def test_on_and_off_words_in_any_case_and_padding(self):
		for word in ("1", "on", " TRUE "):
			self.assertTrue(build_env.switch_word("SRO_X", word))
		for word in ("0", "Off", "false "):
			self.assertFalse(build_env.switch_word("SRO_X", word))

	def test_an_unknown_word_stops_the_build(self):
		for word in ("yes", "no", "onn"):
			with self.assertRaisesRegex(ValueError, "SRO_X"):
				build_env.switch_word("SRO_X", word)


class Switch(unittest.TestCase):
	def test_unset_takes_the_registry_default_never_the_profile(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {"SRO_OTHER": "on", "SRO_TOMB": "off"})
			self.assertTrue(build_env.switch("SRO_TOMB", {}, server_root=base))
			self.assertFalse(build_env.switch("SRO_OTHER", {"SRO_OTHER": "  "}, server_root=base))

	def test_an_explicit_value_wins(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			self.assertFalse(build_env.switch("SRO_TOMB", {"SRO_TOMB": "off"}, server_root=base))

	def test_a_build_only_switch_takes_its_readers_default(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			self.assertTrue(build_env.switch("SRO_BUILD_ONLY", {}, "on", server_root=base))
			self.assertFalse(build_env.switch("SRO_BUILD_ONLY", {"SRO_BUILD_ONLY": "off"}, "on", server_root=base))
			self.assertTrue(build_env.switch("SRO_TOMB", {}, "off", server_root=base))

	def test_a_switch_without_a_default_stops_the_build(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			with self.assertRaisesRegex(ValueError, "SRO_MISSING"):
				build_env.switch("SRO_MISSING", {}, server_root=base)

	def test_build_env_names_no_switch(self):
		# The variant code key keys every step on each flag name this
		# module spells; it must spell none but the import roots.
		from variant import variant_code
		names = set(variant_code.FLAG_LITERAL.findall(Path(build_env.__file__).read_text(encoding="utf-8")))
		self.assertEqual(names, {build_env.V1696_ROOT_ENV, build_env.VSRO_ROOT_ENV, build_env.AVATARS_ZIP_ENV})


class Deployed(unittest.TestCase):
	def test_unset_takes_the_profile_then_the_registry_default(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {"SRO_OTHER": "on"})
			self.assertTrue(build_env.deployed_switch("SRO_OTHER", {}, base))
			self.assertTrue(build_env.deployed_switch("SRO_TOMB", {"SRO_TOMB": "  "}, base))

	def test_an_explicit_value_wins_off_included(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {"SRO_OTHER": "on"})
			self.assertFalse(build_env.deployed_switch("SRO_OTHER", {"SRO_OTHER": "off"}, base))

	def test_a_switch_the_registry_lacks_stops_the_build(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			with self.assertRaisesRegex(ValueError, "SRO_MISSING"):
				build_env.deployed_switch("SRO_MISSING", {}, base)

	def test_the_shipped_registry_defaults_the_qinshi_tomb_on(self):
		# The case r203g turned on: the live shard's tomb rows stand.
		self.assertTrue(build_env.deployed_switch("SRO_QINSHI_TOMB", {}))


class Paths(unittest.TestCase):
	def test_a_blank_path_is_unset(self):
		self.assertIsNone(build_env.path_setting("SRO_X", {"SRO_X": "  "}))
		self.assertEqual(build_env.path_setting("SRO_X", {"SRO_X": " a/b "}), Path("a/b"))

	def test_the_v1696_root_falls_back_to_the_operator_inputs(self):
		self.assertEqual(build_env.v1696_input_root({}), build_env.V1696_INPUT_ROOT)
		with self.assertRaisesRegex(SystemExit, "SRO_X"):
			build_env.require_path("SRO_X", "a folder", {})


class CodeKey(unittest.TestCase):
	def test_an_unset_flag_keys_on_its_registry_default(self):
		from variant import variant_code
		unset = variant_code.flag_key("SRO_QINSHI_TOMB", {})
		self.assertNotEqual(unset, "")
		self.assertEqual(variant_code.flag_key("SRO_QINSHI_TOMB", {"SRO_QINSHI_TOMB": " "}), unset)
		self.assertNotEqual(variant_code.flag_key("SRO_QINSHI_TOMB", {"SRO_QINSHI_TOMB": "on"}), unset)
		self.assertEqual(variant_code.flag_key("SRO_NO_SUCH_SETTING", {}), "")

	def test_a_flag_name_starts_at_a_word_boundary(self):
		from variant import variant_code
		self.assertEqual(variant_code.FLAG_LITERAL.findall("build_env.VSRO_ROOT_ENV SRO_PETS"), ["SRO_PETS"])


if __name__ == "__main__":
	unittest.main()
