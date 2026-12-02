"""
===========================================================================

test_particle_certificate.py - the particle certificate across build variants

The archive's identity must hold exactly; the `absent` list is a tolerance
list every build variant shares (#5185): a native build references fewer
archive-absent effects than the cap-110 expansion, and that is no drift.
Synthetic certificates only: no archive is read.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import unittest

from analysis.verify_particle_archive import drift

IDENTITY = {'format': 'sro-particle-archive-v1', 'archive': 'Particles.pk2', 'sha256': 'ab', 'bytes': 10,
	'directoryBlocks': 1, 'directoryHash': 'cd', 'files': 2, 'verifiedExtractedEfp': 2}
FILES = {'system/present.efp': {}}
NATIVE_ABSENT = 'monster/system_appear.efp'
EXPANSION_ABSENT = 'system/system_hwan2_keep.efp'
PINNED = {**IDENTITY, 'absent': [NATIVE_ABSENT, EXPANSION_ABSENT]}


# ================
# CertificateTests
# ================
class CertificateTests(unittest.TestCase):
	# ================
	# test_a_native_build_referencing_fewer_absent_effects_holds
	# ================
	def test_a_native_build_referencing_fewer_absent_effects_holds(self):
		self.assertIsNone(drift(PINNED, IDENTITY, {NATIVE_ABSENT}, FILES))

	# ================
	# test_the_expansion_build_holds
	# ================
	def test_the_expansion_build_holds(self):
		self.assertIsNone(drift(PINNED, IDENTITY, {NATIVE_ABSENT, EXPANSION_ABSENT}, FILES))

	# ================
	# test_an_unlisted_missing_reference_fails
	# ================
	def test_an_unlisted_missing_reference_fails(self):
		reason = drift(PINNED, IDENTITY, {NATIVE_ABSENT, 'system/new_missing.efp'}, FILES)
		self.assertIn('system/new_missing.efp', reason)

	# ================
	# test_a_moved_archive_fails
	# ================
	def test_a_moved_archive_fails(self):
		self.assertIn('identity', drift(PINNED, {**IDENTITY, 'sha256': 'ef'}, {NATIVE_ABSENT}, FILES))

	# ================
	# test_a_listed_name_found_in_the_archive_fails
	# ================
	def test_a_listed_name_found_in_the_archive_fails(self):
		files = {**FILES, EXPANSION_ABSENT: {}}
		self.assertIn(EXPANSION_ABSENT, drift(PINNED, IDENTITY, {NATIVE_ABSENT}, files))


if __name__ == '__main__':
	unittest.main()
