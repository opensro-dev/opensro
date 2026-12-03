"""
===========================================================================

test_variant_code.py - a step's code key: one reading a batch, settings heard

A build keys every journaled step's code in one batch, and each key
names the same shared modules. These tests hold what the batch may and
may not do: read a file once, key it exactly as an unbatched key does,
and see an edit made between two batches. A step's settings are the
reads it was heard making, each keyed by its answer in the build's one
resolution (build_env.resolve): a setting it never read, a variable no
row declares, a path's spelling or white space never move its key.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import build_env
from core import state_document
from variant import variant_code
from variant import variant_journal

SHARED = "LIMIT = 3\n\n\ndef shared():\n\treturn LIMIT\n"
STEP = "import shared\n\n\ndef run():\n\treturn shared.shared()\n"
# Rows of the shipped tables: a build-only switch and a source.
SWITCH = "SRO_PETS"
SOURCE = "SRO_VSRO_ROOT"
SWITCH_READ = f"{build_env.SETTING_READ} {SWITCH}"
SOURCE_READ = f"{build_env.SETTING_READ} {SOURCE}"
# A variable that only says where the content caches sit: no row.
CACHE_ROOT = "SRO_SHARED_CACHE_ROOT"


class CodeKeys(unittest.TestCase):
	def setUp(self):
		self.folder = tempfile.TemporaryDirectory()
		self.addCleanup(self.folder.cleanup)
		self.root = Path(self.folder.name)
		self.shared = self.root / "shared.py"
		self.steps = [self.root / "first.py", self.root / "second.py"]
		self.shared.write_bytes(SHARED.encode("utf-8"))
		for step in self.steps:
			step.write_bytes(STEP.encode("utf-8"))
		# The memo is the module's; no test may read another's entries.
		kept = dict(variant_code.CONTENT_DIGESTS)
		variant_code.CONTENT_DIGESTS.clear()
		self.addCleanup(variant_code.CONTENT_DIGESTS.update, kept)
		self.addCleanup(variant_code.CONTENT_DIGESTS.clear)

	# ================
	# keys
	#
	# Both steps' keys: each ran its own file and shared.shared, and was
	# heard making the reads heard.
	# ================
	def keys(self, environ=None, heard=(SWITCH_READ,)):
		document = build_env.resolve(environ or {})
		return [
			variant_code.code_key(
				[step, self.shared], self.root, document, frozenset({step.name, "shared.py"}),
				{step.name: ("run",), "shared.py": ("shared",)}, None, heard,
			)
			for step in self.steps
		]

	def test_a_batch_keys_as_single_keys_do_and_reads_each_file_once(self):
		single = self.keys()
		opened = []
		read = Path.read_bytes

		def counted(path):
			opened.append(path.name)
			return read(path)
		with mock.patch.object(Path, "read_bytes", counted), variant_code.one_reading():
			batched = self.keys()
		self.assertEqual(batched, single)
		self.assertEqual(sorted(opened), ["first.py", "second.py", "shared.py"])

	def test_an_edit_between_two_batches_is_seen(self):
		with variant_code.one_reading():
			before = self.keys()
		self.shared.write_bytes(SHARED.replace("return LIMIT", "return LIMIT + 1").encode("utf-8"))
		with variant_code.one_reading():
			after = self.keys()
		self.assertNotEqual(before[0], after[0])
		self.assertNotEqual(before[1], after[1])

	def test_a_file_that_is_gone_keys_as_gone_in_a_batch_too(self):
		self.shared.unlink()
		single = self.keys()
		with variant_code.one_reading():
			self.assertEqual(self.keys(), single)

	def test_a_kept_digest_still_moves_with_its_setting(self):
		on = self.keys({SWITCH: "on"})
		record = self.root / "state" / "digests.json"
		variant_code.save_content_digests(record)
		variant_code.CONTENT_DIGESTS.clear()
		variant_code.load_content_digests(record)
		self.assertTrue(variant_code.CONTENT_DIGESTS)
		parsed = []
		content = variant_code.code_content

		def counted(*args):
			parsed.append(args[0].name)
			return content(*args)
		with mock.patch.object(variant_code, "code_content", counted):
			self.assertEqual(self.keys({SWITCH: "on"}), on)
			self.assertNotEqual(self.keys({SWITCH: "off"})[0], on[0])
		# A warm memo answers without parsing anything again.
		self.assertEqual(parsed, [])

	def test_a_variable_no_row_declares_never_moves_a_step_key(self):
		# Where the caches sit, a worker count: set by the release tool, not a bare shell.
		with variant_code.one_reading():
			unset = self.keys()
			self.assertEqual(self.keys({CACHE_ROOT: "H:/build/cache", "SRO_BUILD_JOBS": "8"}), unset)
			# A setting the step read still moves the key beside them.
			self.assertNotEqual(self.keys({CACHE_ROOT: "H:/build/cache", SWITCH: "off"}), unset)

	def test_a_setting_the_step_was_never_heard_reading_never_moves_its_key(self):
		with variant_code.one_reading():
			self.assertEqual(self.keys({SWITCH: "on"}, heard=()), self.keys({SWITCH: "off"}, heard=()))

	def test_a_source_keys_by_whether_it_is_named_not_by_its_text(self):
		folder = str(self.root)
		with variant_code.one_reading():
			named = self.keys({SOURCE: folder}, heard=(SOURCE_READ,))
			# One folder spelled two ways, and another folder: where it sits is not code.
			self.assertEqual(self.keys({SOURCE: folder.replace("\\", "/")}, heard=(SOURCE_READ,)), named)
			self.assertEqual(self.keys({SOURCE: str(self.root / "elsewhere")}, heard=(SOURCE_READ,)), named)
			# Named against not named is a difference: an unset root skips imports.
			self.assertNotEqual(self.keys(heard=(SOURCE_READ,)), named)
			self.assertNotEqual(self.keys({SOURCE: "  "}, heard=(SOURCE_READ,)), named)

	def test_white_space_around_a_value_never_moves_a_key(self):
		on = self.keys({SWITCH: "on"})
		# What a bash read over Python's output leaves on Windows, and friends.
		for dressed in ("on\r", " on", "on\r\n", "\ton "):
			self.assertEqual(self.keys({SWITCH: dressed}), on, repr(dressed))
		self.assertNotEqual(self.keys({SWITCH: "off\r"}), on)

	def test_a_code_key_is_the_digest_of_its_components_and_they_name_what_moved(self):
		ran = frozenset({"first.py", "shared.py"})
		functions = {"first.py": ("run",), "shared.py": ("shared",)}
		document = build_env.resolve({SWITCH: "on"})
		with variant_code.one_reading():
			was = variant_code.code_key_parts([self.steps[0], self.shared], self.root, document, ran, functions,
				None, (SWITCH_READ,))
			self.assertEqual(variant_code.parts_code_key(was), self.keys({SWITCH: "on"})[0])
		self.assertEqual(sorted(was), ["file first.py", "file shared.py", SWITCH_READ])
		self.assertEqual(variant_code.flag_values(was, document), {SWITCH_READ: "on"})
		self.shared.write_bytes(SHARED.replace("LIMIT = 3", "LIMIT = 4").encode("utf-8"))
		now = variant_code.code_key_parts([self.steps[0], self.shared], self.root, document, ran, functions)
		moved = variant_journal.moved_code(
			{"parts": was, "values": {SWITCH_READ: "on"}}, {"parts": now, "values": {}}
		)
		self.assertEqual(moved, ["file shared.py: content", f"{SWITCH_READ}: 'on' -> unset"])
		# An entry journaled before components were kept says so, and names nothing it does not know.
		self.assertEqual(variant_journal.moved_code(None, {"parts": now, "values": {}}), [variant_journal.CODE_NOT_ITEMIZED])

	def test_a_record_of_the_digests_alone_is_not_taken(self):
		record = self.root / "state" / "digests.json"
		record.parent.mkdir(parents=True)
		state_document.write_document(record, variant_code.CONTENT_DIGESTS_FORMAT, "digests", {"a" * 64: "b" * 64}, 2)
		variant_code.load_content_digests(record)
		self.assertEqual(variant_code.CONTENT_DIGESTS, {})


if __name__ == "__main__":
	unittest.main()
