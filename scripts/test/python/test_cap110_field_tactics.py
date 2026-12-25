"""
===========================================================================
test_cap110_field_tactics.py - client placements and their promotion policy.
===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import unittest

from cap110 import cap110_monsters as monsters


class FieldTacticsTests(unittest.TestCase):
	# ================
	# test_field_promotion_exceptions
	#
	# Preserve the one rolling Heron in its sector without promoting
	# every Heron, the other tomb anchors or the field Unique.
	# ================
	def test_field_promotion_exceptions(self):
		placements = [
			("MOB_SD_APIS", 19001, 0, 0, 0),
			("MOB_SD_BASTET", 29376, 1578.08, 823.81, 1769.05),
			("MOB_SD_HERON", 29633, 430.76, 823, 1557.18),
			("MOB_SD_HERON", 29633, 937.57001, 819.5, 1768.78),
		]
		refs = {p[0]: 1 for p in placements}
		rows = monsters.client_field_population(placements, refs)["Rows"]
		self.assertEqual([r["ChampionGenPercentage"] for r in rows], [0, 0, 0, 10])
		for row in rows:
			self.assertEqual(bool(row["Controls"]["ChampionID"]), row["Champion"] is not None)
			self.assertEqual(row["Codename"] != monsters.APIS_CODENAME, row["Champion"] is not None)
			self.assertEqual(row["Controls"]["TraceData"], 500)
		self.assertEqual(monsters.client_controls()["TraceBoundary"], 0)
		self.assertEqual(monsters.client_controls()["SightRange"], 100)
