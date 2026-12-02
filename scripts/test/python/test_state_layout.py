"""
===========================================================================

test_state_layout.py - the Python side of the .state layout

state_layout.state_path places an entry exactly as stateLayout.mjs does
(both read scripts/lib/state-layout.json), keeps an unmoved entry at its
flat place, and refuses an unlisted name; sro_paths.build_state_path goes
through it.

	py -3 -B -m unittest discover -s scripts/test/python

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ and its build folders on sys.path, #3410)
import tempfile
import unittest
from pathlib import Path

import sro_paths  # noqa: E402
from state_layout import STATE_ENTRIES, STATE_ROLES, state_path  # noqa: E402


class StateLayoutTests(unittest.TestCase):
	def setUp(self):
		self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))

	def test_every_entry_names_one_of_at_most_five_roles(self):
		self.assertLessEqual(len(STATE_ROLES), 5)
		for name, role in STATE_ENTRIES.items():
			self.assertIn(role, STATE_ROLES, name)

	def test_an_entry_lands_in_its_role_folder(self):
		self.assertEqual(state_path(self.root, "vsro-import", "x"), self.root / "cache" / "vsro-import" / "x")
		self.assertEqual(state_path(self.root, "locks", "a.lock"), self.root / "locks" / "a.lock")

	def test_an_unmoved_entry_stays_at_its_flat_place(self):
		(self.root / "vsro-import").mkdir()
		self.assertEqual(state_path(self.root, "vsro-import"), self.root / "vsro-import")
		(self.root / "cache" / "vsro-import").mkdir(parents=True)
		self.assertEqual(state_path(self.root, "vsro-import"), self.root / "cache" / "vsro-import")

	def test_an_unlisted_name_is_refused(self):
		with self.assertRaisesRegex(ValueError, "state-layout.json"):
			state_path(self.root, "brand-new-cache")

	def test_the_build_state_goes_through_the_layout(self):
		self.assertEqual(sro_paths.build_state_path("vsro-import"),
						 state_path(sro_paths.BUILD_STATE_ROOT, "vsro-import"))


if __name__ == "__main__":
	unittest.main()
