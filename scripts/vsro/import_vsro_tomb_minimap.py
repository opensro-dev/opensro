"""
===========================================================================

import_vsro_tomb_minimap.py - the later client's dungeon floor minimap art

The v1.150 archives ship floor art for Donwhang Stone Cave alone; the pinned
VSRO client also has minimap_d/jinsi, on the same grid, and
minimap_d/flame_dungeon for Flame Mountain's one floor. This tool converts
those tiles and writes their own catalogue beside the retail one, so the
retail catalogue and its coverage gate never change. The client merges it
into the Ch'in Tomb's and Flame Mountain's empty floors.
The asset build runs this step when SRO_VSRO_ROOT names the pinned archive
(laterClientImports.mjs); run it by hand only to refresh a built tree, and
follow it with `pnpm assets repack`: the client loads published assets only.
No retail art is committed to Git.

===========================================================================
"""
import argparse
import json
import re
import shutil
import tempfile
from collections import namedtuple
from pathlib import Path

from core import sro_pk2
from core.convert_images import save_image_payload
from vsro.import_vsro_alexandria import verify_vsro_archive
from core.sro_paths import PUBLIC_ROOT

CATALOG_FORMAT = "sro-mission-dungeon-minimap-manifest"
CATALOG_VERSION = 1
CATALOG_NAME = "later-dungeon-minimap.json"
TILE_PUBLIC_ROOT = "/assets/images/Media_extracted/minimap_d/"
DDJ_HEADER_BYTES = 20
DDJ_MAGIC = b"JMXVDDJ "
DDS_MAGIC = b"DDS "
DUNGEON_FLOOR_INDEX = 0
# The later clients' dungeoninfo.txt binds index 18 to Dungeon/Property/flame/
# flame.dof, whose embedded general region id is 0x8012 (the server's
# temple.FlameMountainRegion; docs/features/GOD.md "Flame Mountain interior").
FLAME_MOUNTAIN_REGION = 0x8012

# ================
# TileSet
#
# One archive folder of dungeon floor tiles: the minimap_d directory they
# land in, the pattern that finds them (prefix, floor digits, tile key) and
# the region each floor number belongs to. A DOF holds one floor.
# ================
TileSet = namedtuple("TileSet", "directory name_pattern floor_regions")

# The later client's dungeon floor sets, in the order the catalogue lists
# their dungeons. A folder no set names is ignored.
TILE_SETS = (
	# dungeonInfo.mjs: jinsi_floor01..06 are regions 7..2.
	TileSet(
		"jinsi",
		re.compile(r"^minimap_d/jinsi/(qt_a01_floor0([1-6]))_(-?\d+x-?\d+)\.ddj$"),
		{1: 0x8007, 2: 0x8006, 3: 0x8005, 4: 0x8004, 5: 0x8003, 6: 0x8002}
	),
	TileSet(
		"flame_dungeon",
		re.compile(r"^minimap_d/flame_dungeon/(flame_dungeon0(1))_(-?\d+x-?\d+)\.ddj$"),
		{1: FLAME_MOUNTAIN_REGION}
	)
)


# ================
# dungeon_tiles
#
# The archive names that are dungeon floor tiles, as
# (name, directory, prefix, floor, key), sorted by tile-set order, floor
# and key. Everything else in the archive is ignored.
# ================
def dungeon_tiles(names):
	tiles = []
	for name in names:
		path = name.lower().replace("\\", "/")
		for order, tile_set in enumerate(TILE_SETS):
			match = tile_set.name_pattern.match(path)
			if match:
				tiles.append((order, name, tile_set.directory, match[1], int(match[2]), match[3]))
				break
	tiles.sort(key=lambda tile: (tile[0], tile[4], tile[5]))
	return [(tile[1], tile[2], tile[3], tile[4], tile[5]) for tile in tiles]


# ================
# dungeon_catalog
#
# The catalogue the client's minimapDungeons and minimapArt read: one dungeons
# entry per (set, floor), in TILE_SETS order. A floor without a tile stops the
# import, as a missing tomb floor did before the Flame floor joined it.
# ================
def dungeon_catalog(tiles):
	dungeons = []
	for tile_set in TILE_SETS:
		for floor, region in tile_set.floor_regions.items():
			rows = [tile for tile in tiles if tile[1] == tile_set.directory and tile[3] == floor]
			if not rows:
				raise SystemExit(f"the later client has no {tile_set.directory} floor {floor}")
			dungeons.append({
				"sectorId": region,
				"floors": [{
					"floorIndex": DUNGEON_FLOOR_INDEX,
					"floorLabel": rows[0][2].upper(),
					"directory": tile_set.directory,
					"prefix": rows[0][2],
					"tiles": [row[4] for row in rows]
				}]
			})
	return {
		"format": CATALOG_FORMAT,
		"version": CATALOG_VERSION,
		"dungeons": dungeons,
		"tilePaths": [f"{TILE_PUBLIC_ROOT}{tile[1]}/{tile[2]}_{tile[4]}.png" for tile in tiles]
	}


def ddj_payload(data):
	"""The DDS inside a DDJ file (convert_images.extract_ddj_payload, in memory)."""
	if len(data) < DDJ_HEADER_BYTES or not data.startswith(DDJ_MAGIC):
		raise ValueError("not a JMXVDDJ texture")
	size = int.from_bytes(data[12:16], "little")
	payload = data[DDJ_HEADER_BYTES:DDJ_HEADER_BYTES + size]
	if not payload.startswith(DDS_MAGIC):
		raise ValueError("DDJ payload is not DDS")
	return payload


def entry_name(entry):
	"""An archive entry's path as text; names are CP949."""
	name = getattr(entry, "path", None) or entry.name
	return name if isinstance(name, str) else name.decode("cp949")


# ================
# main
#
# Reads every dungeon floor tile from the pinned archive, writes each under
# its own minimap_d folder and the catalogue beside the retail one.
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", required=True, help="the pinned VSRO client folder")
	args = parser.parse_args()
	verify_vsro_archive(args.vsro_root, "Media")
	data = sro_pk2.map_archive(Path(args.vsro_root) / "Media.pk2")
	directory = sro_pk2.read_directory(data)
	entries = {entry_name(entry): entry for entry in (directory.values() if isinstance(directory, dict) else directory)}
	tiles = dungeon_tiles(entries)

	image_root = PUBLIC_ROOT / "assets" / "images" / "Media_extracted" / "minimap_d"
	with tempfile.TemporaryDirectory(prefix="sro-dungeon-minimap-") as scratch:
		for name, tile_directory, prefix, _floor, key in tiles:
			images = image_root / tile_directory
			images.mkdir(parents=True, exist_ok=True)
			target = Path(scratch) / f"{prefix}_{key}.png"
			save_image_payload(ddj_payload(sro_pk2.payload(data, entries[name])), target, target)
			shutil.move(str(target), images / target.name)
	catalog = PUBLIC_ROOT / "assets" / "data" / CATALOG_NAME
	catalog.parent.mkdir(parents=True, exist_ok=True)
	catalog.write_text(json.dumps(dungeon_catalog(tiles), separators=(",", ":")), encoding="utf-8", newline="\n")
	print(f"{len(tiles)} later dungeon minimap tile(s) written; run pnpm assets repack")


if __name__ == "__main__":
	main()
