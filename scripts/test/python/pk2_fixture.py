"""
===========================================================================

pk2_fixture.py - synthetic client archives for the importers' tests

An importer reads the native client through a game tree (core/game_tree.py),
whose archives are <Archive>.pk2 files: a test lays its native files as
real archives here, so the tree it reads is the one a build reads, with
no extracted copy beside it. Built with test_client_preparation's
ArchiveBuilder (the directory cipher and block layout).

===========================================================================
"""
import script_paths  # noqa: F401  (puts scripts/ on sys.path, #3410)
import tempfile
from pathlib import Path

from core import game_tree, sro_pk2
from test_client_preparation import ArchiveBuilder

SEPARATOR = "/"
# The client's textdata folder, as a game path, and the folder a
# variant's own copy of it lies in under the variant root (the overlay's
# layout, game_tree.VariantTree).
TEXT_FOLDER = game_tree.TEXTDATA_FOLDER
TEXT_ARCHIVE, _, TEXT_INNER = TEXT_FOLDER.partition(SEPARATOR)
VARIANT_TEXT = Path(game_tree.extracted_layout(TEXT_ARCHIVE)) / TEXT_INNER


# ================
# archive_bytes
#
# One archive holding files ({path inside the archive: bytes}), one
# directory block per folder, names in CP949 as the client stores them.
# ================
def archive_bytes(files):
	builder = ArchiveBuilder()
	folders = {"": builder.folder([])}
	for path in sorted(files):
		parent = folder_block(builder, folders, path.rpartition(SEPARATOR)[0])
		name = path.rpartition(SEPARATOR)[2]
		builder.blocks[parent].append((sro_pk2.ENTRY_FILE, name.encode("cp949"), *builder.add_payload(files[path])))
	return builder.build()


# ================
# folder_block
#
# The block of folder (a path inside the archive), made with each missing
# parent the first time a file names it.
# ================
def folder_block(builder, folders, folder):
	if folder in folders:
		return folders[folder]
	parent = folder_block(builder, folders, folder.rpartition(SEPARATOR)[0])
	block = builder.folder([])
	folders[folder] = block
	builder.blocks[parent].append((sro_pk2.ENTRY_FOLDER, folder.rpartition(SEPARATOR)[2].encode("cp949"), block, 0))
	return block


# ================
# write_archives
#
# Lays files ({game path "<Archive>/<path>": bytes}) as a native client
# under root: one <Archive>.pk2 for each of the game's archives, empty
# where no path names it, as a client ships them all. Returns root.
# ================
def write_archives(root, files):
	root = Path(root)
	root.mkdir(parents=True, exist_ok=True)
	archives = {name: {} for name in game_tree.GAME_ARCHIVES}
	for game_path, data in files.items():
		archive, _, inner = game_path.partition(SEPARATOR)
		archives[archive][inner] = data
	for archive, inner_files in archives.items():
		(root / f"{archive}.pk2").write_bytes(archive_bytes(inner_files))
	return root


# ================
# text_path
#
# The game path of one textdata file.
# ================
def text_path(name):
	return f"{TEXT_FOLDER}{SEPARATOR}{name}"


# ================
# text_files
#
# {textdata file name: bytes} as {game path: bytes}, for write_archives
# and native_client (later_fixtures.sharded returns the former).
# ================
def text_files(files):
	return {text_path(name): data for name, data in files.items()}


# ================
# native_client
#
# The native client a variant step reads (game_tree.variant_tree takes
# the archives beside its native folder): files ({game path: bytes}) as
# archives in native's parent, and the native folder itself. Returns
# native.
# ================
def native_client(native, files):
	native = Path(native)
	write_archives(native.parent, files)
	native.mkdir(parents=True, exist_ok=True)
	return native


# ================
# variant_text
#
# The folder a variant's own textdata files lie in under out.
# ================
def variant_text(out):
	return Path(out) / VARIANT_TEXT


# ================
# read_variant
#
# One game path as the variant tree over native and out reads it.
# ================
def read_variant(native, out, game_path):
	with game_tree.variant_tree(native, out) as variant:
		return variant.read(game_path)


# ================
# scratch_variant
#
# A variant over a native client of files ({game path: bytes}) in a
# scratch folder of test's own, for the length of the test: the variant
# closes before its folder goes (Windows will not remove a mapped
# archive).
# ================
def scratch_variant(test, files=None):
	base = Path(test.enterContext(tempfile.TemporaryDirectory()))
	native = native_client(base / "client" / "native", files or {})
	return test.enterContext(game_tree.variant_tree(native, base / "out"))


# ================
# lay_tables
#
# Writes textdata tables ({name: bytes}) as the variant's own files.
# ================
def lay_tables(variant, files):
	for name, data in files.items():
		variant.write(text_path(name), data)


# ================
# laid
#
# Whether the variant over native and out lays its own copy of a game
# path (a file a step wrote, not the native archive's).
# ================
def laid(native, out, game_path):
	with game_tree.variant_tree(native, out) as variant:
		return variant.laid_file(game_path) is not None
