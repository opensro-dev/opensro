"""
===========================================================================

temple_talisman_import.py - the Forgotten World's talismans and their book (#4898)

Native rows, not port-only: the v1.188 server's Forgotten World drops its
bosses' and treasure boxes' ITEM_TALISMAN_* members, so the items must
exist for the GOD rewards join (god_rewards.py) to name them. Off unless
SRO_CAP110_TEMPLE is "1", "on" or "true", the switch that already stages
the temple's population and joins its rewards.

The talismans are TypeID 3/3/12/5, a kind the v1.150 client never had,
so this stages their rows through the shared later-items pass
(later_items_import.py): each row is its pinned v1.696 row but its
marker-kept identity and its placeholder name cell, with the later
client's own English names, its shared description and its icon. The
v1.696 client's 32 rows are the VSRO 1.188 client's own rows (same
columns, same names, same texts); only the numeric id and the Korean name
cell differ, and neither is read here.

The same switch stages the Collection Book's own data (#4898 slice 2,
research/findings/forgotten-world-collection-book-v1188.md): the four
themes' names and descriptions and the 32 story strings from
textdata_object, the window's eight UIIT_* captions from textuisystem,
the 32 big icons and the underbar icon, and assets/data/collection-book.json
for the client's window. The book's rows are read from the same archive's
collectionbook_theme.txt and collectionbook_item.txt and must name
exactly this import's 32 talismans, themes 1..4 and slots 1..8 each once
(the server's reference-data check, section 1).

The layer runs before god_import: the rewards join reads the installed
items, so the talismans must stand in the tree when it runs, or their
four drop groups keep no member and every talisman rule waits. The
temple switch's cap-110 pairing is refused first, with god_import's own
error, before any archive is opened.

A switch off removes exactly what the marker records. The shard is this
import's own (itemdata_190005.txt, beside the mall's other port shards);
one importer owns one shard.

===========================================================================
"""
import argparse
import json
import mmap
from pathlib import Path

from cap110 import cap110_item_import as shared
from core import convert_images
from content import god_import
from vsro import import_vsro_tomb_minimap as minimap
from content import later_items_import
from content import later_tables
from content import later_world_import
from avatars import mall_avatar_import as avatars
from core import sro_pk2
from core.prepare_client_resources import safe_target, write_atomically
from core.sro_paths import PUBLIC_ROOT, build_state_path, trees_overlap
from core import build_env  # noqa: E402
from core import pin_file

FLAG = "SRO_CAP110_TEMPLE"
MARKER = ".opensro-temple-talismans.json"
# The talisman band: no other importer writes this file.
ITEM_SHARD = "itemdata_190005.txt"

# The talisman type: TID 3/3/12/5, the kind the Forgotten World drops.
TALISMAN_TYPE = ["3", "3", "12", "5"]

# The Collection Book's data (slice 2). Both tables are the v1.696
# client's own, identical in VSRO 1.188:
#   service, ThemeID, ThemeCodeName, KoreanName, NameStrID, DescStrID, CompleteNum
#   service, ItemCodeName, KoreanName, ThemeCodeName, ThemeID, SlotIndex, StoryStrID, BigIconPath
BOOK_THEME_TABLE = "collectionbook_theme.txt"
BOOK_ITEM_TABLE = "collectionbook_item.txt"
BOOK_TEXT_TABLE = "textdata_object.txt"
THEME_COLUMNS = 7
BOOK_ITEM_COLUMNS = 8
BOOK_CATALOG = "assets/data/collection-book.json"
BOOK_CATALOG_PUBLIC = "/assets/data/collection-book.json"
# The published tree uses the extraction's own layout: one PNG per .ddj.
IMAGE_PUBLIC_ROOT = "/assets/images/Media_extracted/"
PUBLISH_MARKER = "collection-book-public.json"
# The underbar (system menu) entry's icon, shipped with the underbar's
# other menu icons (finding, follow-up).
UNDERBAR_ICON = "interface/underbar/ub_new_icon_collection.ddj"
# The window's captions (textuisystem): title, theme and content labels,
# the confirm box's three strings, and the two story book pages.
UI_SYMBOLS = (
	"UIIT_PAG_COLLECTION_WINDOW",
	"UIIT_STT_COLLECTION_WINDOW_THEME",
	"UIIT_STT_COLLECTION_WINDOW_COLLECTION_CONTENT",
	"UIIT_MSG_COLLECTION_WINDOW_RECORD_CONFIRM",
	"UIIT_MSG_COLLECTION_WINDOW_RECORD_FINISH",
	"UIIT_MSG_COLLECTION_WINDOW_RECORD_ERR",
	"UIIT_PAG_COLLECTION_SCENARIO_BOOK",
	"UIIT_PAG_COLLECTION_SCENARIO_BOOK_PAGE",
)

# The 32 raw talismans, in the four themed sets of eight the drop groups
# keep (Togui, Flame, the two Shipwrecks). The v1.696 client's ids are
# 32944-32975.
ITEMS = (
	("ITEM_TALISMAN_TOGUI_RED_TEARS", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_WESTERN_SCRIPTURES", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_TOGUI_MASK", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_RED_TALISMAN", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_PUPPETS", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_KITCHEN_KNIFE", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_SPELL_PAPERS", TALISMAN_TYPE),
	("ITEM_TALISMAN_TOGUI_ELDER_STAFF", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FIRE_FLOWER", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_HORNED_CATTLE", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FLAME_OF_OBLIVION", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FLAME_PAPERS", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_HEARTHSTONE_FLAME", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_ENCHANTRESS_NECKLACE", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_HONGHAEAH_ARMOR", TALISMAN_TYPE),
	("ITEM_TALISMAN_FLAME_FIRE_DRAGON_SWORD", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_SILVER_PENDANT", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_COBALT_EMERALD", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_LOGBOOK", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_LOVE_LETTER", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_PORTRAIT_WOMAN", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_JEWELRY_BOX", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_DIAMOND_WATCHES", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_A_MERMAID_TEARS", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_BROKEN_KEY", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_LARGE_TONGS", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_PHANTOM_HALF", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_EVIL_HEART", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_REVENGEFUL_SPIRIT_BEADS", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_HOOK_HAND", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_COMMANDER_PATCH", TALISMAN_TYPE),
	("ITEM_TALISMAN_WRECK_B_SERENITY_TEARS", TALISMAN_TYPE),
)

SPEC = later_items_import.ItemsImport(
	label="Forgotten World talisman",
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=ITEMS,
	summary_format="opensro-temple-talismans-v1",
	ui_symbols=UI_SYMBOLS,
	limits=(
		"The Forgotten World's 32 talismans (#4898): dropped by the temple's bosses "
		"and treasure boxes through the GOD rewards join while SRO_CAP110_TEMPLE is on.",
		"Using a talisman registers it in the Collection Book (#4898 slice 2); the "
		"four theme-reward quests are not built yet and come with the temple's quests.",
	),
)


# ================
# read_book
#
# The book's four themes and its 32 items from the later client's own
# tables. It refuses unless the rows name exactly this import's 32
# codenames, with themes 1..4 and slots 1..8 each once and a theme that
# exists (the server's reference-data check, section 1). Returns the
# themes in ID order, the items in ITEMS order, their text keys in
# book-row order and the icons the window needs.
# ================
def read_book(source):
	themes = [row for row in source.rows(BOOK_THEME_TABLE) if len(row) >= THEME_COLUMNS and row[0] == "1"]
	if [row[1] for row in themes] != ["1", "2", "3", "4"]:
		raise ValueError(f"the Collection Book themes are not 1..4 once: {[row[1] for row in themes]}")
	by_code = {row[2]: row for row in themes}
	entries = [row for row in source.rows(BOOK_ITEM_TABLE) if len(row) >= BOOK_ITEM_COLUMNS and row[0] == "1"]
	wanted = [code for code, _ in ITEMS]
	if sorted(row[1] for row in entries) != sorted(wanted):
		raise ValueError("the Collection Book rows do not name exactly the 32 talisman codenames")
	by_name = {row[1]: row for row in entries}
	slots = {(int(row[4]), int(row[5])) for row in entries}
	if slots != {(theme, slot) for theme in range(1, 5) for slot in range(1, 9)}:
		raise ValueError("the Collection Book rows are not themes 1..4 at slots 1..8 once")
	for code in wanted:
		row = by_name[code]
		if row[3] not in by_code or int(row[4]) not in range(1, 5) or int(row[5]) not in range(1, 9):
			raise ValueError(f"Collection Book row {code} names no theme 1..4 and slot 1..8")
		if not row[6] or not row[7]:
			raise ValueError(f"Collection Book row {code} names no story or big icon")
	keys = [row[4] for row in themes] + [row[5] for row in themes] + [by_name[code][6] for code in wanted]
	icons = [("Media", shared.normalized_path(row[7])) for row in entries]
	return themes, [by_name[code] for code in wanted], keys, tuple(icons) + (("Media", UNDERBAR_ICON),)


# ================
# require_book_texts
#
# Every theme name, theme description and story string must have the
# later client's English. source is read through the later text layout
# (mall_avatar_import.later_text_rows), the one the item merge uses.
# ================
def require_book_texts(source, keys):
	texts = {row[1]: row[8] for row in avatars.later_text_rows(source, BOOK_TEXT_TABLE) if len(row) > 8}
	for key in keys:
		if not texts.get(key, "").strip():
			raise ValueError(f"the later client has no Collection Book text {key}")


# ================
# book_catalog
#
# The client's data file for the window: the themes with their keys and
# completion counts, the items with their theme, slot, story key and big
# icon, and the underbar icon. The big icons are relative to imageRoot,
# as the later client's own paths are.
# ================
def book_catalog(themes, entries):
	return {
		"format": "opensro-collection-book-v1",
		"imageRoot": "/assets/images/Media_extracted/",
		"underbarIcon": UNDERBAR_ICON,
		"themes": [
			{
				"id": int(row[1]),
				"codeName": row[2],
				"nameKey": row[4],
				"descKey": row[5],
				"completeNum": int(row[6]),
			}
			for row in themes
		],
		"items": [
			{
				"codeName": row[1],
				"themeId": int(row[4]),
				"slot": int(row[5]),
				"storyKey": row[6],
				"bigIcon": row[7].replace("\\", "/"),
			}
			for row in entries
		],
	}


# ================
# write_catalog
# ================
def write_catalog(output, themes, entries):
	target = safe_target(output, BOOK_CATALOG)
	write_atomically(target, (json.dumps(book_catalog(themes, entries), indent="\t") + "\n").encode())
	return BOOK_CATALOG


# ================
# record_catalog
#
# The marker gains the catalog's path so the off path and a rebuild own
# exactly what this import wrote.
# ================
def record_catalog(output):
	marker = output / MARKER
	summary = json.loads(marker.read_text(encoding="utf-8"))
	summary["catalog"] = BOOK_CATALOG
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# reap_catalog
#
# Drops the catalog a previous on build recorded, before the shared pass
# removes the marker itself.
# ================
def reap_catalog(output):
	marker = output / MARKER
	if not marker.exists():
		return
	prior = json.loads(marker.read_text(encoding="utf-8"))
	if prior.get("catalog"):
		safe_target(output, prior["catalog"]).unlink(missing_ok=True)


# ================
# read_archive_book
#
# The pinned v1.696 client's book tables and texts, read once before the
# item pass stages anything, so a bad book refuses without a half-written
# import. The pin is the pass's own (v1696_archive_pins.json).
# ================
def read_archive_book(v1696_root):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	with later_tables.Archive.open(root) as source:
		themes, entries, keys, icons = read_book(source)
		require_book_texts(source, keys)
	return themes, entries, keys, icons


# ================
# add_temple_talismans
#
# The item pass the Alexandria builder runs before the GOD layer: stage
# the 32 talisman rows and the Collection Book's data, or (switch off)
# reap a previous import. On, it refuses the temple switch without its
# cap-110 pairing the way the GOD layer does, before any archive is read,
# and a book that does not name the talismans refuses before staging.
# An output overlapping the native extraction refuses before the reap, so
# a mistaken path never deletes a file (the shared pass refuses it too).
# ================
def add_temple_talismans(native, output, v1696_root=None):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError(f"{SPEC.label} output must be separate from native extraction")
	if not later_items_import.flag_enabled(SPEC):
		reap_catalog(output)
		return later_items_import.add_items(SPEC, native, output, v1696_root)
	god_import.require_temple_pairing()
	themes, entries, keys, icons = read_archive_book(v1696_root)
	summary = later_items_import.add_items(
		SPEC, native, output, v1696_root, extra_texts=tuple(keys), extra_assets=icons
	)
	if summary["enabled"]:
		write_catalog(output, themes, entries)
		summary = record_catalog(output)
	return summary


# ================
# public_image
#
# One .ddj's published path: the extraction's layout with PNG.
# ================
def public_image(path):
	return IMAGE_PUBLIC_ROOT + path[:-len(".ddj")] + ".png"


# ================
# publish_collection_book
#
# The asset build's publication of the book for the client: the data file
# and the 32 big icons and underbar icon, read from the pinned v1.696
# archive and converted to the extraction's public layout. The pack step
# claims what this returns. Off never publishes (a previous build's files
# are soft-archived by the pack tail's unclaimed sweep).
# ================
def publish_collection_book(v1696_root=None):
	if not later_items_import.flag_enabled(SPEC):
		return {"enabled": False, "files": []}
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	with later_tables.Archive.open(root) as source:
		themes, entries, keys, _ = read_book(source)
		require_book_texts(source, keys)
	catalog = book_catalog(themes, entries)
	write_atomically(PUBLIC_ROOT / BOOK_CATALOG, (json.dumps(catalog, indent="\t") + "\n").encode())
	files = [BOOK_CATALOG_PUBLIC]
	paths = [UNDERBAR_ICON] + [item["bigIcon"] for item in catalog["items"]]
	with open(Path(root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
		index = {
			minimap.entry_name(entry).lower().replace("\\", "/"): entry
			for entry in sro_pk2.read_directory(data)
		}
		for path in paths:
			entry = index.get(path.lower())
			if entry is None:
				raise SystemExit(f"The pinned archive has no Collection Book image {path}.")
			target = safe_target(PUBLIC_ROOT, public_image(path).lstrip("/"))
			target.parent.mkdir(parents=True, exist_ok=True)
			convert_images.save_image_payload(minimap.ddj_payload(sro_pk2.payload(data, entry)), target, target)
			files.append(public_image(path))
	marker = build_state_path(PUBLISH_MARKER)
	write_atomically(marker, (json.dumps({"files": files}, indent="\t") + "\n").encode())
	return {"enabled": True, "files": files}


# ================
# main
#
# The asset build's entry point: publish the book's data and art for the
# client (SRO_CAP110_TEMPLE on), or do nothing (off).
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--publish", action="store_true", help="publish the client's book data and art")
	parser.add_argument("--v1696-root", default=build_env.setting(build_env.V1696_ROOT_ENV) or None)
	args = parser.parse_args()
	if not args.publish:
		parser.error("nothing to do without --publish")
	summary = publish_collection_book(args.v1696_root)
	print(f"Collection Book: {len(summary['files'])} published file(s); enabled: {summary['enabled']}")


if __name__ == "__main__":
	main()
