"""Regression tests for the shared native ranks and the removable later overlay."""
import script_paths  # noqa: F401
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import pk2_fixture
from cap110 import cap110_skill_import as tier
from cap110 import cap110_skills as skills
from cap110 import warlock_passive as passive
from content import variant_tables
from core import game_tree, sro_pk2

RATES = ("200", "225", "250")
DURATIONS = ("20", "40", "60")
WEAPON_NONE = "255"


# ================
# ranks
# Give the later client different IDs and prices to catch row replacement.
# ================
def ranks(later):
	rows = []
	for index, code in enumerate(sorted(passive.SHARED)):
		row = ["0"] * skills.SKILL_COLUMNS
		row[skills.SERVICE] = "1"
		row[skills.CODENAME] = code
		row[skills.IDENTITY] = str((10656 if later else 9100) + index)
		row[skills.SP] = "500" if later else "53"
		row[passive.WEAPON] = passive.ROD if later else WEAPON_NONE
		row[passive.PROGRAM:passive.DURATION_END] = passive.SET_DURATION + [DURATIONS[index], "0"]
		if later:
			row[passive.DURATION_END:passive.END] = [passive.BERSERK, RATES[index]] + passive.REQUIRE_ROD
		rows.append(row)
	return rows


class WarlockImportTests(unittest.TestCase):
	# ================
	# test_upgrade_preserves_metadata
	# ================
	def test_upgrade_preserves_metadata(self):
		native = ranks(False)
		expected = ranks(True)
		for row, original in zip(expected, native):
			row[skills.SP] = original[skills.SP]
			row[skills.IDENTITY] = original[skills.IDENTITY]
		other = "other\\ttext\\r\\n\\n".encode("utf-16-le")
		raw = variant_tables.encode_rows(native) + other
		result = passive.upgrade(raw, ranks(True)[::-1])
		self.assertEqual(result, variant_tables.encode_rows(expected) + other)

	# ================
	# test_incomplete_or_changed_rank_fails
	# ================
	def test_incomplete_or_changed_rank_fails(self):
		raw = variant_tables.encode_rows(ranks(False))
		rows = ranks(True)
		for invalid in (rows[1:], rows + rows[:1]):
			with self.assertRaises(ValueError):
				passive.upgrade(raw, invalid)
		rows[0][passive.END - 1] = "1"
		with self.assertRaises(ValueError):
			passive.upgrade(raw, rows)

	# ================
	# test_off_restores_native_and_refuses_foreign_edits
	# ================
	@mock.patch.object(tier, "enabled", return_value=False)
	def test_off_restores_native_and_refuses_foreign_edits(self, _enabled):
		with tempfile.TemporaryDirectory() as temp:
			root = Path(temp)
			raw = variant_tables.encode_rows(ranks(False))
			source = pk2_fixture.native_client(root / "native", pk2_fixture.text_files({passive.SHARD: raw}))
			output = root / "out"
			path = variant_tables.text_path(passive.SHARD)
			upgrade = passive.upgrade(raw, ranks(True))
			with game_tree.variant_tree(source, output) as variant:
				variant.write(path, upgrade)
			marker = output / tier.REPORT_NAME
			marker.write_text(json.dumps({passive.DIGEST: "stale"}), encoding="utf-8")
			with self.assertRaisesRegex(ValueError, "locally changed"):
				tier.add_skills(None, source, output)
			marker.write_text(json.dumps({passive.DIGEST: sro_pk2.digest(upgrade)}), encoding="utf-8")
			tier.add_skills(None, source, output)
			with game_tree.variant_tree(source, output) as variant:
				self.assertEqual(variant.read(path), raw)
				self.assertIsNone(variant.laid_file(path))
