"""
===========================================================================

shard_switch.py - a port-only shard switch's server overlay rows, for the
Python build

Port-only server switches (SRO_QINSHI_TOMB, SRO_MUHAN) append committed
overlay rows behind a flag that can default on in the shard registry. A
Python import that must not stage a kind those rows already define reads
them here, in the server's own framing. Whether the deployed shard has
the switch on is build_env.deployed_switch (#2024); the server tree is
the path owner's (sro_paths.server_source_root).

===========================================================================
"""
from core import build_env

# The Qin-Shi tomb's server overlay (monster/qinshi_tomb.go,
# shared/qinshiTomb.mjs): 79 character rows the server appends while
# SRO_QINSHI_TOMB is on, which the shard registry defaults on.
QINSHI_TOMB_FLAG = "SRO_QINSHI_TOMB"
QINSHI_TOMB_CHARACTERS = "internal/game/world/monster/data/qinshi_tomb_characterdata.tsv"
# The server's SplitTabbedText framing: a byte-order mark it drops, the
# column separator, and the markers of a comment line.
BYTE_ORDER_MARK = "﻿"
COLUMN_SEPARATOR = "\t"
COMMENT_MARKERS = ("#", "//")


# ================
# overlay_rows
#
# One committed server overlay as column rows: UTF-8, tab-separated, in
# the v1.150 table layout, with blank lines and comment lines skipped.
# ================
def overlay_rows(relative_path, server_root=None):
	text = (build_env.server_tree(server_root) / relative_path).read_text(encoding="utf-8")
	lines = text.lstrip(BYTE_ORDER_MARK).splitlines()
	return [line.split(COLUMN_SEPARATOR) for line in lines if is_row(line)]


def is_row(line):
	"""A line the server reads as a row: not blank, not a comment."""
	return bool(line.strip()) and not line.split(COLUMN_SEPARATOR)[0].strip().startswith(COMMENT_MARKERS)


# ================
# server_characters
#
# The character rows the deployed server appends to the tree's own: the
# Qin-Shi tomb's overlay while the shard admits it, else none. A kind
# among them stands on the server's row. An import never stages it a
# second time (one codename, one row: the roster bake and the server's
# tomb family both refuse a duplicate), and names it by the row's
# identity when one of its skills summons it.
# ================
def server_characters(env=None, server_root=None):
	if not build_env.deployed_switch(QINSHI_TOMB_FLAG, env, server_root):
		return []
	return overlay_rows(QINSHI_TOMB_CHARACTERS, server_root)
