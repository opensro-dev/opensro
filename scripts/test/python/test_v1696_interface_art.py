"""
===========================================================================

test_v1696_interface_art.py - v1.696 interface art: twins, cache, pruning

Synthetic archive paths and bytes exercise where v1.696 art lands (#5148):
a texture identical to v1.150 is shared, a group shares whole or not at
all, the decode cache lives outside the published tree, and the image
root keeps only what the steps publish now. No retail data.

===========================================================================
"""
import script_paths  # noqa: F401
import json
import tempfile
import unittest
from pathlib import Path

from core import game_tree
from vsro import v1696_interface_art as art

# Synthetic archive entries: a twin texture, a changed one, and a frame
# whose parts are all twins (shared) or only partly (kept on v1.696).
SAME = "interface/same.ddj"
CHANGED = "interface/changed.ddj"
FRAME = "interface/frame_"
FRAME_PARTS = ("interface/frame_left_up.ddj", "interface/frame_mid_up.ddj")
PARTIAL = "interface/part_"
PARTIAL_PARTS = ("interface/part_left_up.ddj", "interface/part_mid_up.ddj")
TWINS = {SAME, *FRAME_PARTS, PARTIAL_PARTS[0]}


# ================
# read_entry - archive bytes stand-in: the path itself.
# ================
def read_entry(entry):
	return entry.encode("ascii")


# ================
# twin - the synthetic twin set in place of v1.150's extraction.
# ================
def twin(entry, _data):
	return entry in TWINS


# ================
# decode_stub - stand in for the PNG writer and record each decode.
# ================
def decode_stub(decoded):
	def decode(data, target):
		decoded.append(data)
		target.parent.mkdir(parents=True, exist_ok=True)
		target.write_bytes(data)
	return decode


class TwinTest(unittest.TestCase):
	"""Art identical to v1.150 is shared; a group shares whole or not at all."""

	# ================
	# test_twins_and_frames - a twin and a whole frame share; a partial frame keeps every part.
	# ================
	def test_twins_and_frames(self):
		entries = [SAME, CHANGED, *FRAME_PARTS, *PARTIAL_PARTS]
		groups = art.frame_groups(entries, [FRAME, PARTIAL.upper()])
		decode, shared = art.split_twins(read_entry, entries, groups, twin)
		self.assertEqual(decode, sorted([CHANGED, *PARTIAL_PARTS]))
		self.assertEqual(shared, sorted(["interface/same", FRAME, *(art.art_stem(part) for part in FRAME_PARTS)]))

	# ================
	# test_overlapping_groups - a group broken by another's drop breaks too.
	# ================
	def test_overlapping_groups(self):
		entries = [SAME, *FRAME_PARTS, *PARTIAL_PARTS]
		# The button group holds SAME and a frame part; the frame breaks only
		# because the partial group took its mid part out of the twins.
		groups = [
			(None, {SAME, FRAME_PARTS[0]}),
			(FRAME, set(FRAME_PARTS)),
			(None, {FRAME_PARTS[1], PARTIAL_PARTS[1]}),
		]
		decode, shared = art.split_twins(read_entry, entries, groups, twin)
		# part_left_up is in no group here, so it stays a lone twin.
		self.assertEqual(decode, sorted(set(entries) - {PARTIAL_PARTS[0]}))
		self.assertEqual(shared, [art.art_stem(PARTIAL_PARTS[0])])

	# ================
	# test_is_twin_needs_bytes_and_publication - equal bytes alone do not share.
	# ================
	def test_is_twin_needs_bytes_and_publication(self):
		with tempfile.TemporaryDirectory() as folder:
			extracted, public = Path(folder) / "extracted", Path(folder) / "public"
			source = extracted / art.V1150_MEDIA / SAME
			source.parent.mkdir(parents=True)
			source.write_bytes(b"same")
			tree = game_tree.files_tree(extracted)
			self.assertFalse(art.is_twin(SAME, b"same", tree, public))
			png = public / art.v1150_image(SAME).lstrip("/")
			png.parent.mkdir(parents=True)
			png.write_bytes(b"png")
			self.assertTrue(art.is_twin(SAME, b"same", tree, public))
			self.assertFalse(art.is_twin(SAME, b"other", tree, public))
			self.assertFalse(art.is_twin(CHANGED, b"same", tree, public))


class CacheTest(unittest.TestCase):
	"""The decode cache spares unchanged art and never ships."""

	# ================
	# test_cache - a matching digest and PNG avoid another decode.
	# ================
	def test_cache(self):
		with tempfile.TemporaryDirectory() as folder:
			root, decoded, cache = Path(folder), [], {}
			decode = decode_stub(decoded)
			paths, count = art.publish_art(lambda _: b"a", ["a.ddj"], cache, decode, root)
			self.assertEqual((paths, count, decoded), (["/assets/images/v1696/a.png"], 1, [b"a"]))
			self.assertEqual(art.publish_art(lambda _: b"a", ["a.ddj"], cache, decode, root)[1], 0)
			self.assertEqual(art.publish_art(lambda _: b"b", ["a.ddj"], cache, decode, root)[1], 1)
			old = {paths[0]: "old-version:" + cache[paths[0]].split(":", 1)[1]}
			self.assertEqual(art.publish_art(lambda _: b"b", ["a.ddj"], old, decode, root)[1], 1)
			(root / paths[0].lstrip("/")).unlink()
			self.assertEqual(art.publish_art(lambda _: b"b", ["a.ddj"], cache, decode, root)[1], 1)
			self.assertEqual(decoded, [b"a", b"b", b"b", b"b"])

	# ================
	# test_cache_round_trip - the state document reads back; a foreign one is empty.
	# ================
	def test_cache_round_trip(self):
		with tempfile.TemporaryDirectory() as folder:
			path = Path(folder) / art.DECODE_CACHE
			self.assertEqual(art.load_cache(path), {})
			art.save_cache({"/assets/images/v1696/a.png": "1:aa"}, path)
			self.assertEqual(art.load_cache(path), {"/assets/images/v1696/a.png": "1:aa"})
			path.write_text(json.dumps({"format": "other", "sources": {"x": "y"}}), encoding="utf-8")
			self.assertEqual(art.load_cache(path), {})

	# ================
	# test_prune - files the steps no longer publish leave the root and the cache.
	# ================
	def test_prune(self):
		with tempfile.TemporaryDirectory() as folder:
			root, cache = Path(folder), {}
			paths, _ = art.publish_art(read_entry, [SAME, CHANGED], cache, decode_stub([]), root)
			keep = {art.public_image(CHANGED)}
			# A dry run names exactly what the real prune removes, and removes nothing.
			planned = art.prune_images(keep, cache, root, dry_run=True)
			self.assertEqual(planned, [art.public_image(SAME)])
			self.assertTrue((root / art.public_image(SAME).lstrip("/")).exists())
			self.assertEqual(sorted(cache), sorted(paths))
			removed = art.prune_images(keep, cache, root)
			self.assertEqual(removed, planned)
			self.assertFalse((root / art.public_image(SAME).lstrip("/")).exists())
			self.assertTrue((root / art.public_image(CHANGED).lstrip("/")).exists())
			self.assertEqual(list(cache), [art.public_image(CHANGED)])
			self.assertEqual(art.prune_images(set(), {}, root / "absent"), [])


if __name__ == "__main__":
	unittest.main()
