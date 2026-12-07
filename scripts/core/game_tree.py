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
from core.atomic_write import write_atomically

# The resource archives, by the name a game path starts with.
GAME_ARCHIVES = ("Media", "Data", "Map", "Particles")
ARCHIVE_SUFFIX = ".pk2"
SEPARATOR = "/"
# The server-side tables every importer reads and writes, and the
# client's resource layouts beside them.
TEXTDATA_FOLDER = "Media/server_dep/silkroad/textdata"
RESINFO_FOLDER = "Media/resinfo"
# Path segments that would leave the folder they name: a game path from a
# marker or a table never climbs out of its archive (or out of a
# variant's overlay folder, where its file is laid).
DOT_SEGMENTS = ("", ".", "..")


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
	if inner and any(segment in DOT_SEGMENTS for segment in inner.split(SEPARATOR)):
		raise ValueError(f"Not a game path (a segment leaves its folder): {game_path!r}")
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

	def close(self):
		self.data.close()


# ================
# NoArchive
#
# The stand-in for an archive in a tree of loose files only (files_tree):
# it holds nothing.
# ================
class NoArchive:
	def __init__(self, name):
		self.name = name
		self.path = Path(f"{name}{ARCHIVE_SUFFIX}")
		self.entries = {}

	def read(self, folded):
		raise KeyError(folded)

	def close(self):
		pass


# ================
# extracted_layout
#
# The overlay's folder for an archive's files (a variant's own, the imports).
# ================
def extracted_layout(archive):
	return f"{archive}_extracted"


# ================
# archive_layout
#
# A plain overlay folder's folder for an archive: <Archive>/<path>.
# ================
def archive_layout(archive):
	return archive


# ================
# Overlay
#
# One folder that holds files over the archives; folder_of names the
# folder under root each archive's files lie in. Each archive's files are
# indexed once, when a path first asks: {folded inner path: (stored inner
# path, file)}.
# ================
class Overlay:
	def __init__(self, root, folder_of=archive_layout):
		self.root = Path(root)
		self.folder_of = folder_of
		self.by_archive = {}

	def archive_files(self, archive):
		files = self.by_archive.get(archive)
		if files is None:
			files = self.by_archive[archive] = index_folder(self.root / self.folder_of(archive))
		return files


# ================
# index_folder
# ================
def index_folder(folder):
	files = {}
	for parent, _, names in os.walk(folder):
		for name in names:
			path = Path(parent) / name
			stored = path.relative_to(folder).as_posix()
			files[sro_pk2.fold_ascii(stored)] = (stored, path)
	return files


# ================
# GameTree
# ================
class GameTree:
	"""
	The game's files: overlays (first wins), then the archives. archive_root
	holds <name>.pk2 for each of GAME_ARCHIVES; an archive is opened the
	first time a path asks for it and kept until close(). An overlay is a
	folder laid as <Archive>/<path>, or an Overlay.
	"""

	def __init__(self, archive_root=None, overlays=(), archives=True):
		self.archive_root = Path(archive_root) if archive_root is not None else sro_paths.GAME_ARCHIVE_ROOT
		self.overlays = [overlay if isinstance(overlay, Overlay) else Overlay(overlay) for overlay in overlays]
		self.archives = archives
		self._archives = {}

	def archive(self, name):
		opened = self._archives.get(name)
		if opened is None:
			opened = Archive(name, self.archive_root / f"{name}{ARCHIVE_SUFFIX}") if self.archives else NoArchive(name)
			self._archives[name] = opened
		return opened

	def overlay_file(self, game_path):
		"""The overlay file that holds game_path, or None."""
		archive, inner = split_game_path(game_path)
		for overlay in self.overlays:
			found = overlay.archive_files(archive).get(inner)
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
			opened.close()
		self._archives.clear()

	def digest(self, game_path):
		return hashlib.sha256(self.read(game_path)).hexdigest()

	def __enter__(self):
		return self

	def __exit__(self, *_):
		self.close()

	def files(self, folder):
		"""
		Every file under folder (a game path, recursive), as game paths in
		their stored case, sorted by folded path. An overlay's file stands
		in for the archive's file of the same folded path.
		"""
		archive, inner = split_game_path(folder, folder=True)
		prefix = f"{inner}{SEPARATOR}" if inner else ""
		listed = {key: entry.path for key, entry in self.archive(archive).entries.items() if key.startswith(prefix)}
		for overlay in reversed(self.overlays):
			listed.update({key: stored for key, (stored, _) in overlay.archive_files(archive).items() if key.startswith(prefix)})
		return [f"{archive}{SEPARATOR}{listed[key]}" for key in sorted(listed)]


# ================
# build_game_tree
#
# The tree the build reads: the archives of the client the game root
# names (sro_paths.GAME_ARCHIVE_ROOT), read in place. The extracted
# tree that used to overlay them held exactly their bytes (#5204 lane
# G); the JS twin (gameTree.mjs buildGameTree) keeps its overlay until
# the JS build reads retire theirs (lanes C/D/H).
# ================
def build_game_tree():
	return GameTree(sro_paths.GAME_ARCHIVE_ROOT)


# ================
# VariantTree
#
# A variant's game files: its own folder (laid as <Archive>_extracted/
# <path> until #5299 moves it to the archive layout) over the archives of
# the native client it is built from. An importer reads every file
# through it, so a file the variant never wrote comes from the archive,
# never from a copy; it writes through it, so the file lands in the
# variant's folder by the one writer (write_atomically), under the case
# the file already has in any layer. The variant's own records (markers,
# summaries) are files of root, not game paths.
# ================
class VariantTree:
	def __init__(self, root, archive_root, layout=extracted_layout):
		self.root = Path(root)
		self.overlay = Overlay(self.root, layout)
		self.tree = GameTree(archive_root, [self.overlay])
		self.native = GameTree(archive_root)

	def read(self, game_path):
		return self.tree.read(game_path)

	def exists(self, game_path):
		return self.tree.exists(game_path)

	def files(self, folder):
		return self.tree.files(folder)

	def digest(self, game_path):
		return self.tree.digest(game_path)

	def laid_file(self, game_path):
		"""The variant's own file for game_path, or None when it reads the archive."""
		return self.tree.overlay_file(game_path)

	def target(self, game_path):
		"""
		Where a write of game_path lands: the variant's file when it has one,
		else under the stored case of the archive's file, else as named.
		"""
		archive, inner = split_game_path(game_path)
		laid = self.overlay.archive_files(archive).get(inner)
		if laid is not None:
			return laid[1]
		entry = self.native.archive(archive).entries.get(inner)
		stored = entry.path if entry is not None else game_path.replace("\\", SEPARATOR).strip(SEPARATOR).partition(SEPARATOR)[2]
		return self.root / self.overlay.folder_of(archive) / stored

	def write(self, game_path, data):
		"""Lays data as game_path in the variant's folder; returns the file."""
		target = self.target(game_path)
		write_atomically(target, data)
		archive, inner = split_game_path(game_path)
		stored = target.relative_to(self.root / self.overlay.folder_of(archive)).as_posix()
		self.overlay.archive_files(archive)[inner] = (stored, target)
		return target

	def remove(self, game_path):
		"""
		Takes the variant's own file for game_path away, so the path reads
		the archive again (or nothing). A file only the archive holds cannot
		be removed: refused, since nothing would hide it from the build.
		"""
		archive, inner = split_game_path(game_path)
		laid = self.overlay.archive_files(archive).pop(inner, None)
		if laid is not None:
			laid[1].unlink(missing_ok=True)
			return
		if inner in self.native.archive(archive).entries:
			raise ValueError(f"{game_path}: shipped by the native archive; a variant cannot remove it")

	def restore(self, game_path):
		"""
		Puts the native file back where a step had changed it: the variant's
		file for game_path, when it has one, takes the archive's bytes again.
		Until #5299 the variant's folder holds every file (its link farm), so
		the bytes are laid rather than the file removed.
		"""
		if self.laid_file(game_path) is not None:
			self.write(game_path, self.native.read(game_path))

	def drop(self, game_path):
		"""
		Takes this variant's change to game_path back: where the native
		archive holds the path its bytes return (restore), otherwise the
		variant's own file, when it has one, leaves (remove).
		"""
		if self.native.exists(game_path):
			self.restore(game_path)
			return
		if self.laid_file(game_path) is not None:
			self.remove(game_path)

	def close(self):
		self.tree.close()
		self.native.close()

	def __enter__(self):
		return self

	def __exit__(self, *_):
		self.close()


# ================
# child_files
#
# The files directly in folder (a game path), as game paths in stored
# case, sorted by folded path: a table folder's shards, not its
# subfolders'.
# ================
def child_files(tree, folder):
	prefix = sro_pk2.fold_ascii(folder.replace("\\", SEPARATOR).strip(SEPARATOR)) + SEPARATOR
	return [game_path for game_path in tree.files(folder)
		if SEPARATOR not in sro_pk2.fold_ascii(game_path)[len(prefix):]]


# ================
# variant_tree
#
# The tree a variant step reads and writes: out, the variant's folder,
# over the archives of the native client archive_root names (the
# folder holding the .pk2 files, sro_paths.GAME_ARCHIVE_ROOT for the
# build's own client). Until #5204 lane G the caller named the
# client's extracted tree and its parent held the archives.
# ================
def variant_tree(archive_root, out):
	return VariantTree(out, Path(archive_root).resolve())


# ================
# files_tree
#
# A tree of loose files only, laid as <Archive>/<path> under root, with no
# archive beneath: a test's tables, or a tool's scratch tree. The JS
# twin is createGameTree( { archiveRoot: null } ).
# ================
def files_tree(root):
	return GameTree(overlays=[Overlay(root)], archives=False)
