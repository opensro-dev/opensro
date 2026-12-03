"""
===========================================================================

prepare_client_music.py - the v1.150 client's music as MP3 for the build

The build reads every client file from the archives in place (game_tree.py,
gameTree.mjs); nothing is extracted. Music is the one exception: the
browser plays MP3, and Music.pk2 holds OGG, so the tracks are converted
once on the operator's own machine and no game data enters the repository:

	<game root>/Music.pk2 -> extracted/Music_mp3/  (OGG tracks as MP3)

The client's BGM references (textdata effectenvsnd, event and fortress
music) use the ASCII-named tracks. The CP949-named tracks are referenced
only by the legacy resinfo table the port does not read, so they are not
converted. `ffmpeg -codec:a libmp3lame -q:a 0` with the recorded ffmpeg
reproduces the published MP3s byte for byte.

extracted/Music_mp3/.opensro-music.json records the archive's hash, the
encoder and each track's source and MP3 digests; a track whose record
still holds is kept, so a second run converts nothing.

	py -3 scripts/core/prepare_client_music.py

The game root is SRO_GAME_ROOT or the parent of the checkout (sro_paths.py).

===========================================================================
"""
import argparse
import hashlib
import json
import mmap
import shutil
import subprocess
import tempfile
from pathlib import Path

from core import sro_pk2
from core.atomic_write import file_digest, safe_target, write_atomically
from core.build_env import log
from core.sro_paths import GAME_ROOT

MUSIC_ARCHIVE = "Music.pk2"
# The folder under the game root's extracted/ the audio publisher reads
# (resourceIo.mjs musicSourceRoot).
MUSIC_FOLDER = Path("extracted") / "Music_mp3"
MUSIC_SUFFIX = ".mp3"
SOURCE_SUFFIX = ".ogg"
MUSIC_ENCODER_ARGS = ["-codec:a", "libmp3lame", "-q:a", "0"]
RECORD_NAME = ".opensro-music.json"
RECORD_FORMAT = "opensro-client-music-v1"


# ================
# find_ffmpeg
#
# The ffmpeg that converts the music, refused before any record changes.
# ================
def find_ffmpeg():
	ffmpeg = shutil.which("ffmpeg")
	if not ffmpeg:
		raise SystemExit("ffmpeg is not on PATH; it converts the Music.pk2 tracks (see docs/guides/GETTING_STARTED.md)")
	return ffmpeg


# ================
# ffmpeg_version
# ================
def ffmpeg_version(ffmpeg):
	result = subprocess.run([ffmpeg, "-hide_banner", "-version"], capture_output=True, text=True, check=True)
	return result.stdout.splitlines()[0]


# ================
# read_record
#
# The last run's record, or an empty one: a missing or foreign record
# keeps no track, so every track converts again.
# ================
def read_record(output):
	path = output / RECORD_NAME
	if not path.exists():
		return {}
	record = json.loads(path.read_text(encoding="utf-8"))
	return record if record.get("format") == RECORD_FORMAT else {}


# ================
# kept_track
#
# A track converts again unless its source bytes, the encoder and ffmpeg
# are unchanged since the record and its MP3 still holds the recorded bytes.
# ================
def kept_track(known, source_hash, target):
	return bool(known) and known["source"] == source_hash and target.is_file() and file_digest(target) == known["mp3"]


# ================
# convert_track
#
# One OGG as MP3 at target. A file input (not a pipe) keeps the container
# probe identical to the recorded conversions.
# ================
def convert_track(ffmpeg, stored, entry_name, target, scratch):
	source = Path(scratch) / Path(entry_name).name
	source.write_bytes(stored)
	partial = Path(scratch) / target.name
	subprocess.run(
		[ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", str(source), *MUSIC_ENCODER_ARGS, str(partial)],
		check=True
	)
	write_atomically(target, partial.read_bytes())


# ================
# prepare_music
#
# Convert the ASCII-named OGG tracks of archive_path into output. Returns
# the new record and how many tracks converted.
# ================
def prepare_music(archive_path, output, ffmpeg):
	version = ffmpeg_version(ffmpeg)
	previous = read_record(output)
	same_encoder = previous.get("ffmpeg") == version and previous.get("encoder") == MUSIC_ENCODER_ARGS
	previous_tracks = previous.get("tracks", {}) if same_encoder else {}
	tracks, converted = {}, 0
	with open(archive_path, "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
		archive_hash = hashlib.sha256(data).hexdigest()
		entries = [e for e in sro_pk2.read_directory(data) if e.path.lower().endswith(SOURCE_SUFFIX) and e.path.isascii()]
		with tempfile.TemporaryDirectory(prefix="opensro-music-") as scratch:
			for entry in entries:
				stored = sro_pk2.payload(data, entry)
				source_hash = sro_pk2.digest(stored)
				name = Path(entry.path).stem + MUSIC_SUFFIX
				target = safe_target(output, name)
				if not kept_track(previous_tracks.get(name), source_hash, target):
					convert_track(ffmpeg, stored, entry.path, target, scratch)
					converted += 1
				tracks[name] = {"source": source_hash, "mp3": file_digest(target)}
	if not tracks:
		raise SystemExit(f"{archive_path} holds no ASCII-named OGG tracks")
	record = {
		"format": RECORD_FORMAT,
		"archive": archive_path.name,
		"sha256": archive_hash,
		"ffmpeg": version,
		"encoder": MUSIC_ENCODER_ARGS,
		"tracks": tracks
	}
	return record, converted


# ================
# main
# ================
def main():
	argparse.ArgumentParser(description="Convert the v1.150 client's music to MP3 for the asset build.").parse_args()
	archive = GAME_ROOT / MUSIC_ARCHIVE
	if not archive.is_file():
		raise SystemExit(f"Game root {GAME_ROOT} lacks {MUSIC_ARCHIVE}. Set SRO_GAME_ROOT to the client folder.")
	ffmpeg = find_ffmpeg()
	output = GAME_ROOT / MUSIC_FOLDER
	log(f"{MUSIC_ARCHIVE} -> {MUSIC_FOLDER.as_posix()}")
	record, converted = prepare_music(archive, output, ffmpeg)
	write_atomically(output / RECORD_NAME, (json.dumps(record, indent=2, ensure_ascii=False) + "\n").encode("utf-8"))
	log(f"  {len(record['tracks'])} tracks, {converted} converted. Next: pnpm assets doctor")

