"""
===========================================================================

test_variant_code.py - a step's code key: one reading a batch, flags kept

A build keys every journaled step's code in one batch, and each key
names the same shared modules. These tests hold what the batch may and
may not do: read a file once, key it exactly as an unbatched key does,
see an edit made between two batches, and keep each file's flag names
beside its digest so a warm memo still moves the key when a flag moves.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import state_document
from variant import variant_code
from variant import variant_journal

SHARED = "import os\nLIMIT = 3\n\n\ndef shared():\n\treturn os.environ.get(\"SRO_SHARED_FLAG\")\n"
STEP = "import shared\n\n\ndef run():\n\treturn shared.shared()\n"


# ================
# CodeKeys
#
# A checkout of three files: one module both steps import and one file
# each step ran.
# ================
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
	# Both steps' keys: each ran its own file and shared.shared.
	# ================
	def keys(self, environ=None):
		return [
			variant_code.code_key(
				[step, self.shared], self.root, environ or {}, frozenset({step.name, "shared.py"}),
				{step.name: ("run",), "shared.py": ("shared",)},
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
		self.shared.write_bytes(SHARED.replace("return os", "return 1 or os").encode("utf-8"))
		with variant_code.one_reading():
			after = self.keys()
		self.assertNotEqual(before[0], after[0])
		self.assertNotEqual(before[1], after[1])

	def test_a_file_that_is_gone_keys_as_gone_in_a_batch_too(self):
		self.shared.unlink()
		single = self.keys()
		with variant_code.one_reading():
			self.assertEqual(self.keys(), single)

	def test_a_kept_digest_still_moves_with_its_flag(self):
		on = self.keys({"SRO_SHARED_FLAG": "1"})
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
			self.assertEqual(self.keys({"SRO_SHARED_FLAG": "1"}), on)
			self.assertNotEqual(self.keys({"SRO_SHARED_FLAG": "2"})[0], on[0])
		# A warm memo answers without parsing anything again.
		self.assertEqual(parsed, [])

	def test_where_the_content_caches_sit_never_moves_a_step_key(self):
		# Every step imports the module that names the caches' root; the
		# release tool sets it and a bare shell does not.
		named = SHARED + "\n\nCACHE = \"" + variant_code.variant_stamp.SHARED_CACHE_ROOT_ENV + "\"\n"
		self.shared.write_bytes(named.encode("utf-8"))
		cache = variant_code.variant_stamp.SHARED_CACHE_ROOT_ENV
		with variant_code.one_reading():
			unset = self.keys()
			self.assertEqual(self.keys({cache: "H:/build/cache"}), unset)
			self.assertEqual(self.keys({cache: "D:/another/cache"}), unset)
			# The stamp's whole list keys as unset: a worker count is on it.
			self.assertEqual(variant_code.KEYED_AS_UNSET, variant_code.variant_stamp.IGNORED_ENV)
			self.assertEqual(variant_code.flag_key("SRO_BUILD_JOBS", {"SRO_BUILD_JOBS": "8"}), variant_code.flag_key("SRO_BUILD_JOBS", {}))
			# A flag that does decide the bytes still moves the key beside it.
			self.assertNotEqual(self.keys({cache: "H:/build/cache", "SRO_SHARED_FLAG": "1"}), unset)

	def test_a_source_variable_keys_by_whether_it_names_a_source_not_by_its_text(self):
		# build_env names the VSRO root's variable and every step imports it.
		self.shared.write_bytes((SHARED + "\n\nVSRO = \"SRO_VSRO_ROOT\"\n").encode("utf-8"))
		folder = str(self.root)
		with variant_code.one_reading():
			named = self.keys({"SRO_VSRO_ROOT": folder})
			# One folder spelled two ways, and another folder: where it sits is not code.
			self.assertEqual(self.keys({"SRO_VSRO_ROOT": folder.replace("\\", "/")}), named)
			self.assertEqual(self.keys({"SRO_VSRO_ROOT": str(self.root / "elsewhere")}), named)
			# Named against not named is a difference: an unset root skips imports.
			self.assertNotEqual(self.keys(), named)
			self.assertNotEqual(self.keys({"SRO_VSRO_ROOT": "  "}), named)
		# An output root of the asset build is no source, and a switch keys by its value.
		self.assertFalse(variant_code.variant_stamp.names_source("SRO_GAME_ROOT", folder))
		self.assertNotEqual(variant_code.flag_key("SRO_SHARED_FLAG", {"SRO_SHARED_FLAG": "1"}),
			variant_code.flag_key("SRO_SHARED_FLAG", {"SRO_SHARED_FLAG": "2"}))

	def test_white_space_around_a_value_no_reader_sees_never_moves_a_key(self):
		on = self.keys({"SRO_SHARED_FLAG": "on"})
		# What a bash read over Python's output leaves on Windows, and friends.
		for dressed in ("on\r", " on", "on\r\n", "\ton "):
			self.assertEqual(self.keys({"SRO_SHARED_FLAG": dressed}), on, repr(dressed))
		self.assertNotEqual(self.keys({"SRO_SHARED_FLAG": "off\r"}), on)

	def test_a_code_key_is_the_digest_of_its_components_and_they_name_what_moved(self):
		with variant_code.one_reading():
			was = variant_code.code_key_parts([self.steps[0], self.shared], self.root, {"SRO_SHARED_FLAG": "1"},
				frozenset({"first.py", "shared.py"}), {"first.py": ("run",), "shared.py": ("shared",)})
			self.assertEqual(variant_code.parts_code_key(was), self.keys({"SRO_SHARED_FLAG": "1"})[0])
		self.assertEqual(sorted(was), ["file first.py", "file shared.py", "flag SRO_SHARED_FLAG"])
		self.assertEqual(variant_code.flag_values(was, {"SRO_SHARED_FLAG": "1"}), {"SRO_SHARED_FLAG": "1"})
		self.shared.write_bytes(SHARED.replace("LIMIT = 3", "LIMIT = 4").encode("utf-8"))
		now = variant_code.code_key_parts([self.steps[0], self.shared], self.root, {},
			frozenset({"first.py", "shared.py"}), {"first.py": ("run",), "shared.py": ("shared",)})
		moved = variant_journal.moved_code(
			{"parts": was, "values": {"SRO_SHARED_FLAG": "1"}}, {"parts": now, "values": {"SRO_SHARED_FLAG": None}}
		)
		self.assertEqual(moved, ["file shared.py: content", "flag SRO_SHARED_FLAG: '1' -> unset"])
		# An entry journaled before components were kept says so, and names nothing it does not know.
		self.assertEqual(variant_journal.moved_code(None, {"parts": now, "values": {}}), [variant_journal.CODE_NOT_ITEMIZED])

	def test_a_flag_in_a_function_the_step_never_ran_is_not_its_flag(self):
		self.shared.write_bytes((SHARED + "\n\ndef other():\n\treturn \"SRO_OTHER_FLAG\"\n").encode("utf-8"))
		with variant_code.one_reading():
			self.assertEqual(self.keys({"SRO_OTHER_FLAG": "1"}), self.keys({"SRO_OTHER_FLAG": "2"}))

	def test_a_record_of_the_digests_alone_is_not_taken(self):
		record = self.root / "state" / "digests.json"
		record.parent.mkdir(parents=True)
		state_document.write_document(record, variant_code.CONTENT_DIGESTS_FORMAT, "digests", {"a" * 64: "b" * 64}, 2)
		variant_code.load_content_digests(record)
		self.assertEqual(variant_code.CONTENT_DIGESTS, {})


if __name__ == "__main__":
	unittest.main()
