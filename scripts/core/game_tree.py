"""
===========================================================================

game_tree.py - the game's files, read where they are: overlays, then pk2

A game path names one file of the client by its archive and its path in
that archive: "Media/server_dep/silkroad/textdata/itemdata.txt". Its
bytes come from the first layer that holds it: each overlay folder in
order (a variant's own files, laid out as <archive>/<path>), then the
archive itself, read in place (sro_pk2). Nothing is extracted: the pk2
payloads are stored plainly, so the extracted tree was a second copy of
the archives, byte for byte (2,205 MiB of 2,248, #5204).

Lookups fold ASCII case only, as every JMX reader does (sro_pk2.fold_ascii):
the client asks for "Res/Icon.DDJ" and the archive holds "res/icon.ddj".
A listing gives each file's game path in its stored case.

The JavaScript twin is scripts/lib/gameTree.mjs; both list one archive
alike, entry for entry (pk2.test.mjs holds the JS reader to sro_pk2).

===========================================================================
"""
import hashlib
import os
from pathlib import Path

from core import sro_paths
from core import sro_pk2

# The resource archives, by the name a game path starts with.
GAME_ARCHIVES = ("Media", "Data", "Map", "Particles")
ARCHIVE_SUFFIX = ".pk2"
SEPARATOR = "/"


# ================
# split_game_path
# ================
def split_game_path(game_path, folder=False):
	"""
	(archive name as GAME_ARCHIVES spells it, folded path inside), or a
	ValueError. A folder may be the archive itself (an empty inside path);
	a file may not.
	"""
	archive, _, inner = game_path.replace("\\", SEPARATOR).strip(SEPARATOR).partition(SEPARATOR)
	named = {sro_pk2.fold_ascii(name): name for name in GAME_ARCHIVES}.get(sro_pk2.fold_ascii(archive))
	if named is None or not (inner or folder):
		raise ValueError(f"Not a game path (archive/path): {game_path!r}")
	return named, sro_pk2.fold_ascii(inner)


# ================
# Archive
#
# One archive open for reading: its map and its directory, by folded path.
# ================
class Archive:
	def __init__(self, name, path):
		self.name = name
		self.path = Path(path)
		self.data = sro_pk2.map_archive(self.path)
		self.entries = {sro_pk2.fold_ascii(entry.path): entry for entry in sro_pk2.read_directory(self.data)}

	def read(self, folded):
		return bytes(sro_pk2.payload(self.data, self.entries[folded]))


# ================
# Overlay
#
# One overlay folder, indexed once by folded game path. An overlay is a
# variant's handful of files, not a tree to walk on every lookup.
# ================
class Overlay:
	def __init__(self, root):
		self.root = Path(root)
		self.files = {}
		for folder, _, names in os.walk(self.root):
			for name in names:
				path = Path(folder) / name
				relative = path.relative_to(self.root).as_posix()
				self.files[sro_pk2.fold_ascii(relative)] = (relative, path)


# ================
# GameTree
# ================
class GameTree:
	"""
	The game's files: overlays (first wins), then the archives. archive_root
	holds <name>.pk2 for each of GAME_ARCHIVES; an archive is opened the
	first time a path asks for it and kept until close().
	"""

	def __init__(self, archive_root=None, overlays=()):
		self.archive_root = Path(archive_root) if archive_root is not None else sro_paths.GAME_ROOT
		self.overlays = [Overlay(root) for root in overlays]
		self._archives = {}

	def archive(self, name):
		opened = self._archives.get(name)
		if opened is None:
			opened = Archive(name, self.archive_root / f"{name}{ARCHIVE_SUFFIX}")
			self._archives[name] = opened
		return opened

	def overlay_file(self, game_path):
		"""The overlay file that holds game_path, or None."""
		archive, inner = split_game_path(game_path)
		key = f"{sro_pk2.fold_ascii(archive)}{SEPARATOR}{inner}"
		for overlay in self.overlays:
			found = overlay.files.get(key)
			if found is not None:
				return found[1]
		return None

	def exists(self, game_path):
		if self.overlay_file(game_path) is not None:
			return True
		archive, inner = split_game_path(game_path)
		return inner in self.archive(archive).entries

	def read(self, game_path):
		"""The file's bytes, or FileNotFoundError naming the game path."""
		laid = self.overlay_file(game_path)
		if laid is not None:
			return laid.read_bytes()
		archive, inner = split_game_path(game_path)
		opened = self.archive(archive)
		if inner not in opened.entries:
			raise FileNotFoundError(f"{game_path}: in no overlay and not in {opened.path.name}")
		return opened.read(inner)

	def close(self):
		"""Releases the archives' maps; a later read opens them again."""
		for opened in self._archives.values():
			opened.data.close()
		self._archives.clear()

	def digest(self, game_path):
		return hashlib.sha256(self.read(game_path)).hexdigest()

	def files(self, folder):
		"""
		Every file under folder (a game path, recursive), as game paths in
		their stored case, sorted by folded path. An overlay's file stands
		in for the archive's file of the same folded path.
		"""
		archive, inner = split_game_path(folder, folder=True)
		prefix = f"{inner}{SEPARATOR}" if inner else ""
		listed = {key: entry.path for key, entry in self.archive(archive).entries.items() if key.startswith(prefix)}
		overlay_prefix = f"{sro_pk2.fold_ascii(archive)}{SEPARATOR}{prefix}"
		for overlay in reversed(self.overlays):
			listed.update({key.partition(SEPARATOR)[2]: relative.partition(SEPARATOR)[2]
				for key, (relative, _) in overlay.files.items() if key.startswith(overlay_prefix)})
		return [f"{archive}{SEPARATOR}{listed[key]}" for key in sorted(listed)]
