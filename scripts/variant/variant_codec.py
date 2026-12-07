"""
===========================================================================

variant_codec.py - a variant step's summary, held exactly in the journal

A step returns a summary its caller reads on every build: the journal must
hand back the same value when the step replays instead of running. JSON
carries most of it; bytes are held as blobs (variant_blobs.py), tuples stay
tuples, and a dict keyed by anything but strings is held as its pairs. A
value the journal cannot carry is Unrecordable, and its step runs on every
build. variant_steps.py journals what this module encodes.

===========================================================================
"""
from __future__ import annotations

from pathlib import Path

from variant import variant_blobs

# The single key of the dict encode_result writes in place of a value JSON
# cannot hold: bytes (as their blob's sha256), a tuple (as its items), a
# dict with keys that are not strings (as its [key, value] pairs).
BYTES_MARKER = "@bytes"
TUPLE_MARKER = "@tuple"
PAIRS_MARKER = "@pairs"
RESULT_MARKERS = ({BYTES_MARKER}, {TUPLE_MARKER}, {PAIRS_MARKER})
# What a held dict key may be; anything else is Unrecordable.
PAIR_KEY_TYPES = (bool, int, float, str, tuple)
# What JSON holds as it is.
PLAIN_TYPES = (bool, int, float, str)


# ================
# Unrecordable
# ================
class Unrecordable(Exception):
	"""A summary holds a type the journal cannot carry."""


# ================
# encode_result
#
# JSON, with bytes held as blobs and tuples kept tuples. A dict keyed by
# anything but strings (the skill summary's counts by mastery), or one
# whose keys would read as a marker, is held as its pairs, so it comes
# back with the same keys. Anything else the journal cannot hold raises
# Unrecordable, and the step runs on every build and says why.
# ================
def encode_result(value, variant_root: Path):
	if value is None or isinstance(value, PLAIN_TYPES):
		return value
	if isinstance(value, bytes):
		return {BYTES_MARKER: variant_blobs.store_blob_bytes(variant_root, value)}
	if isinstance(value, tuple):
		return {TUPLE_MARKER: [encode_result(item, variant_root) for item in value]}
	if isinstance(value, list):
		return [encode_result(item, variant_root) for item in value]
	if isinstance(value, dict):
		return encode_dict(value, variant_root)
	raise Unrecordable(f"a summary value of type {type(value).__name__}")


# ================
# encode_dict
#
# A dict as itself when JSON reads it back the same: every key a string,
# and the keys not one of the markers. Otherwise as its pairs.
# ================
def encode_dict(value: dict, variant_root: Path):
	if all(isinstance(key, str) for key in value) and set(value) not in RESULT_MARKERS:
		return {key: encode_result(item, variant_root) for key, item in value.items()}
	unheld = [key for key in value if key is not None and not isinstance(key, PAIR_KEY_TYPES)]
	if unheld:
		raise Unrecordable(f"a summary key of type {type(unheld[0]).__name__}")
	return {PAIRS_MARKER: [[encode_result(key, variant_root), encode_result(item, variant_root)]
		for key, item in value.items()]}


# ================
# decode_result
#
# What encode_result was given, from what it wrote.
# ================
def decode_result(value, variant_root: Path):
	if isinstance(value, dict):
		return decode_dict(value, variant_root)
	if isinstance(value, list):
		return [decode_result(item, variant_root) for item in value]
	return value


# ================
# decode_dict
#
# A held dict: one of the markers' values, or a plain dict of results.
# ================
def decode_dict(value: dict, variant_root: Path):
	keys = set(value)
	if keys == {BYTES_MARKER}:
		return variant_blobs.blob_path(variant_root, value[BYTES_MARKER]).read_bytes()
	if keys == {TUPLE_MARKER}:
		return tuple(decode_result(item, variant_root) for item in value[TUPLE_MARKER])
	if keys == {PAIRS_MARKER}:
		return {decode_result(key, variant_root): decode_result(item, variant_root)
			for key, item in value[PAIRS_MARKER]}
	return {key: decode_result(item, variant_root) for key, item in value.items()}
