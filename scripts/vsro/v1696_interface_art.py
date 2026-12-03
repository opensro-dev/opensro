"""
===========================================================================

v1696_interface_art.py - the v1.696 interface option's art, published once

Both v1.696 interface steps (the .2dt layouts and the resinfo layouts,
#5118) publish art from the pinned v1.696 Media.pk2 through this module,
which owns four things:

- Where art goes. A texture v1.696 changed or added is decoded under its
  own root, /assets/images/v1696/, because 126 textures changed at a
  v1.150 path and must never overwrite the v1.150 file. A texture whose
  bytes equal v1.150's extracted DDJ, and whose v1.150 .texture the build
  already publishes, is a twin: it is not published again. The .2dt index
  and each resinfo layout name the twins, so the client reads the v1.150
  file (#5148). Art the client reaches through one base (a frame prefix,
  a CIF button and its faces) is shared only when every part is a twin;
  otherwise all of its parts stay on the v1.696 root.
- The decode cache: raw DDJ sha256 plus the decoder version per public
  path, a .state/cache entry (never a published file), so a rebuild
  decodes nothing when the archive is unchanged.
- Pruning: the image root holds exactly what the two steps publish now,
  so art a later build shares or drops leaves the tree and the packs.
- Writing the steps' JSON through one atomic writer.

===========================================================================
"""
import functools
import hashlib
import json

from core.native_texture import TEXTURE_SUFFIX, ddj_payload, write_texture
from core.atomic_write import write_atomically
from core import game_tree
from core.sro_paths import PUBLIC_ROOT, build_state_path

# The v1.696 art root, and the v1.150 tree a twin resolves to (the
# client's RES_LAYOUT_IMAGE_ROOT and RES_LAYOUT_V1696_IMAGE_ROOT).
IMAGE_ROOT = "assets/images/v1696"
V1150_IMAGE_ROOT = "assets/images/Media_extracted"
# The v1.150 archive the shared interface art is compared in.
V1150_MEDIA = "Media"
# Archive path separators: authored paths may use either.
WINDOWS_SEPARATOR = "\\"
ARCHIVE_SEPARATOR = "/"
DDJ_SUFFIX = ".ddj"
# The decode cache's .state entry (scripts/lib/state-layout.json) and format.
DECODE_CACHE = "v1696-interface-decode-cache.json"
CACHE_FORMAT = "sro-v1696-interface-decode-cache"
# Bump when the published form changes so existing images are written again
# (2: NTX containers, not PNG).
DECODER_VERSION = 2
# Published and cached JSON is tab-indented, as the importers wrote it.
JSON_INDENT = "\t"


# ================
# archive_key
#
# A path as the archive index keys it: lower case, forward slashes.
# ================
def archive_key(path):
	return path.lower().replace(WINDOWS_SEPARATOR, ARCHIVE_SEPARATOR)


# ================
# art_stem
#
# An archive path as the client's resLayoutImagePath cleans a stem:
# archive_key without .ddj.
# ================
def art_stem(entry):
	stem = archive_key(entry)
	return stem[:-len(DDJ_SUFFIX)] if stem.endswith(DDJ_SUFFIX) else stem


# ================
# public_image
#
# The v1.696 .texture path of an archive DDJ.
# ================
def public_image(entry):
	return f"/{IMAGE_ROOT}/{art_stem(entry)}{TEXTURE_SUFFIX}"


# ================
# v1150_image
#
# The v1.150 .texture path a twin resolves to.
# ================
def v1150_image(entry):
	return f"/{V1150_IMAGE_ROOT}/{art_stem(entry)}{TEXTURE_SUFFIX}"


# ================
# build_tree
#
# The build's game tree, opened once for every is_twin a run asks.
# ================
@functools.cache
def build_tree():
	return game_tree.build_game_tree()


# ================
# is_twin
#
# True when v1.150's Media.pk2 holds these exact bytes and the build
# already publishes its .texture, so the v1.150 file can stand in.
# ================
def is_twin(entry, data, tree=None, public_root=None):
	published = (PUBLIC_ROOT if public_root is None else public_root) / v1150_image(entry).lstrip("/")
	if not published.is_file():
		return False
	game_path = f"{V1150_MEDIA}/{entry}"
	native = build_tree() if tree is None else tree
	return native.exists(game_path) and native.read(game_path) == data


# ================
# frame_groups
#
# One group per .2dt frame stem: the parts the client reaches by
# appending part names to that one prefix (resLayoutFramePrefix).
# ================
def frame_groups(entries, frames):
	stems = {art_stem(frame) for frame in frames}
	return [(stem, {entry for entry in entries if art_stem(entry).startswith(stem)}) for stem in sorted(stems)]


# ================
# split_twins
#
# The entries to decode and the stems the client resolves to v1.150.
# groups holds (name, parts) pairs the client reaches through one base
# (a frame prefix, a CIF button and its faces): a group shares only when
# every part is a twin, else all of its parts stay on the v1.696 root,
# and a named group's name joins the shared stems. Dropping one group's
# parts can break another that overlaps it, so the drop repeats until
# nothing changes.
# ================
def split_twins(read_entry, entries, groups=(), twin=is_twin):
	entries = set(entries)
	twins = {entry for entry in entries if twin(entry, bytes(read_entry(entry)))}
	groups = [(name, set(parts) & entries) for name, parts in groups]
	while _drop_partial_groups(twins, groups):
		pass
	names = {name for name, parts in groups if name and parts and parts <= twins}
	return sorted(entries - twins), sorted({art_stem(entry) for entry in twins} | names)


# ================
# _drop_partial_groups
#
# One pass: every group only partly twinned leaves the twins. Returns
# whether any did, so split_twins repeats until a pass changes nothing.
# ================
def _drop_partial_groups(twins, groups):
	partial = [parts for _, parts in groups if parts & twins and not parts <= twins]
	for parts in partial:
		twins -= parts
	return bool(partial)


# ================
# decode_image
#
# Keep the existing container and its mtime when the bytes are identical.
# ================
def decode_image(data, target):
	payload = ddj_payload(data)
	write_texture(target, payload)


# ================
# publish_art
#
# Decode each entry under the v1.696 root unless the cache holds its
# digest and the .texture is there. The cache dict is updated in place.
# Decoding is injectable so cache behaviour is testable without images.
# ================
def publish_art(read_entry, entries, cache, decode=decode_image, public_root=None):
	root = PUBLIC_ROOT if public_root is None else public_root
	published, decoded = [], 0
	for entry in sorted(entries):
		path = public_image(entry)
		target = root / path.lstrip("/")
		data = bytes(read_entry(entry))
		digest = f"{DECODER_VERSION}:{hashlib.sha256(data).hexdigest()}"
		if not target.is_file() or cache.get(path) != digest:
			decode(data, target)
			decoded += 1
		published.append(path)
		cache[path] = digest
	return published, decoded


# ================
# load_cache
#
# path -> digest from the .state entry; a missing or foreign file is empty.
# ================
def load_cache(path=None):
	target = build_state_path(DECODE_CACHE) if path is None else path
	try:
		document = json.loads(target.read_text(encoding="utf-8"))
	except (OSError, ValueError):
		return {}
	if not isinstance(document, dict) or document.get("format") != CACHE_FORMAT:
		return {}
	return dict(document.get("sources", {}))


# ================
# save_cache
# ================
def save_cache(cache, path=None):
	target = build_state_path(DECODE_CACHE) if path is None else path
	document = {"format": CACHE_FORMAT, "sources": dict(sorted(cache.items()))}
	publish_json(target, document)


# ================
# prune_images
#
# Remove every file under the v1.696 image root that keep does not name,
# and forget it in the cache. Returns the public paths that went. A prune
# that removes too much fails nothing - it ships a tree with files
# missing - so dry_run lists the same paths and touches neither the tree
# nor the cache (#5158 review: name the list before a real tree is cut).
# ================
def prune_images(keep, cache, public_root=None, dry_run=False):
	base = PUBLIC_ROOT if public_root is None else public_root
	root = base / IMAGE_ROOT
	keep = {path.lower() for path in keep}
	removed = []
	for file in sorted(root.rglob("*")) if root.is_dir() else ():
		path = "/" + file.relative_to(base).as_posix()
		if not file.is_file() or path.lower() in keep:
			continue
		removed.append(path)
		if dry_run:
			continue
		file.unlink()
		cache.pop(path, None)
	return removed


# ================
# publish_json
#
# One JSON publication through the atomic writer, which keeps equal
# bytes (and the mtime the build's memos key on) untouched.
# ================
def publish_json(target, value):
	write_atomically(target, (json.dumps(value, ensure_ascii=False, indent=JSON_INDENT) + "\n").encode("utf-8"))
