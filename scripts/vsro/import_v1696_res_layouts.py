"""
===========================================================================

import_v1696_res_layouts.py - publish the v1.696 interface layouts and art

This importer owns the executable-loaded .2dt layouts and their art for
the port-only v1.696 interface option (#5118). The option is off by default,
so nothing reads these assets while it is off. The executable's UTF-16LE
strings and research/findings/v1696-interface/data/assets/listing.md name
the layouts. The build runs this importer only with SRO_V1696_ROOT set.

Art has its own root because 126 v1.696 textures changed at v1.150 paths,
including interface/ifcommon/window_all.ddj. A source hash cache avoids
decoding unchanged images on subsequent builds.

===========================================================================
"""

import argparse
import fnmatch
import hashlib
import json
from pathlib import Path

from core import build_env
from core.sro_paths import PUBLIC_ROOT
from core.convert_images import save_image_payload
from vsro import res_ui_layout
from vsro.import_v1696_worldmap_guide import Archive, publish_if_changed, verify_media
from vsro.import_vsro_tomb_minimap import ddj_payload
from core import sro_pk2

# research/findings/v1696-interface/data/assets/listing.md, executable loads
# column, UTF-16LE strings in sro_client.exe, 2026-12-02.
LAYOUTS = tuple("""
arena_game_rank arena_game_result arena_game_score arena_guilduser_select arena_rule_select
arena_survival_arenainsert arena_survival_draw arena_survival_lanking arena_survival_partymatch
arena_survival_pvp arena_survival_result community_cut_ko community_note_mailbox corfim cumunity_action
cumunity_friend_ko escript_halloween_bomb event_festival event_subscription_item_wnd
event_subscription_winner_wnd frpvp guild_gp guild_intro guild_ko guild_r_ko guild_w_ko job_choice macro_1
macro_2 macro_3 macro_start mail_del_confirm_msgbox making_item making_npc_ui4_treeview making_recipe_treeview
minimap nifagreement nifattendanceevent nifautopotion_new nifcollectionitemstory nifcollectionmsgbox
nifcollectionwnd nifcos2evolution nifcos2skillremove nifcos2translatelevel nifenchantalchemymsgbox
nifenchantwnd nifequiptranslationwnd nifeventword nifexchangewnd niffatiguewnd nifgetcashitemwnd nifgiftlist
nifitem_rating_upgrade_wnd nifitempickupeffect nifitemtranslationwnd niflobbycharinfo niflobbycharmover
nifmsgboxmallstart nifmuhan_wave_selectwnd nifsafetydevice nifsafetydeviceclear nifserverevent
nifsetunionpartymode nifstallnetworkmsgbox nifsummonpartyuserwnd niftradeinventory nifundermenubar_title
nifwebitemmall_preview_msgbox nifwebitemmall_preview_shop nifwebitemmall_preview_start open_market_1_1
open_market_1_2 open_market_1_3 open_market_1_4 open_market_2 open_market_main optionwnd party_tooltip_ptinfo
pet_ui quest_re questlist questminilist reputation secondary_password silkrecievelist silksearch sro_browser
sro_browser_gw sroingameinfo sroingameinfostart stallnetwork targetmenu title_infopopup title_linkpopup
title_main ui_return ui_return_message ui_return_message_move union worldmapguide worldmapguide_renewal
""".split())

# Button faces and code-placed HUD paths from the v1.696 interface listing.
FACES = ("_focus", "_press", "_disable", "_on", "_off", "_over", "_select")  # Available button states.
TAB_OFF = "_off"  # Authored unselected tab suffix.
TAB_ON = "_on"  # Selected tab suffix.
UNDER_MENU_BAR_ART = ("interface/underbar/*.ddj",)  # Under-menu bar art.
MINIMAP_ART = ("interface/minimap/*.ddj",)  # Minimap chrome.
TARGET_WINDOW_ART = ("interface/ifcommon/window_all.ddj",)  # Target window background.
QUICK_SLOT_ART = ("interface/quick_slot/*.ddj",)  # Quick-slot art.
# Icons placed by guide and HUD code.
GUIDE_ICON_ART = (
	"icon/etc/summer_event_calendar.ddj", "icon/etc/mecro_0.ddj", "icon/etc/mail_box_black*.ddj",
	"icon/etc/itemmall_[0-2].ddj", "icon/etc/location_[12].ddj",
)
# Buff icons placed by HUD code.
BUFF_ICON_ART = (
	"icon/item/etc/mall_buff_0[1-6].ddj", "icon/item/etc/moon_buff*.ddj", "icon/etc/green_battery_buff.ddj",
	"icon/etc/red_battery_buff.ddj", "icon/etc/event_probability_up.ddj",
)
PET_ART = ("interface/pet/*.ddj",)  # Pet window art.
TITLE_ART = ("interface/title/*.ddj",)  # Title window art.
MACRO_ART = ("interface/macro/*.ddj",)  # Macro window art.
ATTENDANCE_ART = ("interface/event/summer_*.ddj",)  # Attendance digits and months (exe-formatted).
# All curated code-placed patterns.
CODE_PLACED_ART = (
	UNDER_MENU_BAR_ART + MINIMAP_ART + TARGET_WINDOW_ART + QUICK_SLOT_ART + GUIDE_ICON_ART + BUFF_ICON_ART
	+ PET_ART + TITLE_ART + MACRO_ART + ATTENDANCE_ART
)
# Version-specific image and layout publication roots.
IMAGE_ROOT = "assets/images/v1696"  # Public image root.
LAYOUT_ROOT = "assets/data/res-ui-v1696"  # Public .2dt layout root.
# Archive suffix and broad-selection exclusions; exact chrome is allowed.
DDJ_SUFFIX = ".ddj"  # Archive image suffix.
EXCLUDED_ART_PREFIXES = ("interface/worldmap/", "interface/loading")  # Excluded broad selections.
# Layout archive paths and published filename suffixes.
RES_UI_ROOT = "res_ui"  # Archive layout folder.
LAYOUT_SUFFIX = ".2dt"  # Archive layout suffix.
PNG_SUFFIX = ".png"  # Published image suffix.
JSON_SUFFIX = ".json"  # Published layout suffix.
INDEX_FILE = "index.json"  # Publication and source-hash index.
# Bump when DDJ decoding changes so existing PNGs are decoded again.
DECODER_VERSION = 1


# ================
# art_entries
#
# Exact textures bring their available faces; prefixes select matching DDJs.
# Missing names are recorded because the client names three guild tab
# textures absent from its own archive. Broad selections must not pull in
# worldmap or loading art; exact layout references may name window chrome.
# ================
def art_entries(names, textures, frames, patterns=CODE_PLACED_ART):
	names = set(names)
	wanted, missing = set(), set()
	for item in set(textures) | set(frames):
		matches = _named_art_matches(names, item)
		if not matches:
			missing.add(item)
		wanted.update(matches)
		if item in textures and item.endswith(DDJ_SUFFIX) and item in names:
			wanted.update(_available_faces(item, names))
	for pattern in patterns:
		matches = _pattern_matches(names, pattern)
		if not matches:
			raise SystemExit(f"Media.pk2 has no art matching {pattern}")
		_refuse_excluded_art(matches)
		wanted.update(matches)
	return sorted(wanted), sorted(missing)


# ================
# _available_faces
#
# Return only the button faces actually present in the archive.
# ================
def _available_faces(item, names):
	stem = item[:-len(DDJ_SUFFIX)]
	stems = {stem}
	# Port-only, not native (v1.696 interface, #5118): publish both authored tab states.
	if stem.endswith(TAB_OFF):
		sibling = stem[:-len(TAB_OFF)] + TAB_ON
	elif stem.endswith(TAB_ON):
		sibling = stem[:-len(TAB_ON)] + TAB_OFF
	else:
		sibling = ""
	if sibling and sibling + DDJ_SUFFIX in names:
		stems.add(sibling)
	return {candidate for base in stems for candidate in (base + DDJ_SUFFIX,)
		+ tuple(base + face + DDJ_SUFFIX for face in FACES) if candidate in names}


# ================
# _pattern_matches
#
# Match a curated HUD pattern against archive DDJs.
# ================
def _pattern_matches(names, pattern):
	return {name for name in names if name.endswith(DDJ_SUFFIX) and fnmatch.fnmatchcase(name, pattern)}


# ================
# _refuse_excluded_art
#
# Broad selections cannot import worldmap or loading art.
# ================
def _refuse_excluded_art(matches):
	if any(name.startswith(EXCLUDED_ART_PREFIXES) for name in matches):
		raise SystemExit("Interface art selection includes worldmap or loading art")


# ================
# _named_art_matches
#
# Exact DDJs are allowed everywhere; prefixes must pass the broad-selection rule.
# ================
def _named_art_matches(names, item):
	if item.endswith(DDJ_SUFFIX):
		return {item} & names
	matches = {name for name in names if name.startswith(item) and name.endswith(DDJ_SUFFIX)}
	_refuse_excluded_art(matches)
	return matches


# ================
# public_image
#
# Place the archive path in the version-specific PNG tree.
# ================
def public_image(entry):
	return f"/{IMAGE_ROOT}/{entry[:-len(DDJ_SUFFIX)]}{PNG_SUFFIX}"


# ================
# decode_image
#
# Keep the existing PNG and its mtime when decoding yields identical bytes.
# ================
def decode_image(data, target):
	payload = ddj_payload(data)
	publish_if_changed(target, lambda staged: save_image_payload(payload, staged, staged))


# ================
# publish_art
#
# Hash raw DDJs with a decoder version and skip decoding when the cached
# value and PNG match. Bumping the version invalidates old decoded images.
# Decoding is injectable so cache behavior can be checked without image tools.
# ================
def publish_art(read_entry, entries, cache, decode=decode_image, public_root=None):
	root = PUBLIC_ROOT if public_root is None else public_root
	published, sources, decoded = [], {}, 0
	for entry in sorted(entries):
		path = public_image(entry)
		target = root / path.lstrip("/")
		data = bytes(read_entry(entry))
		digest = f"{DECODER_VERSION}:{hashlib.sha256(data).hexdigest()}"
		if not target.is_file() or cache.get(path) != digest:
			decode(data, target)
			decoded += 1
		published.append(path)
		sources[path] = digest
	return published, sources, decoded


# ================
# write_json
#
# Preserve the file and its mtime when its serialized content is unchanged.
# ================
def write_json(target, value):
	text = json.dumps(value, ensure_ascii=False, indent="\t") + "\n"
	if not target.is_file() or target.read_text(encoding="utf-8") != text:
		target.parent.mkdir(parents=True, exist_ok=True)
		target.write_text(text, encoding="utf-8")


# ================
# read_layouts
#
# Read every executable-loaded layout, keeping misplaced controls via v2.
# ================
def read_layouts(archive):
	return [
		res_ui_layout.read_layout(
			name, bytes(archive.read(f"{RES_UI_ROOT}/{name}{LAYOUT_SUFFIX}")),
			version=res_ui_layout.LAYOUT_VERSION, lenient=True,
		)
		for name in LAYOUTS
	]


# ================
# main
#
# Verify the archive and publish the layouts, art and source-hash index.
# ================
def main(argv=None):
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--v1696-root", default=build_env.setting(build_env.V1696_ROOT_ENV))
	args = parser.parse_args(argv)
	if not args.v1696_root:
		raise SystemExit("Pass --v1696-root or set SRO_V1696_ROOT")
	media = verify_media(args.v1696_root)
	data = sro_pk2.map_archive(Path(media))
	archive = Archive(data)
	layouts = read_layouts(archive)
	textures, frames = set(), set()
	for layout in layouts:
		named, framed = res_ui_layout.layout_art(layout)
		textures.update(named)
		frames.update(framed)
	entries, missing = art_entries(archive.index, textures, frames)
	index_path = PUBLIC_ROOT / LAYOUT_ROOT / INDEX_FILE
	cache = (
		json.loads(index_path.read_text(encoding="utf-8")).get("sources", {}) if index_path.is_file() else {}
	)
	images, sources, decoded = publish_art(archive.read, entries, cache)
	paths = []
	for layout in layouts:
		path = f"/{LAYOUT_ROOT}/{layout['name']}{JSON_SUFFIX}"
		write_json(PUBLIC_ROOT / path.lstrip("/"), layout)
		paths.append(path)
	write_json(index_path, {
		"layouts": list(LAYOUTS), "published": sorted(paths) + images, "missing": missing, "sources": sources,
	})
	print(
		f"v1.696 interface layouts: {len(layouts)} layout(s), {len(images)} image(s) "
		f"({decoded} decoded), {len(missing)} missing"
	)
