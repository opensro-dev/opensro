"""
===========================================================================

content_archive.py - the pinned content archive (opensro_content.zip) format

Port-only, not native (owner ask #3263, route #3254). One optional
archive carries a later client's new areas from the pinned export into
the build: each packed area's sector terrain, navmesh and map tiles
under areas/<area>/ (entry names keep the export tree's relative
paths), and the shared tables the area importers join under tables/.
A manifest.json at the root names the format and each area's regions.

pack_content.py writes the archive outside the repository (never
committed); the area importers read it through open_archive when
SRO_CONTENT_ZIP names it, and the areas exist only while
SRO_EXPORT_WORLD is on. The whole archive is verified against the
sha256 pinned in content_archive_pins.json before any entry is read,
so a zip that is absent or unpinned imports nothing. The avatar
archive (avatar_archive.py) is the sibling format; the discipline -
sorted entries at a fixed timestamp, a pinned sha256 - is the same.

===========================================================================
"""
import json
from pathlib import Path
import zipfile

from core.prepare_client_resources import file_digest
from core.pin_file import pinned_sha256

PIN_FORMAT = "opensro-content-archive-pin-v1"
ARCHIVE_FORMAT = "opensro-content-archive-v1"
PIN_FILE = "content_archive_pins.json"
MANIFEST_ENTRY = "manifest.json"
TABLES_PREFIX = "tables/"
AREAS_PREFIX = "areas/"


# ================
# ContentArchive
#
# A verified archive: its manifest, and entries read one at a time.
# ================
class ContentArchive:
	def __init__(self, path, archive, manifest, infos):
		self.path = path
		self.manifest = manifest
		self._archive = archive
		self._infos = infos

	# ================
	# areas
	# ================
	def areas(self):
		"""The packed areas' names, sorted."""
		return sorted(self.manifest["areas"])

	# ================
	# regions
	# ================
	def regions(self, area):
		"""One packed area's sector keys, as (x, y) pairs."""
		return [tuple(region) for region in self.manifest["areas"][area]["regions"]]

	# ================
	# names
	# ================
	def names(self, area=None):
		"""Entry names, or one area's entry names (manifest excluded)."""
		if area is None:
			return sorted(name for name in self._infos if name != MANIFEST_ENTRY)
		prefix = AREAS_PREFIX + area + "/"
		return sorted(name for name in self._infos if name.startswith(prefix))

	# ================
	# read
	# ================
	def read(self, name):
		"""One entry's bytes; an unlisted name is an error, never empty."""
		info = self._infos.get(name)
		if info is None:
			raise SystemExit(f"{self.path}: the archive has no entry {name!r}")
		return self._archive.read(info)

	# ================
	# close
	# ================
	def close(self):
		self._archive.close()


# ================
# open_archive
#
# Verify the archive against the pin, then index it: every entry must
# be the manifest, a shared table, or an entry of an area the manifest
# declares. Nothing is read before the sha256 matches, and an archive
# that fails any check is closed before the refusal leaves.
# ================
def open_archive(path, pin_file):
	expected = pinned_sha256(pin_file, PIN_FORMAT)
	actual = file_digest(path)
	if actual != expected:
		raise SystemExit(
			f"{path} does not match the pinned content archive: sha256 is {actual}, pinned is {expected}. "
			"The archive is packed once by pack_content.py and never committed (#3263)."
		)
	archive = zipfile.ZipFile(Path(path))
	try:
		infos = entry_infos(path, archive)
		manifest = read_manifest(path, archive)
		require_declared_areas(path, infos, manifest)
	except BaseException:
		archive.close()
		raise
	return ContentArchive(path, archive, manifest, infos)


# ================
# entry_infos
#
# The archive's file entries by name; a name held twice is refused.
# ================
def entry_infos(path, archive):
	files = [info for info in archive.infolist() if not info.is_dir()]
	infos = {info.filename: info for info in files}
	if len(infos) != len(files):
		names = [info.filename for info in files]
		repeated = next(name for name in names if names.count(name) > 1)
		raise SystemExit(f"{path}: duplicate entry {repeated!r}")
	return infos


# ================
# read_manifest
#
# The archive's manifest, refused when it is unreadable or not this
# format's.
# ================
def read_manifest(path, archive):
	try:
		manifest = json.loads(archive.read(MANIFEST_ENTRY).decode("utf-8"))
	except (KeyError, ValueError) as error:
		raise SystemExit(f"{path}: the manifest is unreadable: {error}")
	if manifest.get("format") != ARCHIVE_FORMAT or not isinstance(manifest.get("areas"), dict):
		raise SystemExit(f"{path}: the manifest is not a {ARCHIVE_FORMAT} manifest")
	return manifest


# ================
# entry_area
#
# The area an areas/<area>/<file> entry belongs to, or "" for a name
# that is not laid out that way.
# ================
def entry_area(name):
	if not name.startswith(AREAS_PREFIX):
		return ""
	area, _, rest = name[len(AREAS_PREFIX):].partition("/")
	return area if rest else ""


# ================
# require_declared_areas
#
# Every entry is the manifest, a shared table or an area's file, and the
# areas the entries cover are exactly the ones the manifest declares.
# ================
def require_declared_areas(path, infos, manifest):
	packed = [name for name in infos if name != MANIFEST_ENTRY and not name.startswith(TABLES_PREFIX)]
	stray = [name for name in packed if not entry_area(name)]
	if stray:
		raise SystemExit(f"{path}: entry {stray[0]!r} is outside the manifest, tables/ and areas/ layout")
	seen, declared = {entry_area(name) for name in packed}, set(manifest["areas"])
	if seen != declared:
		raise SystemExit(f"{path}: entries cover areas {sorted(seen)} but the manifest declares {sorted(declared)}")
