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
from core.build_env import SERVER_ROOT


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
