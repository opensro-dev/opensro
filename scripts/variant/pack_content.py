"""
===========================================================================

pack_content.py - pack a later client's new areas into one archive

Port-only, not native (owner ask #3263, route #3254). Reads an
already-extracted later-client export (tables and resources on disk,
nothing executed) and an areas file naming each area's sector keys,
and writes the single pinned archive (content_archive.py) the
SRO_EXPORT_WORLD importers read: for every complete area, its sector
terrain (.t/.m/.o/.o2 under <sectorY>/<sectorX>), its navmesh
(navmesh/nv_<region>.nvm) and its map tiles, plus the shared tables
the importers join (regioninfo.txt, the export's character shard and
dungeon/dungeoninfo.txt).

An area is packed whole or not at all: a sector missing its terrain
mesh, its placements or its navmesh excludes the area, and the report
names every gap - the packer never writes half an area. The character
shard keeps only rows whose codename opens with a native character
kind (NATIVE_KINDS); another server's own authored rows carry its
prefix instead and are dropped, every one counted in the report. The archive is written outside the
repository and never committed; its sha256 is pinned in
content_archive_pins.json.

===========================================================================
"""
import argparse
import collections
import json
from pathlib import Path

from content import alexandria_npcs as text_tables
from variant import content_archive
from vsro import import_vsro_alexandria as tables
from core.prepare_client_resources import file_digest
from core import pin_file

AREAS_FORMAT = "opensro-content-areas-v1"
REPORT_FORMAT = "opensro-content-pack-v1"
# A sector's terrain files a complete sector cannot lack: its mesh and its
# placements (its navmesh is the third; stage 1 names all of a sector's
# files, tables.region_files and tables.navmesh_path).
REQUIRED_SECTOR_EXTENSIONS = (".m", ".o")
TILE_DIRS = ("map", "minimap")
# A sector's map tile, by the end of its file name.
TILE_SUFFIX = "{x}x{y}.ddj"
# The export's character shard: exactly one sits at its root.
CHARACTER_SHARD_PATTERN = "characterdata_*.txt"
# The tables every area importer joins verbatim, as (path in the export,
# entry name under tables/).
SHARED_TABLES = (("regioninfo.txt", "regioninfo.txt"), ("dungeon/dungeoninfo.txt", "dungeoninfo.txt"))
# A client table's bytes: UTF-16 little-endian behind its byte-order mark.
TABLE_BOM = b"\xff\xfe"
TABLE_ENCODING = "utf-16-le"
# Every character codename the v1.150 client ships opens with one of
# these kinds (characterdata: MOB 7250, COS 5011, NPC 242, MOV 140,
# STRUCTURE 66, CHAR 52 rows). A later client's own rows keep them; a
# row under any other leading segment is another server's authored
# content, not later-client content, and never rides the archive. The
# rule names the kinds we keep, never the servers we drop (owner,
# 2026-11-12: no third-party server name in the repository).
NATIVE_KINDS = ("MOB", "COS", "NPC", "MOV", "STRUCTURE", "CHAR")
CODENAME = 2
KIND_SEPARATOR = "_"
# A region key in the areas file: [sectorX, sectorY].
REGION_KEY_LENGTH = 2


# ================
# read_areas
#
# The areas file: {"format": AREAS_FORMAT, "areas": {"<name>":
# {"regions": [[x, y], ...]}}}. Names become entry prefixes, so they
# are plain path segments; keys are sector (x, y) pairs.
# ================
def read_areas(path):
	try:
		document = json.loads(Path(path).read_text(encoding="utf-8"))
	except (OSError, ValueError) as error:
		raise SystemExit(f"{path} is unreadable: {error}")
	if document.get("format") != AREAS_FORMAT or not isinstance(document.get("areas"), dict):
		raise SystemExit(f"{path} is not a {AREAS_FORMAT} areas file")
	return {name: area_keys(path, name, spec) for name, spec in document["areas"].items()}


# ================
# area_keys
#
# One area's sector keys, refused when its name is not a plain path
# segment, it names no regions, or a region is not an [x, y] pair.
# ================
def area_keys(path, name, spec):
	if not name or name != Path(name).name or name in (".", ".."):
		raise SystemExit(f"{path}: area name {name!r} is not a plain path segment")
	regions = spec.get("regions") if isinstance(spec, dict) else None
	if not regions:
		raise SystemExit(f"{path}: area {name!r} names no regions")
	malformed = [region for region in regions if not is_region_key(region)]
	if malformed:
		raise SystemExit(f"{path}: area {name!r} has a malformed region {malformed[0]!r}")
	return [(region[0], region[1]) for region in regions]


# ================
# is_region_key
# ================
def is_region_key(region):
	"""Whether an areas-file region is a list of two integers."""
	whole = isinstance(region, list) and len(region) == REGION_KEY_LENGTH
	return whole and all(isinstance(value, int) for value in region)


# ================
# sector_entries
#
# One sector's archive rows in the export: the terrain files that
# exist, and what a complete sector still misses (its mesh, its
# placements, its navmesh). Entry paths keep the export's layout.
# ================
def sector_entries(export_root, sector_x, sector_y):
	navmesh = tables.navmesh_path(sector_x, sector_y)
	wanted = [*tables.region_files(sector_x, sector_y), navmesh]
	required = [f"{sector_y}/{sector_x}{extension}" for extension in REQUIRED_SECTOR_EXTENSIONS] + [navmesh]
	present = {
		relative: (export_root / relative).read_bytes()
		for relative in wanted if (export_root / relative).is_file()
	}
	return present, [relative for relative in required if relative not in present]


# ================
# tile_entries
#
# A sector's map tiles, wherever the export's map trees keep them
# (their names end <x>x<y>.ddj). Cosmetic: reported, never a gap.
# ================
def tile_entries(export_root, sector_x, sector_y):
	suffix = TILE_SUFFIX.format(x=sector_x, y=sector_y)
	bases = [export_root / folder for folder in TILE_DIRS if (export_root / folder).is_dir()]
	tiles = [
		path for base in bases for path in sorted(base.rglob("*"))
		if path.is_file() and path.name.endswith(suffix)
	]
	return {path.relative_to(export_root).as_posix(): path.read_bytes() for path in tiles}


# ================
# row_kind
# ================
def row_kind(row):
	"""A character row's kind: the first segment of its codename, upper case."""
	code = row[CODENAME].upper() if len(row) > CODENAME else ""
	return code.split(KIND_SEPARATOR, 1)[0]


# ================
# character_shard
#
# The export's one characterdata shard, with every row outside the
# native kinds dropped (counted per leading segment). Exactly one shard must sit at the
# export root; zero or several is an operator error, not a guess.
# ================
def character_shard(export_root):
	shards = sorted(export_root.glob(CHARACTER_SHARD_PATTERN))
	if len(shards) != 1:
		raise SystemExit(f"{export_root}: want exactly one characterdata shard, found {[p.name for p in shards]}")
	rows = tables.table_rows(shards[0].read_bytes())
	kinds = [row_kind(row) for row in rows]
	kept = [row for row, kind in zip(rows, kinds) if kind in NATIVE_KINDS]
	dropped = dict(collections.Counter(kind for kind in kinds if kind not in NATIVE_KINDS))
	raw = TABLE_BOM + text_tables.table_text(kept).encode(TABLE_ENCODING)
	return shards[0].name, raw, dropped


# ================
# shared_tables
#
# The tables every area importer joins, verbatim but for the filtered
# character shard: regioninfo.txt and dungeon/dungeoninfo.txt.
# ================
def shared_tables(export_root):
	absent = [relative for relative, _ in SHARED_TABLES if not (export_root / relative).is_file()]
	if absent:
		raise SystemExit(f"{export_root}: the shared table {absent[0]} is absent")
	entries = {
		content_archive.TABLES_PREFIX + entry_name: (export_root / relative).read_bytes()
		for relative, entry_name in SHARED_TABLES
	}
	name, raw, dropped = character_shard(export_root)
	entries[content_archive.TABLES_PREFIX + name] = raw
	return entries, dropped


# ================
# area_files
#
# One area's archive rows, by their path in the export, and every file
# a complete area still misses, named by its sector.
# ================
def area_files(export_root, keys):
	files, missing = {}, []
	for sector_x, sector_y in keys:
		present, gaps = sector_entries(export_root, sector_x, sector_y)
		missing += [f"{sector_x},{sector_y}: {gap}" for gap in gaps]
		files.update(present)
		files.update(tile_entries(export_root, sector_x, sector_y))
	return files, missing


# ================
# pack
#
# The whole pack: tables first, then each complete area whole. An
# incomplete area is excluded with its gaps named; packing no area at
# all is a refusal, not an archive of tables alone.
# ================
def pack(export_root, areas, output):
	export_root = Path(export_root).resolve()
	entries, dropped_rows = shared_tables(export_root)
	gathered = {name: area_files(export_root, areas[name]) for name in sorted(areas)}
	excluded = [{"area": name, "missing": missing} for name, (_, missing) in gathered.items() if missing]
	complete = {name: files for name, (files, missing) in gathered.items() if not missing}
	if not complete:
		raise SystemExit("no area is complete in the export; nothing was packed (see the report)")
	for name, files in complete.items():
		prefix = content_archive.AREAS_PREFIX + name + "/"
		entries.update({prefix + relative: raw for relative, raw in files.items()})
	packed = {
		name: {"regions": [list(key) for key in areas[name]], "files": len(files)}
		for name, files in complete.items()
	}
	entries[content_archive.MANIFEST_ENTRY] = manifest_bytes(packed, entries)
	output = Path(output)
	output.parent.mkdir(parents=True, exist_ok=True)
	pin_file.write_archive(output, entries)
	return {
		"format": REPORT_FORMAT, "portOnly": True,
		"areas": packed, "excludedAreas": excluded, "excludedRows": dropped_rows,
		"files": len(entries), "bytes": output.stat().st_size,
		"sha256": file_digest(output),
	}


# ================
# manifest_bytes
#
# The archive's manifest: its format, each packed area's regions and
# file count, and the shared tables it carries.
# ================
def manifest_bytes(packed, entries):
	prefix = content_archive.TABLES_PREFIX
	manifest = {
		"format": content_archive.ARCHIVE_FORMAT, "portOnly": True,
		"areas": packed, "tables": sorted(name[len(prefix):] for name in entries if name.startswith(prefix)),
	}
	return (json.dumps(manifest, indent=2) + "\n").encode("utf-8")


# ================
# print_report
# ================
def print_report(report, output):
	print(f"Areas packed: {', '.join(sorted(report['areas']))}")
	for entry in report["excludedAreas"]:
		print(f"  excluded area {entry['area']}: {len(entry['missing'])} missing file(s), first: {entry['missing'][0]}")
	for kind, count in sorted(report["excludedRows"].items()):
		print(f"  excluded {count} character row(s) outside the native kinds, prefix {kind!r}")
	print(f"Archive: {output} ({report['files']} entries, {report['bytes']} bytes)")
	print(f"sha256: {report['sha256']}")
	pin = {"format": content_archive.PIN_FORMAT, "sha256": report["sha256"]}
	print(f"Pin it as scripts/{content_archive.PIN_FILE}: {json.dumps(pin)}")


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--export-root", type=Path, required=True, help="the extracted later-client export (data only, nothing in it is run)")
	parser.add_argument("--areas", type=Path, required=True, help="the areas file (opensro-content-areas-v1) naming each area's sector keys")
	parser.add_argument("--output", type=Path, required=True, help="the archive to write, outside the repository")
	parser.add_argument("--report", type=Path, help="also write the pack report as JSON here")
	args = parser.parse_args()
	report = pack(args.export_root, read_areas(args.areas), args.output)
	print_report(report, args.output)
	if args.report:
		args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
		print(f"Report: {args.report}")
