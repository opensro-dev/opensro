"""
===========================================================================

test_variant_pin.py - the release pin in a step's Python dependency closure

The real pin sits in scripts/data. A fixture outside the checkout misses
codeStamp's JSON literal scan, which added it back after classify_pin.

===========================================================================
"""
import script_paths  # noqa: F401
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core import published_ids
from variant import variant_keys


class VariantPin(unittest.TestCase):
	# ================
	# test_only_direct_reads_key_the_entire_pin
	# ================
	def test_only_direct_reads_key_the_entire_pin(self):
		with tempfile.TemporaryDirectory() as folder:
			repo = Path(folder)
			pin = repo / "scripts" / "data" / published_ids.PIN.name
			pin.parent.mkdir(parents=True)
			module = repo / "reader.py"
			module.write_text(f'PIN = "{pin.name}"\nTABLE = "other.json"\n', encoding="utf-8")
			other = pin.with_name("other.json")
			other.write_text("{}", encoding="utf-8")
			with mock.patch.object(published_ids, "PIN", pin):
				self.check_keys(repo, pin, other)

	# ================
	# check_keys
	# ================
	def check_keys(self, repo, pin, other):
		def keys():
			steps = variant_keys.StepKeys(repo / "variant", [], {}, repo, repo)
			records = [
				variant_keys.code_record({"code": files, "flags": {}, "keying": variant_keys.REACH_KEYING})
				for files in (["reader.py"], ["reader.py", pin.relative_to(repo).as_posix()])
			]
			steps.key_code(records)
			return [steps.recorded_code_key(record) for record in records]

		pin.write_text("{}", encoding="utf-8")
		implicit, direct = keys()
		pin.write_text('{"A": 10}', encoding="utf-8")
		reused, changed = keys()
		self.assertEqual(implicit, reused)
		self.assertNotEqual(direct, changed)
		other.write_text('{"B": 20}', encoding="utf-8")
		self.assertNotEqual(reused, keys()[0])
