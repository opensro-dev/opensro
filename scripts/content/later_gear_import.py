"""
===========================================================================

later_gear_import.py - the 12th degree gear (v1.696, #4574).

Port-only, not native. SRO_MAX_ITEM_DEGREE=12 on top of SRO_CAP110_ITEMS
stages the 282 pieces an Awaken Stone makes of 11th degree gear: the A, B
and C piece of every weapon, shield, garment and accessory of both races.
Any other value leaves the 12th degree out and reaps a previous import.

The client that supplies the 10th and 11th degree has no 12th, so these
rows are the v1.696 client's own: required level 101, its statistics and
its prices, of which 188 sell for nothing. Their links to 13th degree gear
and to a strengthening item no build has are cleared, as the 11th degree's
are. No shop, drop table or reward names a piece; an upgrade is the only
way to one.

===========================================================================
"""
import re
from contextlib import ExitStack
from dataclasses import replace

from avatars import mall_avatar_import as avatars
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import later_items_import
from content import later_tables
from content import later_world_import
from core import build_env
from core import pin_file

MARKER = ".opensro-later-gear.json"
LABEL = "12th degree gear"
# This gear's item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_430000.txt"

# The upgrades' results. The later client also has plain and set pieces of
# the 12th degree, which nothing in this build makes.
UPGRADED = re.compile(r"ITEM_(?:CH|EU)_[A-Z_]+_12_(?:[A-Z]{2}_)?[ABC]_RARE")


# ================
# enabled
# ================
def enabled(env=None):
	return shared.enabled(env) and items.highest_degree(env) == items.UPGRADE_DEGREE


SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=items.MAX_DEGREE_ENV,
	gate=enabled,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=(),
	worn=True,
	summary_format="opensro-later-gear-v1",
	limits=("made by Awaken Stones only", "no 12th degree elixirs, stones or socket rules of its own"),
)


# ================
# gear_rows
#
# The upgrades' results in the later client's item tables, as SPEC rows.
# ================
def gear_rows(v1696_root):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		rows = shared.read_item_tables(later_tables.Archive.media(*archives["Media"]))
	found = {row[items.CODENAME]: row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] for row in rows
		if len(row) == items.ITEM_COLUMNS and UPGRADED.fullmatch(row[items.CODENAME])
		and items.equipment_degree(row) == items.UPGRADE_DEGREE}
	if not found:
		raise ValueError(f"the later client has no {LABEL}")
	return tuple(sorted(found.items()))


# ================
# add_later_gear
#
# The pass the variant builder runs before the Awaken Stones, whose
# upgrades need both pieces in the tree.
# ================
def add_later_gear(native, output, v1696_root=None):
	spec = replace(SPEC, rows=gear_rows(v1696_root)) if enabled() else SPEC
	return later_items_import.add_items(spec, native, output, v1696_root)
