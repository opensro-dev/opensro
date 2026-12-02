"""
===========================================================================

import_vsro_arena_maps.py - the later client's regional M pages

The pinned VSRO client's worldmap_mapinfo.txt holds one regional page per
later world, each with its caption's string code in the column after the
v1.150 row; worldmap_localinfo.txt places the page's labels (kind 1) and its
fixed signs (kind 2) on it. The v1.150 archives have none of it. This tool
publishes one catalogue per page set in the published
worldmap-mapinfo/-localinfo shape (the v1.150 columns, so the client's
decoders read them unchanged), the captions' and labels' English text, and
converts each set's pictures beside the v1.150 world map pictures:

- the Battle Arena's pages (rows 6-11, the map_war_* pictures), captioned
  UIIT_STT_BATTLE_ARENA_MAP_*, with the Flag worlds' fixed signs on them
  (rows 97001 and up: revival points, the flags' first places and the two
  camps' poles). Port-only, not native to v1.150 (#3910).
- the Forgotten World's pages (rows 13-15: map_ship_in, map_ship_out,
  map_togui), captioned UIIT_STT_GOD_WRECK and UIIT_STT_GOD_TOGUI, with
  Togui Village's and the Shipwreck's zone labels and the dungeon folder's
  gate sign (map_world_iconwf). Native: the later client's own pages for
  the Forgotten World.

The asset build runs it when SRO_VSRO_ROOT names the pinned archive; no
retail art or table is committed to Git.

===========================================================================
"""
import argparse
import json
import shutil
import tempfile
from collections import namedtuple
from pathlib import Path

from content import later_tables
from core import sro_pk2
from core.convert_images import save_image_payload
from vsro.import_vsro_alexandria import verify_vsro_archive
from vsro.import_vsro_dungeon_maps import english_text, required_text, table_text
from vsro.import_vsro_tomb_minimap import ddj_payload, entry_name
from core.sro_paths import PUBLIC_ROOT
from core import build_env  # noqa: E402

CATALOG_VERSION = 1
MAP_TABLE = "worldmap_mapinfo.txt"
SIGN_TABLE = "worldmap_localinfo.txt"
UI_TEXT = "textuisystem.txt"
OBJECT_TEXT = "textdata_object.txt"
# A picture is kept in its own archive folder, under the v1.150 world map
# extraction; anything else a row names is not published.
WORLDMAP_ROOT = "interface/worldmap/"
DDJ_SUFFIX = ".ddj"
# The arena pages: Score S, M, L, then Flag M, L, S.
FIRST_ARENA_PAGE = 6
LAST_ARENA_PAGE = 11
# The published row's width: the v1.150 mapinfo columns (0-18) and the
# later localinfo row without its leading service column (20).
MAP_ROW_CELLS = 19
SIGN_ROW_CELLS = 20
CAPTION_COLUMN = 19
SIGN_PAGE_COLUMN = 7
# A localinfo row's kind, and the cell after it: a label's code, or a
# sign's picture.
KIND_COLUMN = 1
TEXT_COLUMN = 2
LABEL_KIND = "1"
SIGN_KIND = "2"
# A mapinfo row's picture.
PICTURE_COLUMN = 3


# ================
# PageSet
#
# One later client page set: the mapinfo rows it publishes, the prefix its
# caption codes share, and the catalogue it lands in. The Forgotten World's
# rows are 13 (map_ship_in), 14 (map_ship_out) and 15 (map_togui).
# ================
PageSet = namedtuple("PageSet", "name page_ids caption_prefix catalog_name catalog_format")

ARENA_PAGES = PageSet(
	"arena",
	tuple(range(FIRST_ARENA_PAGE, LAST_ARENA_PAGE + 1)),
	"UIIT_STT_BATTLE_ARENA_MAP_",
	"later-arena-map.json",
	"sro-later-arena-map"
)
# The Forgotten World's rows: 13 map_ship_in, 14 map_ship_out, 15 map_togui.
FORGOTTEN_WORLD_PAGES = PageSet(
	"forgotten world",
	(13, 14, 15),
	"UIIT_STT_GOD_",
	"later-forgotten-world-map.json",
	"sro-later-forgotten-world-map"
)
PAGE_SETS = (ARENA_PAGES, FORGOTTEN_WORLD_PAGES)


# ================
# picture_path
#
# A row's picture as the archive entry that holds it (lower case, `/`), or
# "" when the cell names no world map picture.
# ================
def picture_path(cell):
	path = cell.strip().replace("\\", "/").lower()
	if not path.startswith(WORLDMAP_ROOT) or not path.endswith(DDJ_SUFFIX) or ".." in path:
		return ""
	return path


# ================
# local_pages
#
# One page set's rows: their v1.150 cells and their caption codes. A
# duplicate id, a row whose caption is not the set's, or a set that does not
# find exactly its ids stops the import: a page without its title would show
# another client's caption.
# ================
def local_pages(lines, page_set):
	wanted = {str(page_id) for page_id in page_set.page_ids}
	rows, captions = [], {}
	for line in lines:
		cells = line.split("\t")
		if line.startswith("//") or not cells[0].isdigit() or cells[0] not in wanted:
			continue
		if cells[0] in captions:
			raise SystemExit(f"{MAP_TABLE} row {cells[0]} is a duplicate {page_set.name} page")
		if len(cells) <= CAPTION_COLUMN or not cells[CAPTION_COLUMN].startswith(page_set.caption_prefix):
			raise SystemExit(f"{MAP_TABLE} row {cells[0]} is not a {page_set.name} page")
		rows.append([cell.strip() for cell in cells[:MAP_ROW_CELLS]])
		captions[cells[0]] = cells[CAPTION_COLUMN].strip()
	if set(captions) != wanted:
		raise SystemExit(f"{MAP_TABLE} has {len(captions)} {page_set.name} pages, want {len(wanted)}")
	return rows, captions


# ================
# page_signs
#
# The labels and signs placed on a page set's pages, as published
# localinfo rows.
# ================
def page_signs(lines, pages):
	signs = []
	for line in lines:
		cells = [cell.strip() for cell in line.split("\t")][1:]
		if len(cells) < SIGN_ROW_CELLS or not cells[0].isdigit() or cells[SIGN_PAGE_COLUMN] not in pages:
			continue
		signs.append(cells[:SIGN_ROW_CELLS])
	return signs


# ================
# page_strings
#
# Every string one page set's catalogue carries, by its code: each page's
# caption from the UI text, each label's code from the object text. A
# missing one stops the import, as the page would show a code.
# ================
def page_strings(captions, signs, ui, objects):
	strings = {}
	for code in captions.values():
		strings[code] = required_text(ui, code, UI_TEXT)
	for sign in signs:
		if sign[KIND_COLUMN] != LABEL_KIND:
			continue
		code = sign[TEXT_COLUMN]
		strings[code] = required_text(objects, code, OBJECT_TEXT)
	return strings


# ================
# page_pictures
#
# The distinct pictures one page set names: each page's, and each kind 2
# sign's. A kind 1 row's cell 2 is its text code, not a picture.
# ================
def page_pictures(rows, signs):
	pictures = set()
	for row in rows:
		picture = picture_path(row[PICTURE_COLUMN])
		if picture:
			pictures.add(picture)
	for sign in signs:
		if sign[KIND_COLUMN] != SIGN_KIND:
			continue
		picture = picture_path(sign[TEXT_COLUMN])
		if picture:
			pictures.add(picture)
	return pictures


# ================
# convert_pictures
#
# Converts every distinct picture once a run, each into its own archive
# folder under the public extraction. A picture the archive lacks stops the
# import, as a page would draw a hole.
# ================
def convert_pictures(pictures, entries, read):
	root = PUBLIC_ROOT / "assets" / "images" / "Media_extracted"
	with tempfile.TemporaryDirectory(prefix="sro-regional-map-") as scratch:
		for index, picture in enumerate(sorted(pictures)):
			if picture not in entries:
				raise SystemExit(f"the archive has no {picture}")
			target = Path(scratch) / f"{index}.png"
			save_image_payload(ddj_payload(read(picture)), target, target)
			published = root / (picture[:-len(DDJ_SUFFIX)] + ".png")
			published.parent.mkdir(parents=True, exist_ok=True)
			shutil.move(str(target), published)


# ================
# write_catalog
#
# One page set's catalogue, in the shape the client's decoders read (the
# arena's own keys, with the label codes joined to the strings).
# ================
def write_catalog(page_set, rows, captions, strings, signs):
	catalog = {
		"format": page_set.catalog_format,
		"version": CATALOG_VERSION,
		"rows": rows,
		"captions": captions,
		"strings": strings,
		"signs": signs
	}
	path = PUBLIC_ROOT / "assets" / "data" / page_set.catalog_name
	path.parent.mkdir(parents=True, exist_ok=True)
	path.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")


# ================
# main
#
# Reads every page set from the pinned archive, converts the pictures they
# name and writes one catalogue per set beside the v1.150 world map data.
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument(
		"--vsro-root", default=build_env.setting("SRO_VSRO_ROOT") or None,
		help="the pinned VSRO client folder (else SRO_VSRO_ROOT)"
	)
	args = parser.parse_args()
	if not args.vsro_root:
		raise SystemExit("Pass --vsro-root or set SRO_VSRO_ROOT to the pinned VSRO client folder.")
	verify_vsro_archive(args.vsro_root, "Media")
	data = sro_pk2.map_archive(Path(args.vsro_root) / "Media.pk2")
	directory = sro_pk2.read_directory(data)
	entries = {
		entry_name(entry).lower().replace("\\", "/"): entry
		for entry in (directory.values() if isinstance(directory, dict) else directory)
	}

	def read(path):
		return sro_pk2.payload(data, entries[path])

	# The tables through their owner (later_tables.Archive), which
	# follows a shard index where the client splits a table.
	source = later_tables.Archive.media(data, later_tables.archive_index(data))
	lines = lambda name: source.rows(name, parse=table_text)  # noqa: E731
	map_lines = lines(MAP_TABLE)
	sign_lines = lines(SIGN_TABLE)
	ui = english_text(lines(UI_TEXT))
	objects = english_text(lines(OBJECT_TEXT))
	sets, pictures = [], set()
	for page_set in PAGE_SETS:
		rows, captions = local_pages(map_lines, page_set)
		signs = page_signs(sign_lines, set(captions))
		sets.append((page_set, rows, captions, page_strings(captions, signs, ui, objects), signs))
		pictures.update(page_pictures(rows, signs))
	convert_pictures(pictures, entries, read)
	for page_set, rows, captions, strings, signs in sets:
		write_catalog(page_set, rows, captions, strings, signs)
		print(f"{len(rows)} {page_set.name} page(s) and {len(signs)} sign(s) imported")


if __name__ == "__main__":
	main()
