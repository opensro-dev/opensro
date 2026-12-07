"""
===========================================================================

test_key_refusal.py - a key part that stands in for content is refused

The shared refusal (scripts/core/key_refusal.py, #5569): a part that is
an absolute path, a commit id or the digest of a whole shared table is
refused with the builder's name, and the variant step keys compose
through it (variant_journal.parts_key). Content digests, relative names
and the trees' own ids stay lawful parts.

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import hashlib
import unittest

from core import key_refusal
from core.sro_paths import SCRIPTS_DATA
from variant import variant_journal

# A sha256 content digest: the lawful shape of most key parts.
DIGEST = "0" * 64
# A git commit id (40 lower hex), never a lawful key part.
COMMIT = "0123456789abcdef0123456789abcdef01234567"


class KeyRefusal(unittest.TestCase):

	def test_an_absolute_path_part_is_refused_with_the_builders_name(self):
		for part in ("C:\\Users\\builder\\tree", "D:/builds/tree", "/home/builder/tree", "\\\\share\\tree"):
			with self.assertRaisesRegex(ValueError, "a builder: key part refused"):
				key_refusal.refuse_key_part("a builder", part)

	def test_a_path_inside_a_composed_part_is_refused(self):
		with self.assertRaisesRegex(ValueError, "a builder: key part refused"):
			key_refusal.refuse_key_part("a builder", "game:Data/res/a.bsr\n/tmp/tree/file.bin")

	def test_a_commit_id_part_is_refused_and_a_content_digest_is_not(self):
		with self.assertRaisesRegex(ValueError, "a commit id"):
			key_refusal.refuse_key_part("a builder", COMMIT)
		key_refusal.refuse_key_part("a builder", DIGEST)

	def test_the_whole_shared_tables_are_refused(self):
		for name in ("build-settings.json", "published-identities.json"):
			file = SCRIPTS_DATA / name
			digest = hashlib.sha256(file.read_bytes()).hexdigest()
			with self.assertRaisesRegex(ValueError, "the digest of the whole"):
				key_refusal.refuse_key_part("a builder", digest)
			with self.assertRaisesRegex(ValueError, "the whole"):
				key_refusal.refuse_shared_table("a builder", file)

	def test_content_shaped_parts_pass(self):
		for part in ("", "rosters-a", "Media_extracted/server_dep", "game:Data/res/object.bsr", DIGEST):
			key_refusal.refuse_key_part("a builder", part)

	def test_variant_parts_key_refuses_a_path_part(self):
		parts = {"arguments": "C:\\builds\\tree", "later": "", "code": DIGEST, "sources": DIGEST, "state": DIGEST}
		with self.assertRaisesRegex(ValueError, "variant_keys: key part refused"):
			variant_journal.parts_key("step", parts)

	def test_variant_parts_key_still_digests_digest_parts(self):
		parts = {"arguments": DIGEST, "later": "", "code": DIGEST, "sources": DIGEST, "state": DIGEST}
		self.assertEqual(len(variant_journal.parts_key("step", parts)), 64)
