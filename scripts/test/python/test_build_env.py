"""
===========================================================================

test_build_env.py - the build's one settings resolver

A setting is a row of the shard registry or of build-settings.json. Its
value is the trimmed variable, else the row's default; a source answers
only whether it is named; a shard switch's deployed word asks the
profile before the registry (#2024), the value never does, so a native
build stays native. A name with no row is refused where it is read,
naming its reader. A step hears every read it makes, its children's
included, and Node reads the same document (--resolve).

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path)
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import build_env

REGISTRY = '''var Registry = []Setting{
	{Env: "SRO_TOMB", NomadVar: "tomb", Default: "on", Catalogue: true},
	{Env: "SRO_OTHER", NomadVar: "other", Default: "off"},
}
'''
# Rows of the shipped build-settings.json the cases lean on.
FIELD = "SRO_CAP110_MONSTERS"
CITY = "SRO_ALEXANDRIA"
TEMPLE = "SRO_CAP110_TEMPLE"
ARABIA = "SRO_ARABIA"
ARABIA_START = 121
CONTENT_DEPENDENCIES = {
	FIELD: CITY, TEMPLE: FIELD, "SRO_PHARAOH_TOMB": FIELD, "SRO_CAP110_QINSHI": FIELD,
	"SRO_ALEXANDRIA_EXTRA_NESTS": FIELD, "SRO_FORGOTTEN_WORLD_ENTRY": TEMPLE,
	"SRO_JUPITER_TEMPLE": "SRO_JUPITER",
}
BUILD_SWITCH_ON = "SRO_PETS"
BUILD_SWITCH_OFF = "SRO_HD_TEXTURES"
SOURCE = "SRO_V1696_ROOT"
# A variable that steers how the build runs (build-settings.json "run").
RUN_VARIABLE = "SRO_BUILD_JOBS"
SCRIPTS_ROOT = Path(__file__).resolve().parents[2]
# How far a rewrite moves a file's mtime, so it is a new stat on any clock.
LATER_NS = 60 * 10**9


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


class ContentRules(unittest.TestCase):
	# ================
	# Check the build JSON against the pairings enforced before #5013.
	# ================
	def test_export_and_refusals(self):
		rules = json.loads(json.dumps(build_env.resolve({})))["content"]
		self.assertEqual(rules[ARABIA], {"minLevel": ARABIA_START})
		build_env.require_content(ARABIA, {})
		for child, parent in CONTENT_DEPENDENCIES.items():
			self.assertEqual(rules[child], {"requires": parent})
			self.assertRaisesRegex(ValueError, child + " requires " + parent,
				build_env.require_content, child, {parent: "off"})
			build_env.require_content(child, {parent: " On "})

	# ================
	# A cached import still needs to hear the switch it was built against.
	# ================
	def test_record_parent_read(self):
		build_env.start_hearing()
		try:
			build_env.require_content(TEMPLE, {FIELD: "true"})
		finally:
			reads = build_env.stop_hearing()
		self.assertIn(f"{build_env.SETTING_READ} {FIELD}", reads)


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
			self.assertTrue(build_env.switch("SRO_TOMB", {}, base))
			self.assertFalse(build_env.switch("SRO_OTHER", {"SRO_OTHER": "  "}, base))

	def test_an_explicit_value_wins(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			self.assertFalse(build_env.switch("SRO_TOMB", {"SRO_TOMB": "off"}, base))

	def test_a_build_only_switch_takes_its_rows_default(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			self.assertTrue(build_env.switch(BUILD_SWITCH_ON, {}, base))
			self.assertFalse(build_env.switch(BUILD_SWITCH_ON, {BUILD_SWITCH_ON: "off"}, base))
			self.assertFalse(build_env.switch(BUILD_SWITCH_OFF, {}, base))

	def test_a_name_with_no_row_is_refused_naming_its_reader(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			with self.assertRaisesRegex(ValueError, r"SRO_MISSING is read by test_build_env\.py:test_a_name"):
				build_env.switch("SRO_MISSING", {}, base)

	def test_a_run_variable_is_refused_as_a_setting(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			with self.assertRaisesRegex(ValueError, f"{RUN_VARIABLE} is read by .* keys nothing"):
				build_env.setting(RUN_VARIABLE, {RUN_VARIABLE: "16"}, base)

	def test_a_row_in_both_tables_is_refused(self):
		with self.assertRaisesRegex(ValueError, "SRO_A"):
			build_env.merged_rows({"SRO_A": {}}, {"SRO_A": {}})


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

	def test_a_build_only_row_has_no_deployed_word(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			with self.assertRaisesRegex(ValueError, BUILD_SWITCH_ON):
				build_env.deployed_switch(BUILD_SWITCH_ON, {}, base)

	def test_the_shipped_registry_defaults_the_qinshi_tomb_on(self):
		# The case r203g turned on: the live shard's tomb rows stand.
		self.assertTrue(build_env.deployed_switch("SRO_QINSHI_TOMB", {}))


class Answers(unittest.TestCase):
	def test_a_value_answers_trimmed_and_white_space_never_moves_it(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			plain = build_env.resolve({"SRO_TOMB": "off"}, base)
			padded = build_env.resolve({"SRO_TOMB": " off\r\n"}, base)
			self.assertEqual(padded["values"]["SRO_TOMB"], "off")
			self.assertEqual(padded["answers"], plain["answers"])

	def test_a_source_answers_whether_it_is_named_never_where(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			here = build_env.resolve({SOURCE: "C:/clients/v1.696"}, base)
			there = build_env.resolve({SOURCE: "D:\\elsewhere\\v1.696 "}, base)
			unset = build_env.resolve({}, base)
			read = f"{build_env.SETTING_READ} {SOURCE}"
			self.assertEqual(build_env.read_answer(read, here), build_env.NAMED_SOURCE)
			self.assertEqual(build_env.read_answer(read, there), build_env.read_answer(read, here))
			self.assertEqual(build_env.read_answer(read, unset), "")

	def test_the_deployed_word_and_the_value_answer_apart(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {"SRO_OTHER": "on"})
			document = build_env.resolve({}, base)
			self.assertEqual(build_env.read_answer(f"{build_env.SETTING_READ} SRO_OTHER", document), "off")
			self.assertEqual(build_env.read_answer(f"{build_env.DEPLOYED_READ} SRO_OTHER", document), "on")
			self.assertIsNone(build_env.read_answer(f"{build_env.SETTING_READ} SRO_MISSING", document))

	def test_node_reads_the_same_document(self):
		out = io.StringIO()
		with mock.patch.object(sys, "argv", ["build_env.py", build_env.RESOLVE_ARGUMENT]):
			with contextlib.redirect_stdout(out):
				build_env.main()
		self.assertEqual(json.loads(out.getvalue()), json.loads(json.dumps(build_env.resolve(), sort_keys=True)))


class Hearing(unittest.TestCase):
	def tearDown(self):
		if build_env._heard["reads"] is not None:
			build_env.stop_hearing()

	def test_a_step_hears_its_reads_with_their_readers(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			build_env.start_hearing()
			build_env.switch("SRO_TOMB", {}, base)
			build_env.deployed_switch("SRO_OTHER", {}, base)
			reads = build_env.stop_hearing()
		reader = "test_build_env.py:test_a_step_hears_its_reads_with_their_readers"
		self.assertEqual(reads, {"flag SRO_TOMB": reader, "deployed SRO_OTHER": reader})
		self.assertNotIn(build_env.HEARD_ENV, os.environ)

	def test_a_child_reports_its_reads_through_the_sink(self):
		build_env.start_hearing()
		child = f"from core import build_env; build_env.switch({BUILD_SWITCH_ON!r})"
		environ = {**os.environ, "PYTHONPATH": str(SCRIPTS_ROOT)}
		subprocess.run([sys.executable, "-c", child], env=environ, check=True)
		reads = build_env.stop_hearing()
		self.assertEqual(list(reads), [f"{build_env.SETTING_READ} {BUILD_SWITCH_ON}"])
		self.assertTrue(reads[f"{build_env.SETTING_READ} {BUILD_SWITCH_ON}"].startswith(build_env.CHILD_READER))

	def test_one_step_is_heard_at_a_time(self):
		build_env.start_hearing()
		with self.assertRaises(RuntimeError):
			build_env.start_hearing()


class Memo(unittest.TestCase):
	def test_one_environment_resolves_once_and_an_edit_in_place_is_seen(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {"SRO_OTHER": "on"})
			with mock.patch.object(build_env, "resolve", wraps=build_env.resolve) as resolved:
				self.assertTrue(build_env.deployed_switch("SRO_OTHER", {}, base))
				build_env.switch("SRO_TOMB", {}, base)
				self.assertEqual(resolved.call_count, 1)
				# A same-size rewrite, its mtime moved on: a new state.
				profile = base / build_env.SHARD_PROFILE
				stamp = profile.stat().st_mtime_ns
				profile.write_text(json.dumps({"SRO_OTHER": "no"}), encoding="utf-8")
				os.utime(profile, ns=(stamp + LATER_NS, stamp + LATER_NS))
				self.assertEqual(build_env.settings({}, base)["deployed"]["SRO_OTHER"], "no")
				self.assertEqual(resolved.call_count, 2)
				# Another value of a setting is another environment.
				build_env.switch("SRO_TOMB", {"SRO_TOMB": "off"}, base)
				self.assertEqual(resolved.call_count, 3)

	def test_a_build_says_which_resolution_it_runs_under(self):
		with tempfile.TemporaryDirectory() as root:
			base = server(Path(root), {})
			document = build_env.settings({}, base)
			line = build_env.describe(document)
		self.assertIn(document["digest"][:build_env.DIGEST_SHOWN], line)
		for name in ("registry", "profile", "table"):
			self.assertIn(document["files"][name], line)
		self.assertEqual(document["digest"], build_env.answers_digest(document["answers"]))


class PoolWorker(unittest.TestCase):
	def tearDown(self):
		build_env._process["pool_worker"] = False

	def test_a_pool_worker_reads_no_setting(self):
		build_env.pool_worker()
		with self.assertRaisesRegex(RuntimeError, r"test_build_env\.py:test_a_pool_worker_reads_no_setting"):
			build_env.switch(BUILD_SWITCH_ON)


class Paths(unittest.TestCase):
	def test_a_blank_source_is_unnamed(self):
		self.assertIsNone(build_env.path_setting(SOURCE, {SOURCE: "  "}))
		self.assertEqual(build_env.path_setting(SOURCE, {SOURCE: " a/b "}), Path("a/b"))

	def test_the_v1696_root_falls_back_to_the_operator_inputs(self):
		self.assertEqual(build_env.v1696_input_root({}), build_env.V1696_INPUT_ROOT)
		with self.assertRaisesRegex(SystemExit, SOURCE):
			build_env.require_path(SOURCE, "a folder", {})


if __name__ == "__main__":
	unittest.main()
