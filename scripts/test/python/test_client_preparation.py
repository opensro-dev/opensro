"""
===========================================================================

test_client_preparation.py - the PK2 reader and the music preparation

Builds small synthetic PK2 archives with the client's directory cipher, so
the reader (scripts/core/sro_pk2.py) and the one preparation the build
still makes (scripts/core/prepare_client_music.py: Music.pk2's OGG tracks
as MP3, recorded in .opensro-music.json) are tested without game data:
nested folders, CP949 names with ASCII-only case folding, directory guards
and path containment. The doctor runs as a process against scratch game
roots. ArchiveBuilder and sample_archive are shared with the importer
suites through pk2_fixture.py: keep them still.

	py -3 -B -m unittest discover -s scripts/test/python

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


from core import atomic_write
from core import prepare_client_music as music
from core import sro_pk2

HEADER_BYTES = 256


def _swap(value):
	return b"".join(value[i:i + 4][::-1] for i in range(0, len(value), 4))


class ArchiveBuilder:
	"""A PK2 writer for tests: one directory block per folder."""

	def __init__(self):
		self.blocks = {}
		self.payloads = bytearray()
		self.next_block = HEADER_BYTES

	def folder(self, entries):
		"""
		entries: (kind, raw name, start, size) rows; returns the block offset.
		A chain of 0 ends the folder.
		"""
		offset = self.next_block
		self.next_block += sro_pk2.BLOCK_BYTES
		self.blocks[offset] = entries
		return offset

	def build(self, chains=None):
		chains = chains or {}
		payload_base = self.next_block
		data = bytearray(sro_pk2.SIGNATURE.ljust(HEADER_BYTES, b"\0"))
		cipher = sro_pk2.directory_cipher()
		for offset in sorted(self.blocks):
			block = bytearray(sro_pk2.BLOCK_BYTES)
			for index, (kind, name, start, size) in enumerate(self.blocks[offset]):
				row = bytearray(sro_pk2.ENTRY_BYTES)
				row[0] = kind
				row[1:1 + len(name)] = name
				resolved = start if kind == sro_pk2.ENTRY_FOLDER else payload_base + start
				struct.pack_into("<QIQ", row, sro_pk2.ENTRY_EXTENT_OFFSET, resolved, size, 0)
				block[index * sro_pk2.ENTRY_BYTES:(index + 1) * sro_pk2.ENTRY_BYTES] = row
			if offset in chains:
				last = (sro_pk2.ENTRIES_PER_BLOCK - 1) * sro_pk2.ENTRY_BYTES
				struct.pack_into("<Q", block, last + sro_pk2.ENTRY_CHAIN_OFFSET, chains[offset])
			data += _swap(cipher.encrypt(_swap(bytes(block))))
		data += self.payloads
		return bytes(data)

	def add_payload(self, value):
		start = len(self.payloads)
		self.payloads += value
		return start, len(value)


def sample_archive():
	"""root: Readme.TXT, 텍스쳐/검.ddj (CP949), nested/deep.bin."""
	builder = ArchiveBuilder()
	root = builder.folder([])
	korean = builder.folder([])
	nested = builder.folder([])
	readme = builder.add_payload(b"hello")
	sword = builder.add_payload(b"\x01\x02\x03")
	deep = builder.add_payload(b"deep bytes")
	builder.blocks[root] = [
		(sro_pk2.ENTRY_FILE, b"Readme.TXT", *readme),
		(sro_pk2.ENTRY_FOLDER, "텍스쳐".encode("cp949"), korean, 0),
		(sro_pk2.ENTRY_FOLDER, b"nested", nested, 0),
	]
	builder.blocks[korean] = [
		(sro_pk2.ENTRY_FOLDER, b".", korean, 0),
		(sro_pk2.ENTRY_FILE, "검.ddj".encode("cp949"), *sword),
	]
	builder.blocks[nested] = [(sro_pk2.ENTRY_FILE, b"deep.bin", *deep)]
	return builder.build()


class ReaderTests(unittest.TestCase):
	def test_walks_nested_folders_with_original_names(self):
		data = sample_archive()
		entries = {e.path: sro_pk2.payload(data, e) for e in sro_pk2.read_directory(data)}
		self.assertEqual(entries, {
			"Readme.TXT": b"hello",
			"텍스쳐/검.ddj": b"\x01\x02\x03",
			"nested/deep.bin": b"deep bytes",
		})

	def test_a_mapped_archive_reads_as_its_bytes(self):
		# The importers read Media.pk2 through map_archive, not read_bytes.
		with tempfile.TemporaryDirectory() as scratch:
			path = Path(scratch) / "Media.pk2"
			path.write_bytes(sample_archive())
			mapped = sro_pk2.map_archive(path)
			try:
				entries = {e.path: sro_pk2.payload(mapped, e) for e in sro_pk2.read_directory(mapped)}
			finally:
				mapped.close()
		self.assertEqual(entries["텍스쳐/검.ddj"], b"\x01\x02\x03")
		self.assertEqual(entries["nested/deep.bin"], b"deep bytes")

	def test_folds_ascii_only(self):
		# str.lower() would also fold non-ASCII letters: on Latin-1-decoded
		# CP949 bytes that corrupts Korean lead bytes (0xC0-0xDE).
		self.assertEqual(sro_pk2.fold_ascii("Dunhuang/돈황.OGG"), "dunhuang/돈황.ogg")
		self.assertEqual(sro_pk2.fold_ascii("\xc5\xc0"), "\xc5\xc0")

	def test_refuses_two_names_that_fold_together(self):
		builder = ArchiveBuilder()
		root = builder.folder([])
		first, second = builder.add_payload(b"a"), builder.add_payload(b"b")
		builder.blocks[root] = [(sro_pk2.ENTRY_FILE, b"Same.txt", *first), (sro_pk2.ENTRY_FILE, b"same.TXT", *second)]
		with self.assertRaisesRegex(ValueError, "duplicate"):
			sro_pk2.read_directory(builder.build())

	def test_refuses_a_cyclic_chain(self):
		builder = ArchiveBuilder()
		root = builder.folder([(sro_pk2.ENTRY_FILE, b"x", 0, 0)])
		with self.assertRaisesRegex(ValueError, "cyclic"):
			sro_pk2.read_directory(builder.build(chains={root: root}))

	def test_refuses_another_signature(self):
		with self.assertRaisesRegex(ValueError, "signature"):
			sro_pk2.read_directory(b"not an archive".ljust(4096, b"\0"))


def nested_archive(name=b"Inner.txt"):
	"""A root folder holding one subfolder (its own directory block) with one file."""
	builder = ArchiveBuilder()
	root = builder.folder([])
	inner = builder.folder([(sro_pk2.ENTRY_FILE, name, *builder.add_payload(b"payload"))])
	builder.blocks[root] = [(sro_pk2.ENTRY_FOLDER, b"Folder", inner, 0)]
	return builder.build()


class KeptWalkTests(unittest.TestCase):
	"""#4337: a directory is walked once for the same directory bytes, in a process and across builds."""

	def setUp(self):
		sro_pk2._walks.clear()
		self.addCleanup(sro_pk2._walks.clear)
		self.cache = self.enterContext(tempfile.TemporaryDirectory())
		self.enterContext(mock.patch.dict(os.environ, {"SRO_SHARED_CACHE_ROOT": self.cache}))
		self.walk = self.enterContext(mock.patch.object(sro_pk2, "walk_directory", wraps=sro_pk2.walk_directory))

	def entries(self, data):
		return [(entry.path, entry.offset, entry.size) for entry in sro_pk2.read_directory(data)]

	def test_the_same_directory_is_walked_once(self):
		data = nested_archive()
		first = sro_pk2.read_directory(data)
		walked = [(entry.path, entry.offset, entry.size) for entry in first]
		first[0].offset = 0
		self.assertEqual(self.entries(bytes(data)), walked, "a caller's edit stays in its own entries")
		self.assertEqual(self.walk.call_count, 1)

	def test_a_changed_inner_block_is_walked_again(self):
		# Same length and the same root block: only the subfolder's block moved.
		self.assertEqual(self.entries(nested_archive(b"Inner.txt")), [("Folder/Inner.txt", 5376, 7)])
		self.assertEqual(self.entries(nested_archive(b"Other.txt")), [("Folder/Other.txt", 5376, 7)])
		self.assertEqual(self.walk.call_count, 2)

	def test_a_later_build_reads_the_shared_walk_and_never_trusts_a_bad_one(self):
		data = nested_archive()
		with mock.patch.object(sro_pk2, "DIRECTORY_CACHE_MIN_ENTRIES", 1):
			walked = self.entries(data)
			sro_pk2._walks.clear()
			self.assertEqual(self.entries(data), walked)
			self.assertEqual(self.walk.call_count, 1, "a new process read the shared walk")
			[record] = Path(self.cache).rglob("*.json")
			for bad in (b"not json", b'{"blocks": [[256, "' + b"0" * 64 + b'"]], "files": []}'):
				record.write_bytes(bad)
				sro_pk2._walks.clear()
				self.assertEqual(self.entries(data), walked)
		self.assertEqual(self.walk.call_count, 3)

	def test_a_small_directory_stays_out_of_the_shared_cache(self):
		self.entries(nested_archive())
		self.assertEqual(list(Path(self.cache).rglob("*.json")), [])


def music_archive():
	"""Music.pk2 shape: two ASCII OGG tracks, a CP949-named one, a non-track."""
	builder = ArchiveBuilder()
	root = builder.folder([])
	one = builder.add_payload(b"ogg-one")
	two = builder.add_payload(b"ogg-two")
	korean = builder.add_payload(b"ogg-korean")
	note = builder.add_payload(b"not music")
	builder.blocks[root] = [
		(sro_pk2.ENTRY_FILE, b"one.ogg", *one),
		(sro_pk2.ENTRY_FILE, b"two.OGG", *two),
		(sro_pk2.ENTRY_FILE, "음악.ogg".encode("cp949"), *korean),
		(sro_pk2.ENTRY_FILE, b"notes.txt", *note),
	]
	return builder.build()


def fake_convert(ffmpeg, stored, entry_name, target, scratch):
	"""The encoder seam, without ffmpeg: the MP3 is its source, named."""
	target.parent.mkdir(parents=True, exist_ok=True)
	target.write_bytes(b"mp3:" + stored)


class MusicTests(unittest.TestCase):
	"""prepare_client_music: only ASCII OGG tracks convert, and a kept track converts once."""

	def prepare(self, scratch):
		archive = Path(scratch) / music.MUSIC_ARCHIVE
		archive.write_bytes(music_archive())
		output = Path(scratch) / "Music_mp3"
		with mock.patch.object(music, "ffmpeg_version", return_value="stub 1.0"), \
			mock.patch.object(music, "convert_track", side_effect=fake_convert):
			record, converted = music.prepare_music(archive, output, "stub-ffmpeg")
		# main() persists the record; the kept-track rule reads it back.
		output.mkdir(parents=True, exist_ok=True)
		(output / music.RECORD_NAME).write_text(json.dumps(record), encoding="utf-8")
		return archive, output, (record, converted)

	def test_converts_only_ascii_ogg_tracks_and_records_them(self):
		with tempfile.TemporaryDirectory() as scratch:
			archive, output, (record, converted) = self.prepare(scratch)
			self.assertEqual(converted, 2)
			self.assertEqual(sorted(record["tracks"]), ["one.mp3", "two.mp3"])
			self.assertEqual(record["format"], music.RECORD_FORMAT)
			self.assertEqual(record["archive"], music.MUSIC_ARCHIVE)
			self.assertEqual((output / "one.mp3").read_bytes(), b"mp3:ogg-one")
			self.assertFalse((output / "음악.mp3").exists())

	def test_a_kept_track_converts_once_and_a_tampered_one_again(self):
		with tempfile.TemporaryDirectory() as scratch:
			archive, output, _ = self.prepare(scratch)
			with mock.patch.object(music, "ffmpeg_version", return_value="stub 1.0"), \
				mock.patch.object(music, "convert_track", side_effect=fake_convert):
				self.assertEqual(music.prepare_music(archive, output, "stub-ffmpeg")[1], 0)
				(output / "one.mp3").write_bytes(b"tampered")
				self.assertEqual(music.prepare_music(archive, output, "stub-ffmpeg")[1], 1)

	def test_a_foreign_record_keeps_no_track(self):
		with tempfile.TemporaryDirectory() as scratch:
			output = Path(scratch)
			(output / music.RECORD_NAME).write_text('{"format": "other", "tracks": {}}', encoding="utf-8")
			self.assertEqual(music.read_record(output), {})


class SafeTargetTests(unittest.TestCase):
	def test_refuses_names_that_leave_the_output_folder(self):
		with tempfile.TemporaryDirectory() as scratch:
			root = Path(scratch)
			for name in ("../escape.txt", "a/../../b", "stream:alternate", "c:/x"):
				with self.assertRaises(ValueError, msg=name):
					atomic_write.safe_target(root, name)
			self.assertEqual(atomic_write.safe_target(root, "a/b.txt"), root / "a" / "b.txt")


REPO_ROOT = Path(__file__).resolve().parents[3]
# What the build reads in the game root (clientInputs.mjs): the client
# files and the four archives in place, plus the converted music folder.
CLIENT_FILES = ("SRO_Client.exe", "Particles.pk2", "Media.pk2", "Data.pk2", "Map.pk2")


LATER_SOURCES = ("SRO_VSRO_ROOT", "SRO_V1696_ROOT", "SRO_AVATARS_ZIP")
PORTABLE_MIPS = "SRO_PORTABLE_MIPS"


def run_doctor(game_root, **later):
	env = {k: v for k, v in os.environ.items() if k not in LATER_SOURCES and k != PORTABLE_MIPS}
	env.update(later, SRO_GAME_ROOT=str(game_root))
	return subprocess.run(["node", "scripts/build/assets_doctor.mjs"], cwd=REPO_ROOT, env=env, capture_output=True, text=True)


def complete_root(root):
	for name in CLIENT_FILES:
		(Path(root) / name).write_bytes(b"x")
	music_folder = Path(root) / "extracted" / "Music_mp3"
	music_folder.mkdir(parents=True)
	(music_folder / "track.mp3").write_bytes(b"x")


class DoctorTests(unittest.TestCase):
	"""The doctor and the builds' preflight (scripts/build/shared/clientInputs.mjs)."""

	def test_an_empty_root_lists_every_missing_input(self):
		with tempfile.TemporaryDirectory() as root:
			result = run_doctor(root)
			self.assertEqual(result.returncode, 1)
			for name in (*CLIENT_FILES, "Music_mp3"):
				self.assertIn(name, result.stdout)

	def test_a_complete_root_passes_the_build_inputs(self):
		with tempfile.TemporaryDirectory() as root:
			complete_root(root)
			result = run_doctor(root)
			self.assertRegex(result.stdout, r"ok\s+build inputs")
			self.assertNotIn("build input  ", result.stdout.replace("build inputs", ""))

	def test_a_v1150_client_alone_is_ready_and_names_each_later_source(self):
		# #4466: a contributor with only a v1.150 client was told nothing
		# about the later sources; each now shows, with what it adds.
		with tempfile.TemporaryDirectory() as root:
			complete_root(root)
			result = run_doctor(root)
			for name in LATER_SOURCES:
				self.assertRegex(result.stdout, rf"warn\s+{name}\s+not set: no ")
			self.assertNotRegex(result.stdout, r"FAIL\s+SRO_")

	def test_a_named_later_source_without_its_archive_fails(self):
		with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as later:
			complete_root(root)
			result = run_doctor(root, SRO_V1696_ROOT=later)
			self.assertEqual(result.returncode, 1)
			self.assertRegex(result.stdout, r"FAIL\s+SRO_V1696_ROOT\s+.*Media\.pk2 is missing")
			(Path(later) / "Media.pk2").write_bytes(b"x")
			self.assertRegex(run_doctor(root, SRO_V1696_ROOT=later).stdout, r"ok\s+SRO_V1696_ROOT")

	@unittest.skipUnless(sys.platform == "win32", "the DirectX runtime is checked on Windows only")
	def test_a_missing_directx_runtime_fails_unless_portable_mips_are_chosen(self):
		# A fresh clone without the runtime and with SRO_PORTABLE_MIPS=1 builds
		# (nativeMipGenerator.mjs), so the doctor must not call that host a
		# failure; without the opt-in the build stops, and so does the doctor.
		with tempfile.TemporaryDirectory() as root, tempfile.TemporaryDirectory() as windir:
			complete_root(root)
			result = run_doctor(root, WINDIR=windir)
			self.assertRegex(result.stdout, r"FAIL\s+DirectX runtime\s+.*SRO_PORTABLE_MIPS=1")
			result = run_doctor(root, WINDIR=windir, **{PORTABLE_MIPS: "1"})
			self.assertRegex(result.stdout, r"warn\s+DirectX runtime\s+.*portable mips")
			self.assertNotRegex(result.stdout, r"FAIL\s+DirectX")

	def test_an_empty_music_folder_counts_as_missing(self):
		with tempfile.TemporaryDirectory() as root:
			(Path(root) / "extracted" / "Music_mp3").mkdir(parents=True)
			self.assertIn("holds no converted music", run_doctor(root).stdout)

	def test_a_leftover_extraction_record_fails_and_names_it(self):
		with tempfile.TemporaryDirectory() as root:
			complete_root(root)
			record = Path(root) / "extracted" / ".opensro-preparation.json"
			record.write_text("{}", encoding="utf-8")
			result = run_doctor(root)
			self.assertEqual(result.returncode, 1)
			self.assertIn("left over from the retired extraction", result.stdout)


if __name__ == "__main__":
	unittest.main()
