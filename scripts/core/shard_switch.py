"""
===========================================================================

shard_switch.py - a port-only shard switch's server overlay rows, for the
Python build

Port-only server switches (SRO_QINSHI_TOMB, SRO_MUHAN) append committed
overlay rows behind a flag that can default on in the shard registry. A
Python import that must not stage a kind those rows already define reads
them here, in the server's own framing. Whether the deployed shard has
the switch on is build_env.deployed_switch (#2024).

===========================================================================
"""
from core import build_env
from core.build_env import SERVER_ROOT

# The Qin-Shi tomb's server overlay (monster/qinshi_tomb.go,
# shared/qinshiTomb.mjs): 79 character rows the server appends while
# SRO_QINSHI_TOMB is on, which the shard registry defaults on.
QINSHI_TOMB_FLAG = "SRO_QINSHI_TOMB"
QINSHI_TOMB_CHARACTERS = "internal/game/world/monster/data/qinshi_tomb_characterdata.tsv"


# ================
# overlay_rows
#
# One committed server overlay as column rows: UTF-8, tab-separated, in
# the v1.150 table layout, with blank lines and `#` or `//` comment lines
# skipped (the server's SplitTabbedText framing).
# ================
def overlay_rows(relative_path, server_root=SERVER_ROOT):
	text = (server_root / relative_path).read_text(encoding="utf-8").lstrip("﻿")
	rows = []
	for line in text.splitlines():
		if not line.strip():
			continue
		cols = line.split("\t")
		first = cols[0].strip()
		if first.startswith("#") or first.startswith("//"):
			continue
		rows.append(cols)
	return rows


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
def server_characters(env=None, server_root=SERVER_ROOT):
	if not build_env.deployed_switch(QINSHI_TOMB_FLAG, env, server_root):
		return []
	return overlay_rows(QINSHI_TOMB_CHARACTERS, server_root)
