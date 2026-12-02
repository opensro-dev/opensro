"""
===========================================================================

later_items_import.py - staging a few v1.696 item rows (port-only).

Port-only, not native. A feature that pays or sells items the v1.150
client never had (the Styria Clash rewards, the Battle Arena coin)
stages their v1.696 rows the way the reset scrolls stage theirs: each
row is its pinned v1.696 row byte for byte but its identity, which
published_ids allocates above every object row of the tree and the
marker keeps, and its placeholder name cell, which reads xxx as the
Nasrun rows leave theirs. The English names and descriptions are the
later client's own, merged into the name table by
cap110_items.merge_texts; the icons and the drop model ride the
cap110 asset closure.

One ItemsImport names a feature's switch, its marker, its own item
shard (one importer owns one shard) and its rows with the type each
must carry. A feature that sells a later store may also name the
store's tabs: every item the later client's goods on them package and
the tree does not already carry is staged beside the rows, so no good
is skipped for want of its item. Interface captions it names (the
store's tab group labels) join the tree's textuisystem in the later
client's English. A switch off removes exactly what the marker
records: the shard, its manifest line, the merged texts, the captions,
the later icon files and the marker.

===========================================================================
"""
import json
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path

from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from content import alexandria_npcs as text_tables
from cap110 import cap110_monsters as cap110
from vsro import import_vsro_alexandria as tables
from content import later_mall_goods
from content import later_world_import
from avatars import mall_avatar_import as avatars
from content import nasrun_import as nasrun
from core import published_ids
from core import sro_pk2
from content import later_tables
from core.prepare_client_resources import safe_target, write_atomically
from core.sro_paths import trees_overlap
from core import build_env  # noqa: E402
from core import pin_file

TEXT_ROOT = shared.TEXT_ROOT
NAME_TABLE = "textdataname.txt"
UI_TABLE = "textuisystem.txt"
# The later store tables: refshopgoods names a tab (column 2) and the
# package it sells (3); refscrapofpackageitem names a package (2) and
# the item it holds (3).
GOODS_TAB, GOODS_PACKAGE = 2, 3
SCRAP_PACKAGE, SCRAP_ITEM = 2, 3
# The later text tables that carry item names (nasrun merges the same
# three).
LATER_TEXT_TABLES = ("textdata_equip&skill.txt", "textdata_object.txt", "textdata_new.txt")


# ================
# ItemsImport
#
# One feature's staged rows: label names them in refusals, flag is
# the switch, marker and item_shard are the files it owns, rows are
# (codename, type) pairs in staging order, summary_format and limits
# land in the marker. store_tabs are later refshoptab codes whose goods'
# items stage when the tree lacks them, each of one of store_kinds
# (type prefixes); ui_symbols are textuisystem captions carried over.
# ================
@dataclass(frozen=True)
class ItemsImport:
	label: str
	flag: str
	marker: str
	item_shard: str
	rows: tuple
	summary_format: str
	limits: tuple
	store_tabs: tuple = ()
	store_kinds: tuple = ()
	ui_symbols: tuple = ()


# ================
# flag_enabled
# ================
def flag_enabled(spec, env=None):
	"""True only when the spec's switch names an on value; unset is native."""
	return build_env.switch(spec.flag, env)


# ================
# select_rows
#
# The admitted rows of the later item tables: the spec's rows in its
# order, then each wanted (codename, type prefixes) pair. A missing or
# miscast row refuses: the feature would pay or sell an item the
# tables do not carry. Every row must name a drop model and an icon; a
# worn model would mean the source is not the client this was read
# from.
# ================
def select_rows(spec, later_rows, wanted=()):
	by_code = {}
	for row in later_rows:
		if len(row) > items.CODENAME and row[items.SERVICE] == "1":
			by_code.setdefault(row[items.CODENAME], row)
	selected = []
	for code, kinds in [(code, (kind,)) for code, kind in spec.rows] + list(wanted):
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"the later client has no {spec.label} row {code}")
		if len(row) != items.ITEM_COLUMNS or not any(
				row[items.TYPE_FIRST:items.TYPE_FIRST + len(kind)] == list(kind) for kind in kinds):
			raise ValueError(f"{spec.label} row {code} is not of type {' or '.join('/'.join(kind) for kind in kinds)}")
		if row[items.MODEL] not in ("", "0", items.UNUSED):
			raise ValueError(f"{spec.label} row {code} names a worn model ({row[items.MODEL]!r})")
		for column in (items.DROP_MODEL, items.ICON):
			if row[column] in ("", "0", items.UNUSED):
				raise ValueError(f"{spec.label} row {code} has no resource at column {column}")
		selected.append(row)
	return selected


# ================
# store_items
#
# The items the later client's goods on the spec's store tabs package,
# sorted. A good whose package holds no item, or more than one, refuses:
# the store sells one-item packages. source is the later client's
# later_tables.Archive.
# ================
def store_items(spec, source):
	if not spec.store_tabs:
		return []
	goods = source.rows("refshopgoods.txt", optional=True)
	packages = {row[GOODS_PACKAGE] for row in goods
		if len(row) > GOODS_PACKAGE and row[items.SERVICE] == "1" and row[GOODS_TAB] in spec.store_tabs}
	held = {}
	for row in source.rows("refscrapofpackageitem.txt", optional=True):
		if len(row) > SCRAP_ITEM and row[items.SERVICE] == "1" and row[SCRAP_PACKAGE] in packages:
			held.setdefault(row[SCRAP_PACKAGE], []).append(row[SCRAP_ITEM])
	for package in sorted(packages):
		if len(held.get(package, [])) != 1:
			raise ValueError(f"{spec.label} store package {package} does not hold exactly one item")
	if not packages:
		raise ValueError(f"the later client sells nothing on the {spec.label} store tabs")
	return sorted({held[package][0] for package in packages})


# ================
# carry_captions
#
# The tree's textuisystem bytes with the spec's captions the tree lacks
# appended in the later client's English, and the symbols added. A
# caption the later client lacks refuses: the window would show it
# blank. source is the later client's later_tables.Archive.
# ================
def carry_captions(spec, source, base):
	if not spec.ui_symbols:
		return base, []
	known = {row[1] for row in tables.table_rows(base) if len(row) > 1}
	wanted = [symbol for symbol in spec.ui_symbols if symbol not in known]
	found = later_mall_goods.later_label_texts(source, set(wanted))
	for symbol in wanted:
		if not found.get(symbol):
			raise ValueError(f"the later client has no {spec.label} caption {symbol}")
	rows = [later_mall_goods.tab_label_row(symbol, found[symbol]) for symbol in wanted]
	return text_tables.append_rows(base, rows), wanted


# ================
# strip_captions
#
# Drops the textuisystem records a previous run added, by key.
# ================
def strip_captions(output, keys):
	path = safe_target(output / TEXT_ROOT, UI_TABLE)
	if not keys or not path.exists():
		return
	raw = path.read_bytes()
	kept = text_tables.without_rows(raw, set(keys))
	if kept != raw:
		write_atomically(path, kept)


# ================
# remove_assets
#
# The later icon files a marker records, under output. A native-sourced
# copy is left: another layer may have copied the same native file.
# ================
def remove_assets(output, records):
	for record in records:
		if record.get("source") == "later":
			safe_target(output / shared.FOLDERS[record["archive"]], record["path"]).unlink(missing_ok=True)


# ================
# remove_import
#
# The off path: the shard, its manifest line, the merged texts, the
# captions, the later icon files the marker records and the marker.
# ================
def remove_import(spec, output, prior, marker, shard, manifest):
	nasrun.strip_texts(safe_target(output / TEXT_ROOT, NAME_TABLE), set(prior.get("texts", [])))
	strip_captions(output, prior.get("captions", []))
	if shard.exists():
		shard.unlink()
	if manifest.exists():
		names = [row[0] for row in tables.table_rows(manifest.read_bytes()) if row]
		kept = [name for name in names if sro_pk2.fold_ascii(name) != spec.item_shard]
		if len(kept) != len(names):
			write_atomically(manifest, cap110.encode_rows([[name] for name in kept]))
	remove_assets(output, prior.get("assets", []))
	marker.unlink(missing_ok=True)


# ================
# add_items
#
# The item pass: stage the spec's rows in its shard under marker-kept
# identities, their name texts and their resources, or (switch off)
# reap a previous import. extra_texts are text symbols the feature needs
# beyond the rows' own names (the Collection Book's themes and stories);
# extra_assets are (archive, path) seeds its window needs. Port-only, not
# native.
# ================
def add_items(spec, native, output, v1696_root=None, extra_texts=(), extra_assets=()):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError(f"{spec.label} output must be separate from native extraction")
	marker = output / spec.marker
	prior = cap110.read_json(marker) if marker.exists() else {}
	text_root = output / TEXT_ROOT
	shard = safe_target(text_root, spec.item_shard)
	manifest = safe_target(text_root, "itemdata.txt")
	if not flag_enabled(spec):
		remove_import(spec, output, prior, marker, shard, manifest)
		return {"enabled": False}
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	# A rebuild starts from the tables without this import's own rows.
	nasrun.strip_texts(safe_target(text_root, NAME_TABLE), set(prior.get("texts", [])))
	strip_captions(output, prior.get("captions", []))
	with ExitStack() as stack:
		archives, identities = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		media, index = archives["Media"]

		read_later = later_tables.Archive.media(media, index)
		shared.refuse_standing_items(text_root, spec.item_shard, [code for code, _ in spec.rows], f"{spec.label} row")
		# The tree's own items, through its index (#4770): the store's
		# goods it lacks the items of (a tree built without the cap-110
		# items) stage here rather than being skipped.
		carried = set()
		if spec.store_tabs:
			tree = later_tables.Archive.tree(text_root)
			carried = {row[items.CODENAME] for row in tree.rows("itemdata.txt", excluding=(spec.item_shard,))
				if len(row) > items.CODENAME and row[items.SERVICE] == "1"}
		wanted = [(code, spec.store_kinds) for code in store_items(spec, read_later) if code not in carried]
		rows = select_rows(spec, shared.read_item_tables(read_later), wanted)
		codes = [row[items.CODENAME] for row in rows]
		# Identities stand above every object row of the tree, items and
		# characters alike (#3994).
		occupied = published_ids.occupied_objects(text_root, (spec.item_shard,))
		allocated = published_ids.allocate(published_ids.OBJECTS, occupied, codes, prior.get("items", {}))
		staged = []
		for row in rows:
			converted = list(row)
			converted[items.IDENTITY] = str(allocated[row[items.CODENAME]])
			converted[items.PLACEHOLDER_NAME] = items.UNUSED
			staged.append(converted)
		later_texts = [row for name in LATER_TEXT_TABLES for row in avatars.later_text_rows(read_later, name)]
		name_path = safe_target(text_root, NAME_TABLE)
		base_names = name_path.read_bytes() if name_path.exists() else (native / TEXT_ROOT / NAME_TABLE).read_bytes()
		merged_names, absent_descriptions = items.merge_texts(base_names, later_texts, staged, extra_texts)
		known = {row[1] for row in tables.table_rows(base_names) if len(row) > 1}
		added_texts = sorted({row[1] for row in tables.table_rows(merged_names) if len(row) > 1} - known)
		assets = shared.copy_asset_closure(staged, native, output, archives, worn=False)
		if extra_assets:
			assets = assets + shared.copy_resource_closure(extra_assets, native, output, archives)
		ui_path = safe_target(text_root, UI_TABLE)
		if spec.ui_symbols:
			ui_base = ui_path.read_bytes() if ui_path.exists() else (native / TEXT_ROOT / UI_TABLE).read_bytes()
			ui_text, captions = carry_captions(spec, read_later, ui_base)
		else:
			ui_text, captions = None, []
	# A previous build's later icons this pass did not copy again go.
	kept_paths = {(record["archive"], record["path"]) for record in assets}
	remove_assets(output, [record for record in prior.get("assets", [])
		if (record["archive"], record["path"]) not in kept_paths])
	staged.sort(key=lambda row: int(row[items.IDENTITY]))
	write_atomically(shard, cap110.encode_rows(staged))
	write_atomically(name_path, merged_names)
	if captions:
		write_atomically(ui_path, ui_text)
	current = manifest.read_bytes() if manifest.exists() else (native / TEXT_ROOT / "itemdata.txt").read_bytes()
	names = [row[0] for row in tables.table_rows(current) if row]
	names = [name for name in names if sro_pk2.fold_ascii(name) != spec.item_shard] + [spec.item_shard]
	write_atomically(manifest, cap110.encode_rows([[name] for name in names]))
	summary = {
		"enabled": True, "format": spec.summary_format, "portOnly": True, "source": "v1696",
		"laterArchiveHashes": identities,
		"items": {row[items.CODENAME]: int(row[items.IDENTITY]) for row in staged},
		"texts": added_texts, "captions": captions, "absentDescriptions": absent_descriptions, "assets": assets,
		"limits": list(spec.limits),
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
