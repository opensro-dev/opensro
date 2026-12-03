"""
===========================================================================

test_shard_switch.py - a port-only switch's overlay rows

Overlays skip blank and comment lines and a byte-order mark, as the
server's SplitTabbedText does. The switch's posture is test_build_env.py.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path)
import tempfile
import unittest
from pathlib import Path

from core import shard_switch


class Overlay(unittest.TestCase):
	def test_rows_skip_blank_and_comment_lines_and_the_mark(self):
		with tempfile.TemporaryDirectory() as root:
			path = Path(root) / "data" / "x.tsv"
			path.parent.mkdir()
			path.write_text("﻿# header\n\n// note\r\n1\tMOB_A\t5\r\n  \n1\tMOB_B\t6\n", encoding="utf-8")
			self.assertEqual(shard_switch.overlay_rows("data/x.tsv", Path(root)), [["1", "MOB_A", "5"], ["1", "MOB_B", "6"]])


if __name__ == "__main__":
	unittest.main()
