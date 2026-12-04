"""
===========================================================================

test_variant_stamp.py - an unchanged variant is not rebuilt

A variant stamped after a build is current while its code, flags, sources
and tree are what that build saw. A stage 1 rerun that writes the same
bytes with fresh times stays current. A touched archive, changed stage 1
bytes, a changed flag, a
lost or added variant file, a missing manifest or a cleared stamp each make
it stale and name why. A variable that names the variant (an output) is
never a source, and a flag's value never reaches the stamp file.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import os
import shutil
import tempfile
import unittest
from pathlib import Path

from content import arabia_import
from variant import variant_settle
from variant import variant_stamp

MANIFEST = ".opensro-alexandria-variant.json"
# A later time than any file in the scratch tree, in nanoseconds.
LATER_NS = 4_000_000_000_000_000_000
SECRET = "webhook-secret-value"
# A value row of build-settings.json: its text must never reach the stamp.
VALUE_SETTING = "SRO_GAME_DATA_VERSION"
# Variables with no row: an operator machine's folder, a webhook, and
# where the asset build's content caches sit. None of them is a setting.
MACHINE_VARIABLE = "SRO_UNNAMED_MACHINE_FOLDER"
WEBHOOK_VARIABLE = "SRO_X_WEBHOOK"
CACHE_ROOT_VARIABLE = "SRO_SHARED_CACHE_ROOT"


class Stamp(unittest.TestCase):

	@classmethod
	def setUpClass(cls):
		# The closure runs node once; every test reuses its digest.
		cls.code = variant_stamp.code_hash()

	def setUp(self):
		self.temp = tempfile.TemporaryDirectory()
		root = Path(self.temp.name)
		self.native = self.write(root / "native" / "Media.pk2", b"native").parent
		self.imported = self.write(root / "stage1" / "Map" / "r.m", b"region").parents[1]
		self.vsro = self.write(root / "vsro" / "Data.pk2", b"archive").parent
		self.variant = root / "variant"
		self.write(self.variant / "extracted" / "Media_extracted" / "a.txt", b"native")
		self.write(self.variant / MANIFEST, b"{}")
		self.env = {
			"SRO_ALEXANDRIA": "1",
			"SRO_V1696_ROOT": str(self.write(root / "v1696" / "Media.pk2", b"later").parent),
			arabia_import.NESTS_ENV: str(self.write(root / "nests.json", b"[]")),
			"SRO_GAME_ROOT": str(self.variant),
			WEBHOOK_VARIABLE: SECRET,
			VALUE_SETTING: SECRET,
			MACHINE_VARIABLE: str(self.write(root / "home" / "notes.txt", b"machine").parent),
			"SRO_BUILD_JOBS": "15"
		}
		variant_settle.settle(self.variant, 2)
		variant_stamp.write_stamp(self.variant, self.inputs())

	def tearDown(self):
		self.temp.cleanup()

	def write(self, path, content):
		path.parent.mkdir(parents=True, exist_ok=True)
		path.write_bytes(content)
		return path

	def inputs(self, env=None):
		return variant_stamp.read_inputs(self.native, self.imported, self.vsro, self.variant, env or self.env, self.code)

	def key(self, path):
		return variant_stamp.portable_path(path, self.variant)

	def stale(self, env=None):
		return variant_stamp.stale_parts(self.variant, self.inputs(env), (MANIFEST,))

	def test_an_unchanged_build_is_current(self):
		self.assertEqual(self.stale(), [])

	def test_a_staging_moved_to_another_folder_stays_current(self):
		# A staging copied or restored elsewhere is the same build: its
		# roots key relative to it, its content keys say nothing moved.
		moved = Path(self.temp.name + "-moved")
		shutil.copytree(self.temp.name, moved, copy_function=shutil.copy2)
		self.addCleanup(shutil.rmtree, moved, True)
		env = {key: value.replace(self.temp.name, str(moved)) for key, value in self.env.items()}
		inputs = variant_stamp.read_inputs(moved / "native", moved / "stage1", moved / "vsro", moved / "variant", env, self.code)
		self.assertEqual(variant_stamp.stale_parts(moved / "variant", inputs, (MANIFEST,)), [])
		(moved / "stage1" / "Map" / "r.m").write_bytes(b"another region")
		inputs = variant_stamp.read_inputs(moved / "native", moved / "stage1", moved / "vsro", moved / "variant", env, self.code)
		self.assertEqual(variant_stamp.stale_parts(moved / "variant", inputs, (MANIFEST,)), ["sources:@staging/stage1"])

	def test_a_stamp_from_before_the_relative_keys_stays_current(self):
		# The stamp every staging held when the keys became relative: its
		# staging named by absolute path. Neither the upgrade nor a move
		# rebuilds it. Its variables name nothing inside the staging, as a
		# release's do not.
		outside = tempfile.TemporaryDirectory()
		self.addCleanup(outside.cleanup)
		env = {"SRO_ALEXANDRIA": "1", "SRO_V1696_ROOT": str(self.write(Path(outside.name) / "v1696" / "Media.pk2", b"later").parent)}
		staging = Path(self.temp.name).resolve()
		prefix = variant_stamp.STAGING_PREFIX

		def absolute(text):
			return str(staging / text[len(prefix):]) if text.startswith(prefix) else text
		inputs = self.inputs(env)
		variant_stamp.write_stamp(self.variant, {**inputs,
			"arguments": {name: absolute(text) for name, text in inputs["arguments"].items()},
			"sources": {absolute(root): digest for root, digest in inputs["sources"].items()}})
		self.assertEqual(self.stale(env), [])
		moved = Path(self.temp.name + "-moved")
		shutil.copytree(self.temp.name, moved, copy_function=shutil.copy2)
		self.addCleanup(shutil.rmtree, moved, True)
		inputs = variant_stamp.read_inputs(moved / "native", moved / "stage1", moved / "vsro", moved / "variant", env, self.code)
		self.assertEqual(variant_stamp.stale_parts(moved / "variant", inputs, (MANIFEST,)), [])
		(moved / "vsro" / "Data.pk2").write_bytes(b"another archive")
		inputs = variant_stamp.read_inputs(moved / "native", moved / "stage1", moved / "vsro", moved / "variant", env, self.code)
		self.assertEqual(variant_stamp.stale_parts(moved / "variant", inputs, (MANIFEST,)), ["sources:@staging/vsro"])

	def test_a_touched_source_is_named(self):
		archive = self.vsro / "Data.pk2"
		os.utime(archive, ns=(LATER_NS, LATER_NS))
		self.assertEqual(self.stale(), [f"sources:{self.key(self.vsro)}"])

	def test_a_rerun_stage1_with_the_same_bytes_is_current(self):
		region = self.imported / "Map" / "r.m"
		region.write_bytes(b"region")
		os.utime(region, ns=(LATER_NS, LATER_NS))
		self.assertEqual(self.stale(), [])

	def test_a_changed_stage1_file_is_named(self):
		(self.imported / "Map" / "r.m").write_bytes(b"other region")
		self.assertEqual(self.stale(), [f"sources:{self.key(self.imported)}"])

	def test_the_hubs_own_stage1_output_is_not_a_native_input(self):
		# A stage 1 run in the hub rewrites its own output; a build that
		# imports from elsewhere never reads it (#4251). It used to sit
		# inside the native extraction, so the stamp skipped it in the
		# native walk; the native input is the client's archives now,
		# and a folder beside them is no input at all.
		self.write(self.native / "Alexandria_extracted" / "Data" / "navmesh" / "nv_4838.nvm", b"rewritten")
		self.assertEqual(self.stale(), [])
		self.write(self.native / "Media.pk2", b"changed native")
		self.assertEqual(self.stale(), [f"sources:{self.key(self.native)}"])

	def test_a_changed_flag_is_named(self):
		self.assertEqual(self.stale({**self.env, "SRO_ALEXANDRIA": "on"}), ["settings:SRO_ALEXANDRIA"])

	def test_parallelism_is_not_an_input(self):
		self.assertEqual(self.stale({**self.env, "SRO_BUILD_JOBS": "4"}), [])
		self.assertEqual(self.stale({**self.env, "SRO_CENSUS_JOBS": "10"}), [])

	def test_the_variant_is_never_its_own_source(self):
		sources = self.inputs()["sources"]
		self.assertNotIn(self.key(self.variant), sources)
		self.assertIn(self.key(self.native), sources)

	def test_only_importer_source_variables_are_walked(self):
		sources = self.inputs()["sources"]
		self.assertIn(self.key(Path(self.env["SRO_V1696_ROOT"])), sources)
		self.assertNotIn(self.key(Path(self.env[MACHINE_VARIABLE])), sources)

	# A variable with no row cannot change the variant: a new or moved
	# machine folder never makes it stale (#5038), a setting does.
	def test_only_setting_rows_are_inputs(self):
		moved = {**self.env, MACHINE_VARIABLE: str(Path(self.temp.name) / "elsewhere")}
		self.assertEqual(self.stale(moved), [])
		settings = self.inputs()["settings"]
		for name in (MACHINE_VARIABLE, WEBHOOK_VARIABLE, "SRO_BUILD_JOBS"):
			self.assertNotIn(name, settings)
		self.assertIn("SRO_ALEXANDRIA", settings)

	# The asset build's content cache is written by every build; walking
	# it as a source rebuilt r203's variant on each release.
	def test_the_shared_cache_is_never_a_source(self):
		cache = self.write(Path(self.temp.name) / "cache" / "actions" / "k.json", b"{}").parents[1]
		env = {**self.env, CACHE_ROOT_VARIABLE: str(cache)}
		variant_stamp.write_stamp(self.variant, self.inputs(env))
		self.assertNotIn(self.key(cache), self.inputs(env)["sources"])
		self.write(cache / "actions" / "new.json", b"{}")
		self.assertEqual(self.stale(env), [])
		self.assertEqual(self.stale({**env, CACHE_ROOT_VARIABLE: str(cache / "actions")}), [])

	# A build with no Arabia nest extraction named (SRO_ARABIA off, or a
	# contributor's tree) still stamps: the extraction has no default, so
	# only a set SRO_ARABIA_NESTS joins the sources.
	def test_an_unset_nest_extraction_is_no_source(self):
		environ = {key: value for key, value in self.env.items() if key != arabia_import.NESTS_ENV}
		sources = variant_stamp.source_roots(self.native, self.imported, self.vsro, self.variant, environ)
		self.assertIn(self.native.resolve(), sources)
		nests = Path(self.env[arabia_import.NESTS_ENV]).resolve()
		self.assertIn(nests, variant_stamp.source_roots(self.native, self.imported, self.vsro, self.variant, self.env))
		self.assertNotIn(nests, sources)

	def test_an_edited_or_extra_variant_file_rebuilds(self):
		self.write(self.variant / "extracted" / "Media_extracted" / "b.txt", b"stray")
		self.assertEqual(self.stale(),
			["the variant tree changed since it was built: extracted/Media_extracted/b.txt is new"])

	def test_the_asset_builds_own_import_does_not_rebuild(self):
		# laterClientImports.mjs writes the reverse return table beside the
		# extraction after the variant settled; r201 rebuilt for it.
		folder = next(iter(variant_settle.ASSET_BUILD_FOLDERS))
		self.write(self.variant / "extracted" / folder / "table.json", b"{}")
		self.assertEqual(self.stale(), [])

	def test_a_missing_manifest_rebuilds(self):
		(self.variant / MANIFEST).unlink()
		self.assertEqual(self.stale(), [f"missing {MANIFEST}"])

	def test_a_cleared_stamp_rebuilds(self):
		variant_stamp.clear_stamp(self.variant)
		self.assertEqual(self.stale(), ["no stamp"])

	def test_values_never_reach_the_stamp_file(self):
		text = variant_stamp.stamp_path(self.variant).read_text(encoding="utf-8")
		self.assertNotIn(SECRET, text)
		self.assertIn(VALUE_SETTING, text)


class Code(unittest.TestCase):

	def test_the_closure_holds_the_importers_and_their_node_helper(self):
		names = {path.name for path in variant_stamp.code_closure()}
		for name in ("build_alexandria_variant.py", "variant_later_layers.py", "cap110_asset_dependencies.mjs"):
			self.assertIn(name, names)


if __name__ == "__main__":
	unittest.main()
