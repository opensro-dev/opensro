"""
===========================================================================

sro_paths.py - the Python twin of scripts/build/world/paths.mjs

The one owner of the pipeline's filesystem roots for Python tools. The
repository root is this checkout. Generated output lives in the MAIN
checkout's .generated unless SRO_GENERATED_ROOT names another absolute tree
(the rule scripts/lib/generatedRoot.mjs owns), so a worktree reads the
shared build with no junction and no environment. The game data (the
client's archives and files) lives beside the main checkout, which a
linked git worktree names in its .git file. Keep the rule identical to
generatedRoot.mjs and paths.mjs.

===========================================================================
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from core.checkout_root import resolve_main_checkout
from core.state_layout import STATE_FOLDER, state_path

# scripts/core/sro_paths.py: scripts/ is one level up, the checkout two.
SCRIPTS_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = SCRIPTS_ROOT.parent

# The scripts tree's own data, one name each, so no module finds a file
# beside itself (fifteen importers did, and broke on any move).
SCRIPTS_DATA = SCRIPTS_ROOT / "data"
VSRO_ARCHIVE_PINS = SCRIPTS_DATA / "vsro_archive_pins.json"
V1696_ARCHIVE_PINS = SCRIPTS_DATA / "v1696_archive_pins.json"
AVATARS_ARCHIVE_PINS = SCRIPTS_DATA / "avatars_archive_pins.json"
LATER_ELEMENT_RESISTS = SCRIPTS_DATA / "later_element_resists.json"

# The main checkout rule lives in checkout_root.py, the side-effect-free
# module revtool resolves through too (#4033).
MAIN_CHECKOUT_ROOT = resolve_main_checkout(REPO_ROOT)

# The trees a worktree must never hold itself, each exempt only while its
# own override names another tree (scripts/lib/generatedRoot.mjs).
_MAIN_CHECKOUT_TREES = (
	(Path(".generated"), "SRO_GENERATED_ROOT"),
	(Path("apps") / "server" / ".generated", "SRO_SERVER_GAME_DATA_ROOT"),
)


# ================
# _is_junction
#
# os.path.isjunction only exists from Python 3.12, and only means
# anything on Windows; the release hosts run 3.11, where a junction
# cannot occur and the lexists half of the test already covers
# symlinks. Absent the function, the answer is no.
# ================
def _is_junction(path: Path) -> bool:
	isjunction = getattr(os.path, "isjunction", None)
	return isjunction is not None and isjunction(path)


# ================
# worktree_copies
#
# The generated trees a linked worktree holds of its own - a copy, a
# symlink or a junction, broken or not. The main checkout's are the only
# ones any tool reads; a second one is a stale tree waiting to be used.
# ================
def worktree_copies(checkout: Path = REPO_ROOT, main_checkout: Path = MAIN_CHECKOUT_ROOT, env=os.environ) -> list[Path]:
	if checkout.resolve() == main_checkout.resolve():
		return []
	return [
		checkout / tree
		for tree, override in _MAIN_CHECKOUT_TREES
		if not env.get(override) and (os.path.lexists(checkout / tree) or _is_junction(checkout / tree))
	]


_COPIES = worktree_copies()
if _COPIES:
	raise RuntimeError(
		f"This worktree holds its own generated tree: {', '.join(map(str, _COPIES))}. Every tool reads and builds "
		f"the main checkout's ({MAIN_CHECKOUT_ROOT}); move these aside into temp/ (or delete them; unlink a symlink "
		"or junction, never delete through it) and rerun."
	)


# ================
# _resolve_game_root
#
# SRO_GAME_ROOT when the operator sets it, else the parent of the main
# checkout.
# ================
def _resolve_game_root() -> Path:
	configured = os.environ.get("SRO_GAME_ROOT", "").strip()
	if configured:
		return Path(configured).resolve()
	return MAIN_CHECKOUT_ROOT.parent


GAME_ROOT = _resolve_game_root()
# The folder of a game root holding files laid out as game paths: a
# variant root's content (build_alexandria_variant's out, #5299's
# layout) and the client extraction the release tooling still names
# (tasks/release.mjs asks for the folder by this name). The extraction
# itself retires with #5300; until then no Python builds or reads a
# game path under it (#5204 lane G).
EXTRACTED_FOLDER = "extracted"
# An archive every client root holds (game_tree.GAME_ARCHIVES).
PROBE_ARCHIVE = "Media.pk2"
# The variant runner's record of what it was built from (variant_stamp.py).
VARIANT_STAMP = "variant-stamp.json"
# A stamp path inside the variant's staging (variant_stamp.STAGING_PREFIX).
STAGING_PREFIX = "@staging/"


# ================
# game_archive_root
#
# The folder holding the client's resource archives (<name>.pk2) under the
# game tree (game_tree.py): the game root itself for a client, the native
# client a variant was built from for a variant root, which holds only its
# staging tree (variant_stamp.py records the native client; a stamp from
# before #5204 lane G records its extracted tree, whose parent is the
# client, and reads the same). A root with neither keeps root, and the
# first archive read names it. paths.mjs resolveGameArchiveRoot is the
# twin.
# ================
def game_archive_root(root: Path) -> Path:
	stamp = Path(root) / STATE_FOLDER / VARIANT_STAMP
	if (Path(root) / PROBE_ARCHIVE).exists() or not stamp.exists():
		return Path(root)
	native = json.loads(stamp.read_text(encoding="utf-8"))["inputs"]["arguments"]["native"]
	if native.startswith(STAGING_PREFIX):
		native = str(Path(root).parent / native[len(STAGING_PREFIX):])
	resolved = Path(native).resolve()
	return resolved if (resolved / PROBE_ARCHIVE).exists() else resolved.parent


GAME_ARCHIVE_ROOT = game_archive_root(GAME_ROOT)
def _resolve_generated_root() -> Path:
	"""SRO_GENERATED_ROOT when set (absolute only), else the main checkout's."""
	override = os.environ.get("SRO_GENERATED_ROOT")
	if override:
		path = Path(override)
		if not path.is_absolute():
			raise RuntimeError(f"SRO_GENERATED_ROOT must be an absolute path, not {override!r}")
		return path.resolve()
	return MAIN_CHECKOUT_ROOT / ".generated"


GENERATED_ROOT = _resolve_generated_root()
PUBLIC_ROOT = GENERATED_ROOT / "client-public"


# ================
# resolve_build_state_root
#
# The build state beside a generated tree (generatedRoot.mjs
# resolveBuildStateRoot): the reuse caches, stamps and the asset lock of the
# tree they describe, so a fresh worktree finds the last build's.
# ================
def resolve_build_state_root(generated_root: Path | None = None) -> Path:
	return tree_state_root(Path(GENERATED_ROOT if generated_root is None else generated_root).parent)


# ================
# tree_state_root
#
# The build state of one tree: <tree>/.state. The generated tree's state is
# that of the tree holding it (resolve_build_state_root); a variant game
# root keeps its own settle ledger and stamp here, beside the caches its
# asset build writes (SRO_GENERATED_ROOT=<variant>/.generated).
# ================
def tree_state_root(tree_root: Path) -> Path:
	return Path(tree_root) / STATE_FOLDER


# ================
# trees_overlap
#
# Whether two resolved folders are the same or one holds the other. Every
# importer refuses to write its overlay into (or around) the tree it reads.
# ================
def trees_overlap(a: Path, b: Path) -> bool:
	return a == b or a in b.parents or b in a.parents


BUILD_STATE_ROOT = resolve_build_state_root()


# ================
# build_state_path
#
# An entry of the build state beside the generated tree, placed in its
# role folder by scripts/lib/state-layout.json (state_layout.py).
# ================
def build_state_path(name: str, *rest) -> Path:
	return state_path(BUILD_STATE_ROOT, name, *rest)


# ================
# checkout_state_path
#
# An entry of one checkout's own .state (its locks), not the build state.
# ================
def checkout_state_path(checkout: Path, name: str, *rest) -> Path:
	return state_path(tree_state_root(checkout), name, *rest)


SHARED_CACHE_ROOT_ENV = "SRO_SHARED_CACHE_ROOT"
# Another Go server tree the build reads its registry, profile and
# overlays from (world/paths.mjs serverSourceRoot, the same contract).
SERVER_SOURCE_ROOT_ENV = "SRO_SERVER_SOURCE_ROOT"


# ================
# server_source_root
#
# The Go server's source tree: SRO_SERVER_SOURCE_ROOT when set (a test's
# fixture registry, the roster export's override), else this checkout's
# apps/server.
# ================
def server_source_root(env=os.environ) -> Path:
	override = env.get(SERVER_SOURCE_ROOT_ENV)
	return Path(override).resolve() if override else REPO_ROOT / "apps" / "server"


# ================
# resolve_shared_cache_root
#
# The folder the content-named caches share across trees and releases
# (generatedRoot.mjs resolveSharedCacheRoot, the same contract), or None
# when SRO_SHARED_CACHE_ROOT is unset. Like the generated root, it must be
# absolute.
# ================
def resolve_shared_cache_root(env=os.environ) -> Path | None:
	override = env.get(SHARED_CACHE_ROOT_ENV)
	if not override:
		return None
	if not Path(override).is_absolute():
		raise SystemExit(f"{SHARED_CACHE_ROOT_ENV} must be an absolute path, not {override!r}")
	return Path(override).resolve()


# ================
# shared_cache_path
#
# Where a content-named cache lives (generatedRoot.mjs sharedCachePath):
# name under the shared cache root when one is set, else under this tree's
# build state. Only a cache whose entries are named by the content they
# hold may come here: two trees then read the same answer for the same key.
# ================
def shared_cache_path(name: str, env=os.environ) -> Path:
	root = resolve_shared_cache_root(env)
	return root / name if root is not None else build_state_path(name)
