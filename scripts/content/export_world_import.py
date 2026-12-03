"""
===========================================================================

export_world_import.py - optional export-world areas (port-only).

Port-only, not native. Off unless SRO_EXPORT_WORLD is "1", "on" or
"true" and SRO_CONTENT_ZIP names a content archive that verifies
against content_archive_pins.json beside this file. With the flag
off, the archive absent or no pin committed yet, this layer reaps
what a previous on build enrolled and writes nothing else: the
world is unchanged, which is the state every checkout sits in until
a real pack is pinned (#3263, #3317).

On, every area the pinned archive packs merges into the variant:
its sector files land in the Map archive at the export's own layout,
its navmesh in Data/navmesh, its map tiles in the Media archive, its
sectors' availability bits are set, and its
region rows join the tree's regioninfo.txt under a section of its
own. The marker enrols every file and row, so a switch off restores
the tree exactly (the variant root is reused across builds; see
later_world_import.py). A named archive that fails its pin fails
the build (content_archive.py), never imports silently.

What an area spawns, who stands in it and where its gates lead are
its own import PR's rows (#3329): this importer carries no
population and converts no character kinds. The archive's character
shard rides along unread for those PRs, and the character identity
band 250000 is reserved here for their conversions - no other layer
may take it (190000 is GOD's temples' and the gears stones', 240000
the winter event's; 250000 is the first band no layer holds).
Dungeon rows (tables/dungeoninfo.txt) likewise wait
for their own slices.

===========================================================================
"""
import json

from variant import content_archive
from core.atomic_write import write_atomically
from core import build_env
from content import later_world_import
from content import variant_tables
from variant import variant_files
from core.sro_paths import SCRIPTS_DATA
from vsro import import_vsro_alexandria as tables

FLAG = "SRO_EXPORT_WORLD"
ZIP_ENV = "SRO_CONTENT_ZIP"
PIN_FILE = SCRIPTS_DATA / content_archive.PIN_FILE
MARKER = ".opensro-export-world.json"
# The archives an area's entries land in, by game path: sector files
# under Map, navmesh under Data, map tiles under Media.
MAP = "Map"
DATA = "Data"
MEDIA = "Media"
NAVMESH_PREFIX = "navmesh/"
TILE_PREFIXES = ("map/", "minimap/")
SECTOR_FILES = (".t", ".m", ".o", ".o2")
REQUIRED_SECTOR_FILES = (".m", ".o")
MAPINFO = "Data/navmesh/mapinfo.mfo"
# The server reads both beside the character tables.
REGIONINFO = variant_tables.text_path("regioninfo.txt")
ADMISSION_INDEX = variant_tables.text_path("export-world.json")
SHARED_REGIONINFO = "tables/regioninfo.txt"
# The reserved identity band's shard (250000, see the banner). No area
# import stages it yet; naming it here puts the band in
# test_later_shard_bands, so no other layer can take it unseen.
CHARACTER_SHARD = "characterdata_250000.txt"


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""True only when SRO_EXPORT_WORLD names an on value; unset is native."""
	return build_env.switch(FLAG, env)


# ================
# open_pinned_archive
#
# The layer's one read of the outside world: the content archive,
# verified against its pin before any entry is read. No archive
# named, or no pin committed yet, is the ordinary off state (None);
# a named archive that fails verification refuses the build inside
# content_archive, by name.
# ================
def open_pinned_archive(env=None):
	named = build_env.setting(ZIP_ENV, env)
	if not named or not PIN_FILE.is_file():
		return None
	return content_archive.open_archive(named, PIN_FILE)


# ================
# destination
#
# Where one of an area's entries lands in the variant tree: sector
# files and navmesh keep the export's layout under their roots, map
# tiles under the media root. Any other shape is an archive this
# importer does not understand, refused by name.
# ================
def destination(relative):
	if relative.startswith(NAVMESH_PREFIX):
		return f"{DATA}/{relative}"
	if relative.startswith(TILE_PREFIXES):
		return f"{MEDIA}/{relative}"
	head, _, _ = relative.partition("/")
	if head.isdigit():
		return f"{MAP}/{relative}"
	raise SystemExit(f"the content archive carries an entry this importer cannot place: {relative!r}")


# ================
# regioninfo_rows
#
# The region rows of one area out of the archive's regioninfo.txt
# (CP949, neither has a BOM): every line whose first two cells are
# an area sector key, verbatim, in file order. Section headers and
# other areas' rows are not ours to copy.
# ================
def regioninfo_rows(raw, keys):
	wanted = {tuple(key) for key in keys}
	rows = []
	for line in raw.decode("cp949").split("\r\n"):
		cells = line.split("\t")
		if len(cells) < 2:
			continue
		try:
			key = (int(cells[0]), int(cells[1]))
		except ValueError:
			continue
		if key in wanted:
			rows.append(line)
	return rows


# ================
# regioninfo_with
#
# The tree's regioninfo with one area's section appended: its own
# header, then its rows that the tree does not already carry (a key
# the native table already names keeps the native row). The added
# lines come back for the marker: the reap removes exactly them.
# ================
def regioninfo_with(raw, area, rows):
	text = raw.decode("cp949")
	lines = text.split("\r\n")
	present = set()
	for line in lines:
		cells = line.split("\t")
		if len(cells) < 2:
			continue
		try:
			present.add((int(cells[0]), int(cells[1])))
		except ValueError:
			continue
	added = []
	for line in rows:
		cells = line.split("\t")
		if (int(cells[0]), int(cells[1])) not in present:
			added.append(line)
	if not added:
		return raw, []
	header = f"#FIELD\t{area}\t{area}"
	# No separator line and no trailing byte of our own: the reap
	# removes exactly the enrolled lines, so what it added must be
	# all it takes away, byte for byte.
	return "\r\n".join([*lines, header, *added]).encode("cp949"), [header, *added]


# ================
# regioninfo_without
#
# The reap's half: the tree's regioninfo with the marker's enrolled
# lines removed, each exactly once. Nothing else is touched - a row
# the import did not add is not the import's to remove.
# ================
def regioninfo_without(raw, enrolled_lines):
	lines = raw.decode("cp949").split("\r\n")
	for enrolled in enrolled_lines:
		try:
			lines.remove(enrolled)
		except ValueError:
			continue
	return "\r\n".join(lines).encode("cp949")


# ================
# read_marker
# ================
def read_marker(variant):
	marker = variant.root / MARKER
	if not marker.exists():
		return {}
	return json.loads(marker.read_text(encoding="utf-8"))


# ================
# reap
#
# A switch off (or an archive gone): the enrolled files leave (a path
# the native tree holds takes the native bytes back), the availability
# bits this import set are cleared unless the native tree sets them
# too, and the regioninfo lines it added are removed. The marker goes
# last. No archive is read.
# ================
def reap(variant, prior):
	if not prior:
		return {"enabled": False}
	for game_path in prior.get("files", []):
		variant.drop(game_path)
	sectors = [tuple(sector) for sector in prior.get("sectors", [])]
	if sectors and variant.laid_file(MAPINFO) is not None:
		later_world_import.clear_availability(variant, sectors)
	enrolled_lines = prior.get("regioninfoLines", [])
	if enrolled_lines and variant.laid_file(REGIONINFO) is not None:
		variant.write(REGIONINFO, regioninfo_without(variant.read(REGIONINFO), enrolled_lines))
	(variant.root / MARKER).unlink(missing_ok=True)
	return {"enabled": False}


# ================
# add_export_world
# ================
def add_export_world(native, out, env=None):
	"""
	Merge every area the pinned content archive packs into the
	variant (or, off, reap a previous on build). Port-only, not
	native; off is byte-for-byte the tree the other layers left.
	"""
	with later_world_import.open_variant("export-world", native, out) as variant:
		return stage_export_world(variant, env)


# ================
# stage_export_world
# ================
def stage_export_world(variant, env):
	prior = read_marker(variant)
	if not flag_enabled(env):
		return reap(variant, prior)
	archive = open_pinned_archive(env)
	if archive is None:
		summary = reap(variant, prior)
		summary["note"] = "SRO_EXPORT_WORLD is on but no pinned content archive is available; nothing imported"
		return summary
	try:
		return merge_archive(archive, variant, prior)
	finally:
		archive.close()


# ================
# merge_archive
#
# The on path: every packed area, whole. The packer already refused
# incomplete areas; a sector whose mesh, placements or navmesh the
# archive nonetheless lacks is refused here by name rather than
# merged half. The marker is written last, complete, or the merge
# has raised and the next build reaps by the old marker.
# ================
def merge_archive(archive, variant, prior):
	merge = {
		"written": set(prior.get("files", [])),
		"sectors": {tuple(sector) for sector in prior.get("sectors", [])},
		"lines": list(prior.get("regioninfoLines", [])),
		"regioninfo": variant.read(REGIONINFO),
		"shared": archive.read(SHARED_REGIONINFO),
	}
	areas = {area: merge_area(archive, variant, area, merge) for area in archive.areas()}
	if areas:
		variant.write(REGIONINFO, merge["regioninfo"])
		variant.write(MAPINFO, variant_files.enable_regions(variant.read(MAPINFO), sorted(merge["sectors"])))
		# The server's admission index (internal/game/world/exportworld):
		# which regions and character kinds each area admits while
		# SRO_EXPORT_WORLD is on. Kinds start empty - an area's own
		# import PR names the kinds its spawns and standings use, and
		# the server refuses any population row outside this index.
		manifest = {"areas": {
			area: {
				"regions": sorted({tables.region_id(x, y) for x, y in archive.regions(area)}),
				"kinds": [],
			} for area in sorted(areas)
		}}
		variant.write(ADMISSION_INDEX, (json.dumps(manifest, indent=2) + "\n").encode())
		merge["written"].add(ADMISSION_INDEX)
	summary = {
		"enabled": True,
		"areas": areas,
		"files": sorted(merge["written"]),
		"sectors": sorted(merge["sectors"]),
		"regioninfoLines": merge["lines"],
	}
	write_atomically(variant.root / MARKER, (json.dumps(summary, indent=2) + "\n").encode())
	return {"enabled": True, "areas": areas}


# ================
# merge_area
#
# One packed area into the tree and into the merge's running record
# (written files, sectors, regioninfo and its enrolled lines). Returns
# the area's counts.
# ================
def merge_area(archive, variant, area, merge):
	keys = archive.regions(area)
	names = archive.names(area)
	prefix = f"areas/{area}/"
	relatives = [name[len(prefix):] for name in names]
	refuse_unplaced(area, keys, relatives)
	required = {f"{y}/{x}{ext}" for x, y in keys for ext in REQUIRED_SECTOR_FILES} | {tables.navmesh_path(x, y) for x, y in keys}
	missing = sorted(relative for relative in required if prefix + relative not in names)
	if missing:
		raise SystemExit(f"the content archive's area {area!r} lacks {missing[0]}; the packer packs areas whole")
	for name, relative in zip(names, relatives):
		game_path = destination(relative)
		variant.write(game_path, archive.read(name))
		merge["written"].add(game_path)
	rows = regioninfo_rows(merge["shared"], keys)
	if len(rows) != len(keys):
		raise SystemExit(f"the content archive's regioninfo names {len(rows)} of area {area!r}'s {len(keys)} regions")
	merge["regioninfo"], added = regioninfo_with(merge["regioninfo"], area, rows)
	merge["lines"] += [line for line in added if line not in merge["lines"]]
	merge["sectors"] |= {tuple(key) for key in keys}
	return {"regions": len(keys), "files": len(names),
		"navmesh": sum(relative.startswith(NAVMESH_PREFIX) for relative in relatives),
		"tiles": sum(relative.startswith(TILE_PREFIXES) for relative in relatives), "regionRows": len(added)}


# ================
# refuse_unplaced
#
# Every entry of an area is one of its sectors' files, its navmesh or
# a map tile; anything else is refused by name.
# ================
def refuse_unplaced(area, keys, relatives):
	sector_files = {f"{y}/{x}{ext}" for x, y in keys for ext in SECTOR_FILES}
	nav_files = {tables.navmesh_path(x, y) for x, y in keys}
	unplaced = [relative for relative in relatives
		if not (relative in sector_files or relative in nav_files or relative.startswith(TILE_PREFIXES))]
	if unplaced:
		raise SystemExit(f"the content archive's area {area!r} carries an unplaced entry {unplaced[0]!r}")


# ================
# main
# ================
def main():
	import argparse
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--native-extracted", required=True)
	parser.add_argument("--output", required=True)
	args = parser.parse_args()
	print(json.dumps(add_export_world(args.native_extracted, args.output), indent=2))
