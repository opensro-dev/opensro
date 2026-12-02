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


class Unrecordable(Exception):
	"""A summary holds a type the journal cannot carry."""


# The single-key dicts encode_result writes in place of a value.
RESULT_MARKERS = ({"@bytes"}, {"@tuple"}, {"@pairs"})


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
	if value is None or isinstance(value, (bool, int, float, str)):
		return value
	if isinstance(value, bytes):
		return {"@bytes": variant_blobs.store_blob_bytes(variant_root, value)}
	if isinstance(value, tuple):
		return {"@tuple": [encode_result(item, variant_root) for item in value]}
	if isinstance(value, list):
		return [encode_result(item, variant_root) for item in value]
	if isinstance(value, dict):
		if all(isinstance(key, str) for key in value) and set(value) not in RESULT_MARKERS:
			return {key: encode_result(item, variant_root) for key, item in value.items()}
		for key in value:
			if key is not None and not isinstance(key, (bool, int, float, str, tuple)):
				raise Unrecordable(f"a summary key of type {type(key).__name__}")
		return {"@pairs": [[encode_result(key, variant_root), encode_result(item, variant_root)]
			for key, item in value.items()]}
	raise Unrecordable(f"a summary value of type {type(value).__name__}")


# ================
# decode_result
# ================
def decode_result(value, variant_root: Path):
	if isinstance(value, dict):
		if set(value) == {"@bytes"}:
			return variant_blobs.blob_path(variant_root, value["@bytes"]).read_bytes()
		if set(value) == {"@tuple"}:
			return tuple(decode_result(item, variant_root) for item in value["@tuple"])
		if set(value) == {"@pairs"}:
			return {decode_result(key, variant_root): decode_result(item, variant_root)
				for key, item in value["@pairs"]}
		return {key: decode_result(item, variant_root) for key, item in value.items()}
	if isinstance(value, list):
		return [decode_result(item, variant_root) for item in value]
	return value
