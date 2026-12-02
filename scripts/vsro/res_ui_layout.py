"""
===========================================================================

res_ui_layout.py - the later client's res_ui/*.2dt window layouts as data

The v1.188 and v1.696 clients describe their newer windows (the quest
list, the mini quest tracker) in binary res_ui/*.2dt files instead of
the v1.150 resinfo text. This module owns reading one: a u32 record
count, then fixed 976-byte control records. Each record names its class,
art, default text, control type, its id with the ids of its ancestors,
a colour and a screen rect (#4245), and its caption's text key (#3910). The ids repeat under every parent
(each quest slot holds its own control 7), so a control is keyed by its id path below the root: "115/56" is
control 56 of slot 115, "115" the slot, and the root window keeps its own id ("173"). A control nested deeper
than the five-cell path names only the ancestors it has room for (the Collection Book's item slots stop at
their theme parent); the reader completes the chain from that ancestor's own key.

Offsets were read from the files themselves (questlist.2dt holds 84
records, 4 + 84 * 976 = 81988 bytes; questminilist.2dt 10). The field
roles were checked against the controls the quest list draws: slot ids
5/77/85/93/101, their children 7, 8, 11, 16, 18, 19 and 75, the
tracker's root 173 at y 267. Fields whose meaning is not settled
(flags, the root word) are exported raw, never interpreted here.

Version 2 adds UV coordinates and records lenient tree repairs. Strict
reading refuses seven v1.696 files: cumunity_note, macro_1,
nifstallnetworkmsgbox, optionwnd, secondary_password, worldmapguide and
worldmapguide_re. The executable loads macro_1, nifstallnetworkmsgbox,
optionwnd, secondary_password and worldmapguide. Lenient mode attaches
misplaced records to the root.

===========================================================================
"""

import struct

LAYOUT_FORMAT = "res-ui-layout"
LAYOUT_VERSION = 2

RECORD_BYTES = 976
HEADER_BYTES = 4

CLASS_OFFSET, CLASS_BYTES = 0, 64
FRAME_OFFSET, FRAME_BYTES = 64, 256
TEXTURE_OFFSET, TEXTURE_BYTES = 320, 256
# The caption's text key (UIIT_*/UIIS_*), which the client looks up in
# textuisystem: arena_rule_select.2dt names UIIT_STT_ARENA_JOIN_WINDOW on
# its root and UIIT_CTL_ARENA_JOIN_WINDOW_COMPLETION on button 8.
TEXT_KEY_OFFSET, TEXT_KEY_BYTES = 576, 128
NAME_OFFSET, NAME_BYTES = 704, 64
TEXT_OFFSET, TEXT_BYTES = 768, 64
TYPE_OFFSET = 832
PATH_OFFSET, PATH_DEPTH = 836, 5
COLOR_OFFSET = 856
RECT_OFFSET = 860
UV_OFFSET, UV_FLOATS = 876, 8
ROOT_WORD_OFFSET = 916
FLAGS_OFFSET = 972

# Designer strings are in the Korean code page the clients were authored in.
TEXT_CODEC = "cp949"


"""
================
c_string
================
"""
def c_string(data, offset, size, codec="latin-1"):
	return bytes(data[offset:offset + size]).split(b"\0", 1)[0].decode(codec, "replace")


"""
================
archive_path

A record's art path as the archive spells it, folded to the forward
slashes and lower case the published tree uses; "" when it has none.
================
"""
def archive_path(text):
	return text.replace("\\", "/").lower()


"""
================
read_layout

One .2dt file as a layout: the root id, and every control in file order
with its key, its parent's key, its children's keys and its fields. Version
1 emits the legacy fields and is always strict; version 2 adds UVs and a
reparented list. Strict mode refuses misplaced controls, including a second
root, an unknown or ambiguous ancestor, a late parent and a duplicate key.
Lenient v2 attaches each misplaced control to the root and records its key.
Both modes refuse a bad file size, a record without an id, or no root.
================
"""
def read_layout(name, data, version=LAYOUT_VERSION, lenient=False):
	if version not in (1, 2) or (version == 1 and lenient):
		raise ValueError("unsupported layout version or lenient mode")
	if len(data) < HEADER_BYTES:
		raise ValueError(f"{name}: no record count")
	count = struct.unpack_from("<I", data, 0)[0]
	if len(data) != HEADER_BYTES + count * RECORD_BYTES:
		raise ValueError(f"{name}: {len(data)} bytes do not hold {count} records of {RECORD_BYTES}")
	root = None
	controls = []
	by_key = {}
	reparented = []
	for index in range(count):
		at = HEADER_BYTES + index * RECORD_BYTES
		ids = [value for value in struct.unpack_from(f"<{PATH_DEPTH}i", data, at + PATH_OFFSET)]
		depth = ids.index(0) if 0 in ids else PATH_DEPTH
		ids = ids[:depth]
		if not ids:
			raise ValueError(f"{name}: record {index} has no id")
		# ids run from the control up to the root.
		try:
			key, parent, root = _tree_position(name, index, ids, root, by_key)
		except ValueError:
			if not lenient or root is None:
				raise
			key = str(ids[0])
			if key in by_key:
				key = f"{ids[0]}@{index}"
			parent = str(root)
			reparented.append(key)
		control = {
			"key": key,
			"id": ids[0],
			"parent": parent,
			"children": [],
			"type": struct.unpack_from("<i", data, at + TYPE_OFFSET)[0],
			"className": c_string(data, at + CLASS_OFFSET, CLASS_BYTES),
			"rect": list(struct.unpack_from("<4i", data, at + RECT_OFFSET)),
			"frame": archive_path(c_string(data, at + FRAME_OFFSET, FRAME_BYTES)),
			"texture": archive_path(c_string(data, at + TEXTURE_OFFSET, TEXTURE_BYTES)),
			"text": c_string(data, at + TEXT_OFFSET, TEXT_BYTES, TEXT_CODEC),
			"textKey": c_string(data, at + TEXT_KEY_OFFSET, TEXT_KEY_BYTES),
			"color": struct.unpack_from("<I", data, at + COLOR_OFFSET)[0],
			"flags": struct.unpack_from("<I", data, at + FLAGS_OFFSET)[0],
			"rootWord": struct.unpack_from("<I", data, at + ROOT_WORD_OFFSET)[0],
		}
		if version == 2:
			control["uv"] = [
				round(value, 6) for value in struct.unpack_from(f"<{UV_FLOATS}f", data, at + UV_OFFSET)
			]
		if parent is not None:
			by_key[parent]["children"].append(key)
		by_key[key] = control
		controls.append(control)
	if root is None:
		raise ValueError(f"{name}: no root window")
	result = {
		"format": LAYOUT_FORMAT, "version": version, "name": name, "root": str(root), "controls": controls,
	}
	if version == 2:
		result["reparented"] = reparented
	return result


"""
================
_tree_position

Resolve a record's id path to a unique parent and key. Reject missing,
ambiguous or late ancestors and duplicate keys so the caller can either
refuse the file or reparent that record in lenient v2 mode.
================
"""
def _tree_position(name, index, ids, root, by_key):
	if len(ids) == 1:
		if root is not None:
			raise ValueError(f"{name}: a second root {ids[0]} after {root}")
		root = ids[0]
		key, parent = str(root), None
	else:
		# A five-cell path can stop before the root: the Collection Book's
		# item slots stop at 1087. Complete from the named ancestor's key;
		# strict mode never guesses when that id occurs under two branches.
		if ids[-1] == root:
			ancestors = list(reversed(ids[:-1]))
		else:
			top = str(ids[-1])
			matches = [key for key, control in by_key.items() if control["id"] == ids[-1]]
			if len(matches) > 1:
				raise ValueError(
					f"{name}: control {index} names ancestor {top}, "
					f"which is ambiguous ({', '.join(sorted(matches))})"
				)
			if not matches:
				raise ValueError(f"{name}: record {index} hangs under {ids[-1]}, not the root {root}")
			ancestors = matches[0].split("/") + list(reversed(ids[:-1]))
		key = "/".join(str(value) for value in ancestors)
		parent = "/".join(str(value) for value in ancestors[:-1]) or str(root)
		if parent not in by_key:
			raise ValueError(f"{name}: control {key} comes before its parent {parent}")
	if key in by_key:
		raise ValueError(f"{name}: control {key} appears twice")
	return key, parent, root


"""
================
layout_art

Every art path a layout names, sorted: the control textures and the frame
slots (a frame is a tile, or the start of a nine-piece frame the importer
resolves against the archive). Type-23 tree views put their folder bar,
plus and minus art in one comma-separated frame field. Split both art
fields for publication while keeping the layout's original fields intact.
================
"""
def layout_art(layout):
	textures = sorted({
		piece.strip() for control in layout["controls"] for piece in control["texture"].split(",") if piece.strip()
	})
	frames = sorted({
		piece.strip() for control in layout["controls"] for piece in control["frame"].split(",") if piece.strip()
	})
	return textures, frames
