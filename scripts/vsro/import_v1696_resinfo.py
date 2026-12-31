"""
===========================================================================

import_v1696_resinfo.py - stage v1.696 CIF layouts and publish their assets

This importer stages the changed resinfo layouts and publishes their art
and English text for the port-only v1.696 interface option (#5118), off by
default; nothing reads these assets while it is off. The layouts were selected
by comparing v1.696 Media.pk2 resinfo files with the v1.150 extraction on
2026-12-02. The build runs this importer only with SRO_V1696_ROOT set.

The Node build preprocesses the raw layouts with the archive's defines.
Where art lands, its twins with v1.150, the decode cache and pruning are
v1696_interface_art.py's (#5148). This step runs after the .2dt step, so
it prunes the image root down to what both steps publish now; the .2dt
layouts' text keys come from that step's own reader (read_layouts).

===========================================================================
"""
import argparse
import json
from pathlib import Path

from core import build_env, sro_pk2
from core.sro_paths import PUBLIC_ROOT
from vsro import v1696_interface_art as art
from vsro.import_v1696_res_layouts import INDEX_FILE, LAYOUT_ROOT, read_layouts
from vsro.v1696_media import Archive, english_text, verify_media

# Files with controls differing from or absent in the v1.150 extraction,
# byte-compared 2026-12-02; data tables and backups are excluded.
RESINFO_LAYOUTS = tuple("""
ginterface ifalchemybox ifalchemyprocess ifalchemyreinforce ifapprenticeship ifapprenticeshipslot
ifcameradatamainwnd ifcameradatawnd ifchatviewer ifcos ifcosinfo ifcosinventory ifcospickupsetup
ifcospickupsetupslot ifcossetup ifequipment ifequipskillslotwnd ifeventfestival ifeventgate ifexchange
ifextquickslot ifextquickslotoption ifextquickslotsecond iffortressbusiness iffortressmakeitemwnd iffortressmap
iffortresswarapplywnd ifgameguide ifgameoptionslot ifghacha ifghachaselectwnd ifgngwcrank ifguildnotifywrite
ifguildpointup ifitemmallconfirmslot ifitemmallshop ifitemmallusepoint ifjobalias ifmainpopup ifmessagebox
ifnewitemmall ifnewitemmallconfirmbuy ifnewitemmallconfirmslot ifnewitemmallmessagebox ifnewitemmallmyinfo
ifnewitemmallshopitemslot ifnewitemmallshopmainslot ifnewitemmallshopslot ifnewitemmallshopsubslot
ifnewitemslotpopupwnd ifparty ifpartyjoinprogress ifpartymatchreqjoin ifpartyslot ifpetminiinfo
ifplayerinfo_trijob2 ifplayerminiinfo ifquestinfoslot ifquestreward ifquickstatehalfwnd ifquickstatewnd
ifsecretroom ifstallnetwork iftargetwindow iftaxmanagement iftimedrivenwnd iftimerwnd iftradeinfo
iftradeinfoquotationslot iftw_commonenemy iftw_jobplayer iftw_jobplayer_trijob2 iftw_player iftw_specialmob
ifwholechat pscharacterselect psmission pstitle
""".split())
# Keys referenced directly by HUD and window code.
EXTRA_TEXT_KEYS = tuple("""
UIIT_STT_SKILLPOINT UIIT_STT_ADD_QUICKSLOT_LOCK UIIT_STT_TOGGLE_PARTY UIIT_STT_TOGGLE_PARTYMATCH
UIIT_STT_TOGGLE_GUILD UIIT_CTL_TC_SHORTKEY_L UIIT_STT_TC_MACHING_TITLE UIIT_STT_TOGGLE_ACTION
UIIT_STT_TOGGLE_COMMUNITY UIIT_STT_TOGGLE_QUEST UIIT_STT_TOGGLE_ENCHANT UIIT_STT_MK
UIIT_PAG_COLLECTION_WINDOW UIIT_STT_TOGGLE_TITLE UIIT_CTL_OPEN_STORE UIIT_STT_TOGGLE_AUTOPOTION UIIT_STT_TOGGLE_SYSTEM
UIIT_STT_MACROPOTION_CONTENTS UIIT_STT_SOMEONESITEM_GUILD UIIT_STT_WITH_OUT_GUILD UIIT_MSG_EXCHANGE_START
UIIT_MSG_EXCHANGE_DECEPTION_COMPARE UIIT_MSG_EXCHANGE_DECEPTION_REAFFIRM UIIT_MSG_EXCHANGE_AGREEMENT_WAIT
UIIT_STT_PARTY_INFO UIIT_STT_PARTY_JOIN_ANYONE UIIT_STT_NO_PARTY_LEADER UIIT_STT_NO_GUILD UIIT_CTL_BAN_PARTY
UIIT_CTL_LEAVE_PARTY UIIT_STT_PARTY_DISSOLVE UIIT_STT_PARTY_EXP_SHARE UIIT_STT_PARTY_EXP_SELF UIIT_STT_PARTY_ITEM_SHARE
UIIT_STT_PARTY_ITEM_SELF UIIT_CTL_PARTY_APPOINT_MASTER UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_CH
UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_EU UIIT_CTL_PARTYMATCH_PSEARCH_AUTOMATCHING UIIT_CTL_PARTYMATCH_PSEARCH_LIST_NUM
UIIT_CTL_PARTYMATCH_PSEARCH_FIND_OBJECTTRADER UIIT_CTL_PARTYMATCH_PSEARCH_FIND_OBJECTTHIEF UIIT_CTL_GUILD
UIIT_STT_TOGGLE_CONTENTS_MENU_PARTY UIIT_STT_TOGGLE_CONTENTS_MENU_PARTYMATCH UIIT_STT_TOGGLE_CONTENTS_MENU_GUILD
UIIT_STT_TOGGLE_CONTENTS_MENU_TRAININGCAMP UIIT_STT_TOGGLE_CONTENTS_MENU_ACTION UIIT_STT_TOGGLE_CONTENTS_MENU_COMMUNITY
UIIT_STT_TOGGLE_CONTENTS_MENU_QUEST UIIT_STT_TOGGLE_CONTENTS_MENU_ENCHANT UIIT_STT_TOGGLE_CONTENTS_MENU_AUTOPOTION
UIIT_PAG_EGYPT_SHRINE_REPUTATION UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION UIIT_STT_EGYPT_SHRINE_ENTRANCE_TIME
UIIT_STT_EGYPT_SHRINE_REPUTATION_PERIOD UIIT_STT_SCHEDULE UIIT_PAG_COMPANY_HENTER UIIT_PAG_COMPANY_THIEF
UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_ALL UIIT_STT_EGYPT_SHRINE_ENTRANCE_UNION_EMPTY
UIIT_STT_EGYPT_SHRINE_REPUTATION_ACQUIRE_TIME UIIT_STT_EGYPT_REPUTATION_ICON_TOOLTIP
""".split())
# Public English table and raw archive/stage paths.
TEXT_PATH = "assets/data/v1696-text/textuisystem.json"  # Published English table.
RESINFO_DIR = "resinfo"  # Archive and staging layout folder.
DEFINE_FILE = "define.txt"  # Staged preprocessor definitions.
ARCHIVE_DEFINES = "config/define.txt"  # Source definitions in Media.pk2.
TEXT_TABLE = "textuisystem.txt"  # Sharded English text source.
TEXT_SUFFIX = ".txt"  # Authored layout suffix.


# ================
# stage
#
# Copy raw layouts and defines from the verified archive for the Node parser.
# ================
def stage(archive, out):
	out = Path(out)
	(out / RESINFO_DIR).mkdir(parents=True, exist_ok=True)
	for name in RESINFO_LAYOUTS:
		data = archive.read(f"{RESINFO_DIR}/{name}{TEXT_SUFFIX}")
		(out / RESINFO_DIR / (name + TEXT_SUFFIX)).write_bytes(bytes(data))
	(out / DEFINE_FILE).write_bytes(bytes(archive.read(ARCHIVE_DEFINES)))


# ================
# select_text
#
# Combine authored and explicit keys. Missing authored keys are counted;
# curated extra keys must exist because the interface code relies on them.
# ================
def select_text(layouts, refs, table):
	keys = set(EXTRA_TEXT_KEYS) | set(refs)
	for layout in layouts:
		keys.update(filter(None, (control["textKey"] for control in layout["controls"])))
	for key in EXTRA_TEXT_KEYS:
		if key not in table:
			raise SystemExit(f"Media.pk2 text table has no {key}")
	return {key: table[key] for key in sorted(keys) if key in table}, len(keys - table.keys())


# ================
# layout_step_published
#
# What the .2dt step published this build (its index), which pruning keeps.
# ================
def layout_step_published(public_root=None):
	index = (PUBLIC_ROOT if public_root is None else public_root) / LAYOUT_ROOT / INDEX_FILE
	try:
		return json.loads(index.read_text(encoding="utf-8")).get("published", [])
	except FileNotFoundError:
		return []


# ================
# publish
#
# Publish the art Node expanded (refs["art"]) except its v1.150 twins, with
# refs["groups"] as the bases each node reaches several files through, and
# the selected English text. Returns the images, the shared stems and the
# missing art for the Node index.
# ================
def publish(archive, refs, cache):
	wanted = sorted({art.archive_key(path) for path in refs["art"]})
	missing = [path for path in wanted if not archive.has(path)]
	present = [path for path in wanted if archive.has(path)]
	groups = [
		(group["name"] and art.art_stem(group["name"]), {art.archive_key(part) for part in group["parts"]})
		for group in refs["groups"]
	]
	decode, shared = art.split_twins(archive.read, present, groups)
	images, decoded = art.publish_art(archive.read, decode, cache)
	pruned = art.prune_images(set(images) | set(layout_step_published()), cache)
	text, missing_text = select_text(
		read_layouts(archive), refs["textKeys"], english_text(archive.sharded(TEXT_TABLE)),
	)
	art.publish_json(PUBLIC_ROOT / TEXT_PATH, text)
	print(
		f"v1.696 interface resinfo art and text: {len(images)} image(s) ({decoded} decoded), "
		f"{len(shared)} shared with v1.150, {len(pruned)} pruned, {len(missing)} missing art, "
		f"{missing_text} missing text key(s), {len(text)} text key(s)"
	)
	return {"published": images, "shared": shared, "missing": missing}


# ================
# main
#
# Verify the archive, then stage layouts or publish the Node parser's refs.
# ================
def main(argv=None):
	parser = argparse.ArgumentParser(description=__doc__)
	sub = parser.add_subparsers(dest="command", required=True)
	stage_parser = sub.add_parser("stage")
	stage_parser.add_argument("--out", required=True)
	publish_parser = sub.add_parser("publish")
	publish_parser.add_argument("--refs", required=True)
	publish_parser.add_argument("--result", required=True)
	for item in (stage_parser, publish_parser):
		item.add_argument("--v1696-root", default=build_env.setting(build_env.V1696_ROOT_ENV))
	args = parser.parse_args(argv)
	if not args.v1696_root:
		raise SystemExit("Pass --v1696-root or set SRO_V1696_ROOT")
	archive = Archive(sro_pk2.map_archive(Path(verify_media(args.v1696_root))))
	if args.command == "stage":
		stage(archive, args.out)
		return
	refs = json.loads(Path(args.refs).read_text(encoding="utf-8"))
	cache = art.load_cache()
	result = publish(archive, refs, cache)
	art.save_cache(cache)
	art.publish_json(Path(args.result), result)
