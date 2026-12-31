"""
===========================================================================

import_v1696_res_layouts.py - publish the v1.696 interface layouts and art

This importer owns the executable-loaded .2dt layouts and their art for
the port-only v1.696 interface option (#5118). The option is off by default,
so nothing reads these assets while it is off. The executable's UTF-16LE
strings and research/findings/v1696-interface/data/assets/listing.md name
the layouts. The build runs this importer only with SRO_V1696_ROOT set.

Where art lands, the twins it shares with v1.150, the decode cache and
pruning are v1696_interface_art.py's (#5148); the index names the shared
stems once, for every layout of the set.

===========================================================================
"""

import argparse
import fnmatch
from pathlib import Path

from core import build_env, sro_pk2
from core.sro_paths import PUBLIC_ROOT
from vsro import res_ui_layout
from vsro import v1696_interface_art as art
from vsro.v1696_media import Archive, verify_media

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
# Job emblems placed by player mini-info code (0xb39af0).
JOB_MARK_ART = ("interface/ifcommon/com_job_hunter_icon.ddj", "interface/ifcommon/com_job_teaf_icon.ddj")
# Guild, alliance and friend rows choose the mark by country at runtime.
KINDRED_ART = ("interface/ifcommon/com_kindred_china16.ddj", "interface/ifcommon/com_kindred_europe16.ddj")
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
CRAFT_ART = ("interface/making/*.ddj",)  # Craft window bars, folder rows and list rows.
TEMPLE_GAUGE_ART = ("interface/ifcommon/com_orange_grad_gage.ddj",)  # The temple gauge's second art (slot init 0xe56505).
ATTENDANCE_ART = ("interface/event/summer_*.ddj",)  # Attendance digits and months (exe-formatted).
# All curated code-placed patterns.
CODE_PLACED_ART = (
	UNDER_MENU_BAR_ART + MINIMAP_ART + TARGET_WINDOW_ART + JOB_MARK_ART + KINDRED_ART + QUICK_SLOT_ART
	+ GUIDE_ICON_ART + BUFF_ICON_ART
	+ PET_ART + TITLE_ART + MACRO_ART + CRAFT_ART + TEMPLE_GAUGE_ART + ATTENDANCE_ART
)
LAYOUT_ROOT = "assets/data/res-ui-v1696"  # Public .2dt layout root.
# Archive suffix and broad-selection exclusions; exact chrome is allowed.
DDJ_SUFFIX = ".ddj"  # Archive image suffix.
EXCLUDED_ART_PREFIXES = ("interface/worldmap/", "interface/loading")  # Excluded broad selections.
# Layout archive paths and published filename suffixes.
RES_UI_ROOT = "res_ui"  # Archive layout folder.
LAYOUT_SUFFIX = ".2dt"  # Archive layout suffix.
JSON_SUFFIX = ".json"  # Published layout suffix.
INDEX_FILE = "index.json"  # Publication index.
# The client resolves a layout stem through v1.150's tree only below
# interface/ (res-layout.ts resLayoutImages refuses any other shared stem and
# rejects the whole index), so twins elsewhere stay published under v1.696.
SHARED_STEM_PREFIX = "interface/"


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
# interface_twin
#
# A twin the index may name: v1.150 holds the same bytes and the stem lies
# below interface/. party_tooltip_ptinfo.2dt names icon/skillmastery art
# v1.150 also ships; listing it would make the client refuse the index.
# ================
def interface_twin(entry, data):
	return entry.lower().startswith(SHARED_STEM_PREFIX) and art.is_twin(entry, data)


# ================
# publish_layouts
#
# Write each layout and the index: the layouts, what this step published,
# the art the archive lacks, and the stems the set shares with v1.150.
# ================
def publish_layouts(layouts, images, missing, shared, public_root=None):
	root = PUBLIC_ROOT if public_root is None else public_root
	paths = []
	for layout in layouts:
		path = f"/{LAYOUT_ROOT}/{layout['name']}{JSON_SUFFIX}"
		art.publish_json(root / path.lstrip("/"), layout)
		paths.append(path)
	art.publish_json(root / LAYOUT_ROOT / INDEX_FILE, {
		"layouts": list(LAYOUTS), "published": sorted(paths) + images, "missing": missing, "shared": shared,
	})


# ================
# main
#
# Verify the archive, publish the art v1.696 changed or added, then the
# layouts and their index.
# ================
def main(argv=None):
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--v1696-root", default=build_env.setting(build_env.V1696_ROOT_ENV))
	args = parser.parse_args(argv)
	if not args.v1696_root:
		raise SystemExit("Pass --v1696-root or set SRO_V1696_ROOT")
	archive = Archive(sro_pk2.map_archive(Path(verify_media(args.v1696_root))))
	layouts = read_layouts(archive)
	textures, frames = set(), set()
	for layout in layouts:
		named, framed = res_ui_layout.layout_art(layout)
		textures.update(named)
		frames.update(framed)
	entries, missing = art_entries(archive.index, textures, frames)
	decode, shared = art.split_twins(archive.read, entries, art.frame_groups(entries, frames), interface_twin)
	cache = art.load_cache()
	images, decoded = art.publish_art(archive.read, decode, cache)
	art.save_cache(cache)
	publish_layouts(layouts, images, missing, shared)
	print(
		f"v1.696 interface layouts: {len(layouts)} layout(s), {len(images)} image(s) "
		f"({decoded} decoded), {len(shared)} shared with v1.150, {len(missing)} missing"
	)
