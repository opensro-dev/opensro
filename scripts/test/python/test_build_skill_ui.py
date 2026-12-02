"""
===========================================================================

test_build_skill_ui.py - asking build_skill_ui for help writes nothing

build_skill_ui.main writes assets/data/skillUi.json into the shared
generated tree. --help and an unknown argument must stop before it
reads or writes a file.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import contextlib
import io
import unittest
from unittest import mock

from build import build_skill_ui


class Arguments(unittest.TestCase):
	# ================
	# test_help_and_unknown_arguments_stop_before_any_file
	# ================
	def test_help_and_unknown_arguments_stop_before_any_file(self):
		cases = {"--help": 0, "--surprise": 2}
		for argument, code in cases.items():
			with self.subTest(argument), mock.patch.object(build_skill_ui, "project") as project, \
					contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()), \
					self.assertRaises(SystemExit) as stop:
				build_skill_ui.main([argument])
			self.assertEqual(stop.exception.code, code)
			project.assert_not_called()


if __name__ == "__main__":
	unittest.main()
