# ===========================================================================
#
# test_named_variables.py - the SRO_* variables checked-in code can read
#
# The list is what makes a machine-only variable no cache-key input; outside
# a git checkout there is no list and every variable stays an input.
#
# ===========================================================================
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import tempfile
import unittest
from pathlib import Path

from core import named_variables
from core.sro_paths import REPO_ROOT

# Built at run time so that this file does not name it.
UNNAMED = "SRO_" + "NEVER_SPELLED_ANYWHERE"


class NamedVariables(unittest.TestCase):
	def test_a_flag_the_code_reads_is_named(self):
		self.assertTrue(named_variables.is_named_variable(REPO_ROOT, "SRO_ALEXANDRIA"))

	def test_a_variable_no_file_spells_is_not(self):
		self.assertFalse(named_variables.is_named_variable(REPO_ROOT, UNNAMED))

	def test_outside_a_checkout_every_variable_counts(self):
		with tempfile.TemporaryDirectory() as folder:
			self.assertTrue(named_variables.is_named_variable(Path(folder), UNNAMED))


if __name__ == "__main__":
	unittest.main()
