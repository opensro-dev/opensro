"""
===========================================================================

pin_file.py - read a checked-in archive pin file, or stop

Every importer that reads a later client's archives checks them against a
pin file committed beside it first (the supply chain is pinned, never
guessed): vsro_archive_pins.json, v1696_archive_pins.json, the avatar and
content archive pins. Seven importers read those files, each with its own
copy of the same checks. They read them here, and every check of an
archive against its pin is verify_pinned_archive: one rule, one refusal
wording and one per-process record of what was verified, where three
verifiers used to keep their own (#5038). Every archive table is read
through archive_pins, the one place a test stands pins in
(stand_in_pins); the item and mall imports check the v1.696 client
through V1696.

The v1.150 client's own identities (retail, and the local variants with
what each changes) are scripts/data/v1150_client_pins.json, which
`pnpm assets doctor` reports; nothing refuses an unknown v1.150 client.

A pin file is the opposite contract of a build-state file
(state_document.py): a cache that cannot be read counts as empty and costs
a rebuild, but a pin that cannot be read must stop the import, because
reading an unchecked archive is exactly what the pin exists to prevent.

===========================================================================
"""
from __future__ import annotations

from contextlib import contextmanager
import json
from dataclasses import dataclass
from pathlib import Path
import zipfile

from core.sro_paths import V1696_ARCHIVE_PINS

# The format of every archive table (vsro_archive_pins.json,
# v1696_archive_pins.json): {"format", "archives": {name: sha256}}.
ARCHIVE_PIN_FORMAT = "opensro-vsro-archive-pins-v1"


# ================
# read_pin_field
#
# The `field` of a pin file in `format`, which must be an instance of
# `kind` (dict for the archive tables, str for a single sha256). Stops the
# import with a message naming the file when the file is missing,
# unreadable, of another format or without that field.
# ================
def read_pin_field(path, format: str, field: str, kind: type = dict):
	try:
		pin = json.loads(Path(path).read_text(encoding="utf-8"))
	except (OSError, ValueError) as error:
		raise SystemExit(f"{path} is unreadable: {error}")
	if not isinstance(pin, dict) or pin.get("format") != format or not isinstance(pin.get(field), kind):
		raise SystemExit(f"{path} is not a {format} pin file")
	return pin[field]


# ================
# PinnedClient
#
# What a refusal names for one pinned client: its pin file, what the
# root must be (the flag or variable that names it) and the sentence
# that says why the client is pinned.
# ================
@dataclass(frozen=True)
class PinnedClient:
	pin_file: Path
	where: str
	sentence: str = ""


# The v1.696 client the item, mall and later-world imports read. An import
# whose refusal should name its own content passes its own PinnedClient
# (later_world_import's specs); the pins are the same file.
V1696 = PinnedClient(
	V1696_ARCHIVE_PINS,
	"--v1696-root (SRO_V1696_ROOT) must be the pinned v1.696 client folder",
	"The v1.696 content is built from one pinned v1.696 client; its archives are never committed.",
)


# Archive tables a test stands in, by resolved pin-file path
# (stand_in_pins). Empty in a build.
_stand_ins = {}


# ================
# archive_pins
#
# The {name: sha256} table of an archive pin file: the one reader every
# importer goes through, so a test stands pins in here and nowhere else.
# ================
def archive_pins(pin_path):
	stand_in = _stand_ins.get(str(Path(pin_path).resolve()))
	if stand_in is not None:
		return dict(stand_in)
	return read_pin_field(pin_path, ARCHIVE_PIN_FORMAT, "archives")


# ================
# stand_in_pins
#
# For a test: archive_pins(pin_path) answers pins inside the block, so
# an import checks fixture archives against fixture hashes through the
# same verifier a build uses.
# ================
@contextmanager
def stand_in_pins(pin_path, pins):
	key = str(Path(pin_path).resolve())
	previous = _stand_ins.get(key)
	_stand_ins[key] = dict(pins)
	try:
		yield
	finally:
		if previous is None:
			_stand_ins.pop(key, None)
		else:
			_stand_ins[key] = previous


# ================
# pinned_sha256
#
# The single sha256 a one-archive pin file in `format` records (the
# avatars and content zips).
# ================
def pinned_sha256(pin_path, format: str) -> str:
	return read_pin_field(pin_path, format, "sha256", str)


# Every archive this process verified, by resolved path:
# {"name", "size", "mtimeNs", "sha256"}. A record is trusted only while
# its sha256 is the pin asked for now, so one record serves every client
# without letting one client's archive pass for another's.
_verified = {}


# ================
# verify_pinned_archive
#
# The archive `name`.pk2 under root against pins (name -> sha256) before
# any of it is read: the pins must name it, the file must exist and its
# sha256 must match. A process hashes each archive once. Returns the path.
# ================
def verify_pinned_archive(client: PinnedClient, root, name: str, pins) -> Path:
	path = Path(root) / f"{name}.pk2"
	expected = pins.get(name)
	if expected is None:
		raise SystemExit(f"{Path(client.pin_file).name} pins no {name}.pk2; pin the archive before reading it")
	key = str(path.resolve())
	record = _verified.get(key)
	if record is not None and record.get("sha256") == expected:
		return path
	if not path.is_file():
		raise SystemExit(f"{path} not found; {client.where}")
	# Imported here: prepare_client_resources loads the pk2 reader and its
	# cipher, which a caller of read_pin_field alone must not need.
	from core.prepare_client_resources import file_digest
	actual = file_digest(path)
	if actual != expected:
		raise SystemExit(
			f"{path} does not match its pin in {Path(client.pin_file).name}: sha256 is {actual}, pinned is {expected}. "
			+ client.sentence
		)
	stat = path.stat()
	_verified[key] = {"name": name, "size": stat.st_size, "mtimeNs": stat.st_mtime_ns, "sha256": actual}
	return path


# ================
# require_pinned_archives
#
# Every archive in names against its pin, before any of them is read.
# pins defaults to the client's own pin file (archive_pins).
# ================
def require_pinned_archives(client: PinnedClient, root, names, pins=None):
	if pins is None:
		pins = archive_pins(client.pin_file)
	for name in names:
		verify_pinned_archive(client, root, name, pins)


# ================
# verified_records / admit_verified_record / forget_verified_archives
#
# The per-process record, for a later step of the same build that trusts
# this one's hashes (import_vsro_alexandria's record, #3590), and for a
# test that starts from nothing verified.
# ================
def verified_records():
	return dict(_verified)


def admit_verified_record(key: str, record):
	_verified[key] = record


def forget_verified_archives():
	_verified.clear()


# ================
# require_pinned_archive
#
# One archive of the client pin_path pins. `where` says what root must
# be. Returns the archive's path.
# ================
def require_pinned_archive(pin_path, root, name: str, where: str) -> Path:
	return verify_pinned_archive(PinnedClient(Path(pin_path), where), root, name, archive_pins(pin_path))


# A pinned archive's entries are written at this fixed time, so packing
# the same export twice yields the same sha256.
ZIP_TIME = (1980, 1, 1, 0, 0, 0)


# ================
# write_archive
#
# A pinned archive (the avatars and content zips): sorted entries at
# ZIP_TIME, so the bytes depend on the entries alone.
# ================
def write_archive(path, entries):
	with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
		for name in sorted(entries):
			info = zipfile.ZipInfo(name, date_time=ZIP_TIME)
			info.compress_type = zipfile.ZIP_DEFLATED
			info.create_system = 0
			archive.writestr(info, entries[name])
