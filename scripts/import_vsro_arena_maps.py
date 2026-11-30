"""
===========================================================================

import_vsro_arena_maps.py - the later client's Battle Arena pages for the M map

Port-only, not native to v1.150 (#3910): the Battle Arena is the later
client's, and so are its M window pages. The pinned VSRO client's
worldmap_mapinfo.txt holds one regional page per arena world (rows 6-11,
kind 1, the map_war_* pictures), each with its caption's string code in
the column after the v1.150 row (UIIT_STT_BATTLE_ARENA_MAP_*);
worldmap_localinfo.txt places the Flag worlds' fixed signs on them
(rows 97001 and up: revival points, the flags' first places and the two
camps' poles). The v1.150 archives have none of it. This tool publishes
one catalogue, later-arena-map.json, with the rows in the published
worldmap-mapinfo/-localinfo shape (the v1.150 columns, so the client's
decoders read them unchanged), the captions and their English text, and
converts the six pages and four signs beside the v1.150 world map
pictures. The asset build runs it when SRO_VSRO_ROOT names the pinned
archive; no retail art or table is committed to Git.

===========================================================================
"""
import argparse
import json
import os
import shutil
import tempfile
from pathlib import Path

import later_tables
import sro_pk2
from convert_images import save_image_payload
from import_vsro_alexandria import verify_vsro_archive
from import_vsro_dungeon_maps import english_text, table_text
from import_vsro_tomb_minimap import ddj_payload, entry_name
from sro_paths import PUBLIC_ROOT

CATALOG_FORMAT = "sro-later-arena-map"
CATALOG_VERSION = 1
CATALOG_NAME = "later-arena-map.json"
MAP_TABLE = "worldmap_mapinfo.txt"
SIGN_TABLE = "worldmap_localinfo.txt"
UI_TEXT = "textuisystem.txt"
PICTURE_ROOT = "interface/worldmap/map/"
# The arena pages: Score S, M, L, then Flag M, L, S.
FIRST_PAGE = 6
LAST_PAGE = 11
# The published row's width: the v1.150 mapinfo columns (0-18) and the
# later localinfo row without its leading service column (20).
MAP_ROW_CELLS = 19
SIGN_ROW_CELLS = 20
CAPTION_COLUMN = 19
SIGN_PAGE_COLUMN = 7


def picture_name(cell):
	"""A row's picture file name, lower case, from its archive path."""
	return cell.strip().replace("\\", "/").rsplit("/", 1)[-1].lower()


def arena_pages(lines):
	"""The arena world pages: their v1.150 cells and their caption codes."""
	rows, captions = [], {}
	for line in lines:
		cells = line.split("\t")
		if line.startswith("//") or not cells[0].isdigit() or not FIRST_PAGE <= int(cells[0]) <= LAST_PAGE:
			continue
		if len(cells) <= CAPTION_COLUMN or not cells[CAPTION_COLUMN].startswith("UIIT_STT_BATTLE_ARENA_MAP_"):
			raise SystemExit(f"{MAP_TABLE} row {cells[0]} is not an arena page")
		rows.append([cell.strip() for cell in cells[:MAP_ROW_CELLS]])
		captions[cells[0]] = cells[CAPTION_COLUMN].strip()
	if len(rows) != LAST_PAGE - FIRST_PAGE + 1:
		raise SystemExit(f"{MAP_TABLE} has {len(rows)} arena pages, want {LAST_PAGE - FIRST_PAGE + 1}")
	return rows, captions


def arena_signs(lines, pages):
	"""The signs placed on the arena pages, as published localinfo rows."""
	signs = []
	for line in lines:
		cells = [cell.strip() for cell in line.split("\t")][1:]
		if len(cells) < SIGN_ROW_CELLS or not cells[0].isdigit() or cells[SIGN_PAGE_COLUMN] not in pages:
			continue
		signs.append(cells[:SIGN_ROW_CELLS])
	return signs


def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument(
		"--vsro-root", default=os.environ.get("SRO_VSRO_ROOT"),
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
	rows, captions = arena_pages(lines(MAP_TABLE))
	signs = arena_signs(lines(SIGN_TABLE), set(captions))
	ui = english_text(lines(UI_TEXT))
	strings = {}
	for code in captions.values():
		if not ui.get(code):
			raise SystemExit(f"{UI_TEXT} has no {code}")
		strings[code] = ui[code]

	pictures = sorted({picture_name(row[3]) for row in rows} | {picture_name(row[2]) for row in signs})
	target_root = PUBLIC_ROOT / "assets" / "images" / "Media_extracted" / "interface" / "worldmap" / "map"
	target_root.mkdir(parents=True, exist_ok=True)
	with tempfile.TemporaryDirectory(prefix="sro-arena-map-") as scratch:
		for picture in pictures:
			entry = PICTURE_ROOT + picture
			if entry not in entries:
				raise SystemExit(f"the archive has no {entry}")
			stem = picture[:-len(".ddj")]
			converted = Path(scratch) / f"{stem}.png"
			save_image_payload(ddj_payload(read(entry)), converted, converted)
			shutil.move(str(converted), target_root / f"{stem}.png")
	catalog = {
		"format": CATALOG_FORMAT,
		"version": CATALOG_VERSION,
		"rows": rows,
		"captions": captions,
		"strings": strings,
		"signs": signs
	}
	path = PUBLIC_ROOT / "assets" / "data" / CATALOG_NAME
	path.parent.mkdir(parents=True, exist_ok=True)
	path.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8", newline="\n")
	print(f"{len(rows)} arena page(s) and {len(signs)} sign(s) imported")


if __name__ == "__main__":
	main()
