"""
===========================================================================

state_layout.py - where each entry of a .state folder lives

The Python twin of scripts/lib/stateLayout.mjs, reading the same table
(scripts/lib/state-layout.json): every .state entry sits in one of five
role folders (cache, ledgers, locks, logs, re), an unlisted name is
refused, and an entry still at its old flat place is used there until
`node scripts/lib/stateLayout.mjs migrate` moves it (the reason is in
stateLayout.mjs).
Side-effect free on import, like checkout_root.py, so revtool can take
it without sro_paths' root resolution.

===========================================================================
"""
from __future__ import annotations

import json
from pathlib import Path

STATE_FOLDER = ".state"
_LAYOUT = json.loads((Path(__file__).resolve().parents[1] / "lib" / "state-layout.json").read_text(encoding="utf-8"))
STATE_ROLES = tuple(_LAYOUT["roles"])
STATE_ENTRIES = dict(_LAYOUT["entries"])


# ================
# entry_place
#
# Where an entry lives below its state root: <role>/<name>, or <role>
# itself when the entry is the role folder (locks).
# ================
def entry_place(name: str) -> tuple[str, ...]:
	role = STATE_ENTRIES.get(name)
	if role is None:
		raise ValueError(f".state entry {name!r} is not in scripts/lib/state-layout.json: add it there with its "
						 f"role ({', '.join(STATE_ROLES)}) so it lands in one of the five folders")
	return (role,) if role == name else (role, name)


# ================
# state_path
#
# The path of entry name (plus any parts below it) in state_root: its role
# folder, or its old flat place while it is still there unmoved.
# ================
def state_path(state_root: Path, name: str, *rest) -> Path:
	place = entry_place(name)
	placed = Path(state_root).joinpath(*place)
	flat = Path(state_root) / name
	at = flat if len(place) > 1 and not placed.exists() and flat.exists() else placed
	return at.joinpath(*rest)
