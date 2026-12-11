"""
===========================================================================

pet_icons.py - stage imported pet portraits, scroll images and skill icons

Keep ownership in each source's marker so clearing or rebuilding that
source only removes the images it wrote.

===========================================================================
"""
import mmap
from pathlib import Path

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from core import sro_pk2
from vsro import import_vsro_alexandria as tables

ICON_FOLDER = "Media/icon"


# ================
# icon_path
#
# The game path of a row's icon (column 54, relative to Media icon/).
# ================
def icon_path(name):
	return f"{ICON_FOLDER}/{name}"


# ================
# remove_icons
#
# The icons a previous pass copied (its marker's "icons"), gone with it.
# Only files this importer wrote are named there; native icons never are.
# ================
def remove_icons(variant, marker):
	for name in marker.get("icons", []):
		if variant.laid_file(icon_path(name)) is not None:
			variant.remove(icon_path(name))


# ================
# copy_pk2_icons
#
# The icons of the added kinds and their scrolls (column 54, relative to
# Media icon/): a pet's portrait and its scroll's inventory picture. The
# later archive is the only source of a kind v1.150 lacks, and the row
# import alone left the item with no picture at all (the snowman scroll's
# "no image"). An icon the native tree has is never copied; one neither
# holds is reported. A rebuild first removes what the last pass copied.
# ================
def copy_pk2_icons(root, variant, names, report):
	with open(Path(root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		index = tables.archive_index(media)

		def later_icon(name):
			entry = index.get("icon/" + name)
			return None if entry is None else sro_pk2.payload(media, entry)

		copy_icon_files(variant, names, report, later_icon)


# ================
# row_icons
#
# The icons rows name at one column, relative to Media icon/: column 54
# of a character or item row, SKILL_ICON of a skill row. The Fellows'
# innate skills (pet2/skill/*) are later-only pictures as much as their
# portraits are; copying only the item and character icons left all of
# them at icon_default (#5535).
# ================
def row_icons(rows, column):
	return [
		shared.normalized_path(row[column]) for row in rows
		if len(row) > column and row[column] not in ("", items.UNUSED)
	]


# ================
# copy_icon_files
#
# copy_pk2_icons' rule over any later source: names are the wanted icons
# (row_icons), later_icon(name) answers the bytes of Media icon/<name>,
# or None. report's "_prior" is the previous
# marker, whose copies go first; report gains "icons" (what was copied)
# and, when some icon exists nowhere, "missingIcons".
# ================
def copy_icon_files(variant, names, report, later_icon):
	remove_icons(variant, report.pop("_prior", {}))
	wanted = sorted(set(names))
	copied, absent = [], []
	for name in wanted:
		if variant.native.exists(icon_path(name)):
			continue
		raw = later_icon(name)
		if raw is None:
			absent.append(name)
			continue
		variant.write(icon_path(name), raw)
		copied.append(name)
	report["icons"] = copied
	if absent:
		report["missingIcons"] = absent
