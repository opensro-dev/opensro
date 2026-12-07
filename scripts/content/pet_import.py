"""
===========================================================================

pet_import.py - stage the later clients' pets (pickup, attack, transport and vehicle kinds)

Port-only, not native, where the source is not a later native client. The
v1.150 client already carries every pet the VSRO client has (the cap110
character import brought their COS rows with the monsters), so a pass over
an old source reports every kind as existing and adds nothing. What this
importer adds is the road for the kinds only a later source holds: the
v1.696 client's pets (a later native client, so no flag of its own) and
the v2.355 export's custom pets, read from the one pinned, optional
opensro archive the avatar pass reads (SRO_AVATARS_ZIP, opened through
avatar_archive so its sha256 pin is checked before a byte is read;
unset: no archive, the pass skips).

Selection is by codename family (the codename minus its trailing level
number): COS_P_ kinds with leveled rows are attack (growth) pets, COS_P_
kinds with one level are pickup pets, COS_T_ are transports, COS_C_ are
vehicles and trade animals. COS_GUARD_ and COS_GUILD_ rows are mercenary
and guild systems, and COS_T_FORTRESS_ rows siege weapons: not pets, and
never candidates. Fellow kinds
(COS_F_) ride the attack-pet lane (#3328, inference recorded there):
the persistent summoner admits them by their rows' own band and they
fight with their native per-level rows, like every summonable kind
without a petdesign entry. v1.696's Fellow pets (COS_PET2_) arrive as
one level-1 row per kind; pet_fellows gives each its 140 growth rows
and a growth scroll first, so they are attack kinds here (#4788). A
kind of any other prefix is deferred
and reported, never half imported: its rows wait for a lane.

A chosen kind brings its characterdata rows, the summon scrolls whose
itemdata column 119 names it, the name text for both, and the skilldata
rows its DefaultSkillIDs name (so an attack or fellow pet can fight the
moment it is summoned). A Fellow kind also brings its characterinfo
row, the saddle model its characterdata names (column 55) written as
the row's ride model, so the kind can be ridden behind the server's
switch (#4796). The pet's model (.bsr, characterdata column 52)
must exist in the later archives or the native tree, or the kind is
skipped and reported; the mesh, material and animation closure below
the .bsr is the character model builder's, as it is for every imported
monster. What an import does not bring is the expansion's trained-skill
tree: companion/petdesign.json is the owner's single source for those
rules, so the report names, per added attack kind, the design entry and
pet skill rows a follow-up still owes. No retail table is committed to
Git; rows land in the variant staging tree beside the avatar shards.

Rows keep their later-client identity when it is free in the native
tables and the character data; the few that clash take a fresh one above
every known identity, remembered in the marker so a rebuild never moves
a pet. Each source owns one character shard, one item shard and one
marker, so a source's off path removes only its own rows.

Two passes close what no source fills (owner 2026-11-28: every pet is in
the game). The VSRO pass also lists the native kinds whose scroll no
package sells (native_scrolls), on their lane's tab. A fourth source,
INFERRED_SOURCE, runs pet_inference.py's rows for the COS models every
client ships without a row (gorilla, frilled lizard, the fourth dragon
horse tier) through the same selection, after every real source.

===========================================================================
"""
import argparse
import collections
import json
import mmap
from pathlib import Path

from content import alexandria_npcs as characters
from avatars import avatar_archive
from cap110 import cap110_monsters
from cap110 import cap110_item_import as shared
from cap110 import cap110_skill_effects as effects
from cap110 import cap110_items as items
from vsro import import_vsro_alexandria as tables
from core import published_ids
from content import later_world_import
from avatars import mall_avatar_import as mall_authoring
from content import mall_tables as mall
from content import pet_fellows
from content import pet_inference
from content import pet_rows
from core import skilldata_enc as skill_tables
from core import pin_file
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core import sro_pk2
from content import later_tables
from core.sro_paths import AVATARS_ARCHIVE_PINS, GAME_ARCHIVE_ROOT, REPO_ROOT, V1696_ARCHIVE_PINS, checkout_state_path
from core import build_env

FLAG = "SRO_PETS"
# The one pinned archive the avatar pass reads (#3254): the v2.355
# export's pets ride the same zip and the same sha256 pin, so the build
# has one optional supply chain, not two.
AVATARS_PIN_FILE = AVATARS_ARCHIVE_PINS
V1696_PIN_FILE = V1696_ARCHIVE_PINS
FOLDERS = shared.FOLDERS
# Where a row's icon column points (Media icon/).
ICON_FOLDER = "Media/icon"
# Where a character row's model column points (Data res/), and the
# model files' extension.
MODEL_FOLDER = "Data/res"
MODEL_SUFFIX = ".bsr"
# The archives an archive source's resources join the variant from.
RESOURCE_ARCHIVES = ("Data", "Particles")
# The indexes the shards are listed in, and the name table.
CHARACTER_INDEX = "characterdata.txt"
ITEM_INDEX = "itemdata.txt"
SKILL_INDEX = "skilldata.txt"
NAME_TABLE = "textdataname.txt"

# Character row columns (the layout scripts/cap110/cap110_monsters.py reads):
# Item row column 119 is the associated character codename (the server's
# itemrefs.go reads the same column): a summon scroll names its pet there.

# One shard triple and one marker per source, in import order: a kind is
# imported once, from the earliest source that holds it. Skill shards sit
# on the same band as the character/item shards (nasrun already owns
# skilldata_130000, so the VSRO pet pass writes skilldata_131000).
VSRO_SOURCE = {"name": "vsro", "char_shard": "characterdata_130000.txt", "item_shard": "itemdata_130000.txt",
	"skill_shard": "skilldata_131000.txt", "report": ".opensro-pets.json", "pins": None}
V1696_SOURCE = {"name": "v1696", "char_shard": "characterdata_140000.txt", "item_shard": "itemdata_140000.txt",
	"skill_shard": "skilldata_140000.txt", "report": ".opensro-pets-v1696.json", "pins": V1696_PIN_FILE,
	"fellows": True}
ARCHIVE_SOURCE = {"name": "archive", "char_shard": "characterdata_150000.txt", "item_shard": "itemdata_150000.txt",
	"skill_shard": "skilldata_150000.txt", "report": ".opensro-pets-archive.json", "pins": AVATARS_PIN_FILE}
# The kinds no source has a row for (pet_inference.py), inferred from the
# VSRO client's template rows and run as the last source, so a kind any
# real source carries always wins.
INFERRED_SOURCE = {"name": "inferred", "char_shard": "characterdata_340000.txt", "item_shard": "itemdata_340000.txt",
	"skill_shard": "skilldata_340000.txt", "report": ".opensro-pets-inferred.json", "pins": None, "infer": True}
SOURCES = (VSRO_SOURCE, V1696_SOURCE, ARCHIVE_SOURCE, INFERRED_SOURCE)

# Name keys a later source spells with a typo and ships no text under,
# each mapped to the key whose row is its title. v1.696 names its Dark
# Griffin event scroll SN_ITEM_PET2_SCROLL_ASS__GRYPHON_A; every other event
# scroll shares its twin's key, here SN_ITEM_PET2_SCROLL_ASS_GRYPHON_A.
# Its description key carries the same doubled underscore (#4859), so
# the _TT_DESC pair stands here too. Inferred: the doubled underscore
# is a source typo. The table names each typo, so a new one still stops
# the title check instead of being healed.
NAME_KEY_TYPOS = {
	"SN_ITEM_PET2_SCROLL_ASS__GRYPHON_A": "SN_ITEM_PET2_SCROLL_ASS_GRYPHON_A",
	"SN_ITEM_PET2_SCROLL_ASS__GRYPHON_A_TT_DESC": "SN_ITEM_PET2_SCROLL_ASS_GRYPHON_A_TT_DESC",
}
# The mercenary and guild rows are no pet kinds at all: no source stages
# them, so no build ever publishes their rows.
EXCLUDED_PREFIXES = ("COS_GUARD_", "COS_GUILD_")
# The catapult and the battering ram (COS_T_FORTRESS_*) are fortress-war
# weapons that strike only gates and towers, not transports; the native
# mall never sells their scrolls (#5211, pet_inference's siege note).
# Their rows publish with every other staged kind, so a copy already in
# a player's bag resolves (#5916); with no lane to run them and no mall
# tab to list them, they sell nowhere.
FORTRESS_PREFIX = "COS_T_FORTRESS_"
# The kind the fortress siege engines stage as: staged like a lane kind,
# and neither a server lane (LANE_KINDS) nor a mall tab (MALL_TAB).
FORTRESS_KIND = "fortress"
# A developer's test row (v1.696 COS_T_BEHEMOTH_TEST: no scroll, a copy
# of the Behemoth) is no kind at all (mall_avatar_import's _TEST rule).
EXCLUDED_SUFFIXES = ("_TEST",)
# The Item Mall tab each lane's summon scrolls list on: v1.150's own pet
# tabs (refshoptab). Fellows fight like attack pets and share their tab.
# Owner 2026-11-27: every new pet sells, native or not.
MALL_TAB = {
	"pickup": "MALL_PET_B_SILK", "attack": "MALL_PET_A_GROWTH", "fellow": "MALL_PET_A_GROWTH",
	"transport": "MALL_PET_D_CART", "vehicle": "MALL_PET_C_VEHICLE",
}
# Event copies are rewards, not goods: their scrolls never list.
# Kinds the server's COS lanes already run (the summoning, pickup, growth,
# transport, riding and fellow lanes); anything else defers until its
# lane exists. Fellows need no petdesign entry: they run their native
# rows, and the report's design-entry need stays attack-only.
LANE_KINDS = ("pickup", "attack", "transport", "vehicle", "fellow")
# A skilldata row's identity and codename columns.
SKILL_ID, SKILL_CODE = 1, 3
# A characterinfo row's ride-model cell (the second BSR a ride
# presents; characterInfo column 4, cap110_skill_effects joins rows).
RIDE_MODEL_COLUMN = 4
# A skilldata row's icon (Media icon/), the skill bar's and the pet
# window's picture.
SKILL_ICON = 61
# A later name-text row in the VSRO layout the name merge reads: the
# later cell each of its cells takes (None leaves it empty), the
# narrowest later row read, and a row's cells after its service and key.
NAME_TEXT_CELLS = (0, 1, 2, None, None, 5, 4, 7, 8, 9, None)
NAME_TEXT_WIDTH = 10
NAME_TEXT_AFTER_KEY = 2
# The markers' JSON indent, for a reader comparing two runs.
MARKER_INDENT = 2


# ================
# enabled
#
# The import as a whole defaults on like the mall avatars: an unset or
# empty value is on, only an explicit off value turns it off. An
# unreadable value is refused rather than guessed. The archive source
# has its own gate (build_env.AVATARS_ZIP_ENV names the pinned archive; unset imports
# nothing). Gate names, confirmed against #3262 for #3328: there is no
# SRO_PETS_ARCHIVE; the archive source rides the shared pinned zip
# (SRO_AVATARS_ZIP) under this same SRO_PETS switch.
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# kind_of
#
# The lane a kind (pet_rows.family_of) runs on, from its prefix and the
# family's shape.
# ================
def kind_of(family, rows):
	if family.startswith(EXCLUDED_PREFIXES) or family.endswith(EXCLUDED_SUFFIXES):
		return "excluded"
	if family.startswith(FORTRESS_PREFIX):
		return FORTRESS_KIND
	if family.startswith("COS_P_"):
		levels = {row[characters.LEVEL_COLUMN] for row in rows if len(row) > characters.LEVEL_COLUMN}
		return "attack" if len(levels) > 1 else "pickup"
	if family.startswith("COS_T_"):
		return "transport"
	if family.startswith("COS_C_"):
		return "vehicle"
	if family.startswith("COS_F_"):
		return "fellow"
	# A v1.696 Fellow runs on the growth lane once pet_fellows gave it
	# its level rows; a single row (an evolution summon) waits.
	if pet_rows.is_fellow(family):
		levels = {row[characters.LEVEL_COLUMN] for row in rows if len(row) > characters.LEVEL_COLUMN}
		return "attack" if len(levels) > 1 else "unknown"
	# Anything else waits for its lane (the banner's rule): a prefix
	# this map does not name is deferred, never fellow by default.
	return "unknown"


# ================
# select_pets
#
# later_chars / later_items are full row lists from one later source;
# earlier_codes are the row codenames an earlier source imported.
# missing(family, rows) names absent resources. Scrolls are the later
# item rows whose associated-character column names the family (or one
# of its rows); a Premium Mall twin is never one (pet_rows, owner
# 2026-11-25), so a kind only a twin summons cannot be obtained either.
# A kind without a scroll cannot be obtained and is skipped.
# Returns (char_rows, item_rows, report) with identities applied and the
# character rows in the v1.150 layout (alexandria_npcs.convert_character,
# the one owner of the 104 -> 120 column map). The item rows need no map:
# itemdata is 160 columns in every client.
# ================
def select_pets(native_chars, native_items, earlier_codes, later_chars, later_items, previous=None, missing=lambda family, rows: [], reserved_ids=(),
		pinned=None):
	native_codes = {row[characters.CODENAME_COLUMN] for row in native_chars if len(row) > characters.CODENAME_COLUMN}
	taken_ids = {int(row[characters.ID_COLUMN]) for row in native_chars if len(row) > characters.ID_COLUMN and row[characters.ID_COLUMN].isdigit()}
	taken_ids |= {int(row[items.IDENTITY]) for row in native_items if len(row) > items.IDENTITY and row[items.IDENTITY].isdigit()}
	# Identities other importers already placed in the staging tree are
	# taken too: character and item rows share one built identity space,
	# so a source id that is free in the native tables may still be used.
	taken_ids |= {int(value) for value in reserved_ids}
	previous = previous or {}
	families = collections.defaultdict(list)
	for row in later_chars:
		if len(row) > characters.CODENAME_COLUMN and row[characters.CODENAME_COLUMN].startswith("COS_"):
			families[pet_rows.family_of(row[characters.CODENAME_COLUMN])].append(row)
	scrolls = collections.defaultdict(list)
	for row in later_items:
		if len(row) > items.SUMMONED_CHARACTER and row[items.SERVICE] == later_tables.SERVICE_ON and row[items.SUMMONED_CHARACTER].strip() \
				and not pet_rows.is_premium_scroll(row[items.CODENAME]):
			scrolls[row[items.SUMMONED_CHARACTER].strip()].append(row)
	chosen, existing, deferred, skipped = [], [], [], []
	for family in sorted(families):
		rows = sorted(families[family], key=lambda row: int(row[characters.ID_COLUMN]) if row[characters.ID_COLUMN].isdigit() else 0)
		kind = kind_of(family, rows)
		if kind == "excluded":
			continue
		fresh_rows = [row for row in rows if row[characters.CODENAME_COLUMN] not in native_codes and row[characters.CODENAME_COLUMN] not in earlier_codes]
		if not fresh_rows:
			existing.append(family)
			continue
		# A fortress kind is chosen though no lane runs it: its rows
		# publish (a bag copy resolves); only the mall listing is
		# refused, through its tab-less kind (#5916).
		if kind not in LANE_KINDS and kind != FORTRESS_KIND:
			deferred.append({"family": family, "kind": kind, "reason": "no server lane yet"})
			continue
		codes = {row[characters.CODENAME_COLUMN] for row in rows}
		linked = [row for code, linked_rows in scrolls.items() if code == family or code in codes for row in linked_rows]
		absent = list(missing(family, fresh_rows))
		if not linked:
			absent.append("summon scroll")
		if absent:
			skipped.append({"family": family, "kind": kind, "missing": absent})
			continue
		chosen.append((family, kind, fresh_rows, linked))
	# Identities: a released one first (pinned, published_ids.overlay:
	# every other released object id stays taken), else a retained one,
	# else the later one when free, else a fresh one above every known
	# identity. Character and item rows share one identity space in the
	# built data.
	if pinned:
		staged = [row[characters.CODENAME_COLUMN] for _, _, rows, _ in chosen for row in rows]
		staged += [row[items.CODENAME] for _, _, _, linked in chosen for row in linked]
		held, previous = published_ids.overlay(pinned, staged, taken_ids, previous)
		taken_ids = published_ids.Taken(taken_ids, held)
	targets = {}

	def claim(code, source_id):
		retained = previous.get(code)
		if retained is not None and retained not in taken_ids:
			targets[code] = retained
		elif source_id not in taken_ids:
			targets[code] = source_id
		else:
			fresh = published_ids.top(taken_ids) + 1
			while fresh in taken_ids:
				fresh += 1
			targets[code] = fresh
		taken_ids.add(targets[code])

	char_rows, id_map, report_kinds = [], {}, []
	for family, kind, rows, linked in chosen:
		levels = sorted({int(row[characters.LEVEL_COLUMN]) for row in rows if len(row) > characters.LEVEL_COLUMN and row[characters.LEVEL_COLUMN].isdigit()})
		for row in rows:
			claim(row[characters.CODENAME_COLUMN], int(row[characters.ID_COLUMN]))
			# The later clients' characterdata is 104 columns (VSRO and v1.696
			# alike) and v1.150's is 120; the server and client read the v1.150
			# layout, so a row joins in it. Copied as-is, a pet row had no column
			# 109 and the NPC manifest wrote its material kind as null, which the
			# client refuses ("Invalid monster material kind").
			converted = characters.convert_character(row)
			id_map[row[characters.CODENAME_COLUMN]] = {"source": int(row[characters.ID_COLUMN]), "target": targets[row[characters.CODENAME_COLUMN]]}
			converted[characters.ID_COLUMN] = str(targets[row[characters.CODENAME_COLUMN]])
			char_rows.append(converted)
		needs = ["petdesign entry"]
		if kind == "attack":
			needs.append("pet skill rows")
		if kind == "fellow":
			needs = []  # native rows only; the expansion design is attack-pet only
		report_kinds.append({
			"family": family, "kind": kind, "rows": len(rows),
			"levels": [levels[0], levels[-1]] if len(levels) > 1 else levels,
			"scrolls": sorted({row[items.CODENAME] for row in linked}), "needs": needs})
	item_rows = []
	for family, kind, rows, linked in chosen:
		for row in linked:
			claim(row[items.CODENAME], int(row[items.IDENTITY]))
			converted = list(row)
			id_map[row[items.CODENAME]] = {"source": int(row[items.IDENTITY]), "target": targets[row[items.CODENAME]]}
			converted[items.IDENTITY] = str(targets[row[items.CODENAME]])
			item_rows.append(converted)
	report = {"added": report_kinds, "existing": existing, "deferred": deferred, "skipped": skipped, "idMap": id_map}
	return char_rows, item_rows, report


# ================
# later table readers
#
# Every source's tables come off a Media (bytes, index) pair: a pk2
# source mmaps its client archive, the pinned archive's Media comes
# from avatar_archive. Both return (character rows, item rows, object
# text table) with shards resolved by their owner,
# later_tables.Archive.
# ================
def later_tables_from_media(media, index, object_text_required=True):
	read = later_tables.Archive.media(media, index)

	# A client Media always carries the object text, so a pk2 read stops
	# without it; the pinned archive may carry pet rows without it, and a
	# kind whose name never arrived is reported, never fatal. v1.696's
	# textdata_object.txt is a shard index, not the table: read through
	# later_object_text, which follows it (and reads a flat VSRO table as
	# itself). Read raw, every v1.696 pet's name went missing and the
	# asset build refused the release (21 item titles, 2026-11-15).
	if object_text_required or read.has("textdata_object.txt"):
		object_text = b"\xff\xfe" + later_world_import.later_object_text(read).encode("utf-16-le")
	else:
		object_text = b""
	return (read.rows("characterdata.txt"),
		read.rows("itemdata.txt"),
		object_text)


def later_tables_from_pk2(root):
	with open(Path(root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		return later_tables_from_media(media, tables.archive_index(media))


# ================
# native_tables
#
# The character and item rows of a tree's indexes (the native client's,
# for selection), less exclude_shards.
# ================
def native_tables(tree, exclude_shards=()):
	read = later_tables.Archive.game(tree)
	return (read.rows("characterdata.txt", excluding=exclude_shards),
		read.rows("itemdata.txt", excluding=exclude_shards))


# ================
# stage_pet_skills
#
# The DefaultSkillIDs on the staged character rows (native columns
# 89..98): pull those skilldata rows from the later client, merge them
# onto skill_shard the way later_world_import.stage_kinds does, and
# remap the character columns through the identity map. An empty need
# drops the shard so a rebuild that stages no fighters leaves no
# orphan skill file. client_skills are the later client's skilldata
# rows (skilldata_enc.client_skill_rows), read once by the caller.
# Returns (char_rows, skill code->id map).
# ================
def stage_pet_skills(client_skills, variant, skill_shard, char_rows, previous_skills=None):
	needed = {
		int(value) for row in char_rows for value in row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END]
		if len(row) >= characters.NATIVE_DEFAULT_SKILL_END and value.isdigit() and int(value)
	}
	if not needed:
		variant_tables.remove_shard(variant, SKILL_INDEX, skill_shard)
		return char_rows, {}, []
	native_skills = cap110_monsters.tree_skills(variant, skill_shard)
	client_skills = [row for row in client_skills if len(row) > SKILL_CODE and row[SKILL_ID].isdigit()]
	added, skill_map = cap110_monsters.merge_skills(native_skills, client_skills, needed, previous_skills or {})
	for row in char_rows:
		row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END] = [
			str(skill_map[int(value)]) if value.isdigit() and int(value) else "0"
			for value in row[characters.NATIVE_DEFAULT_SKILL_AT:characters.NATIVE_DEFAULT_SKILL_END]
		]
	variant.write(variant_tables.text_path(skill_shard), cap110_monsters.encode_rows(added))
	variant_tables.list_shard_last(variant, SKILL_INDEX, skill_shard)
	return char_rows, {row[SKILL_CODE]: int(row[SKILL_ID]) for row in added}, added


# ================
# fellow_ride_rows
#
# The characterinfo rows the staged Fellow kinds ride with: the later
# client's own row for the kind (its profile and size), its ride cell
# naming the saddle BSR the kind's rows carry (characterdata column
# 55), one row per level codename so every per-codename record the
# server and the client keep resolves. A kind the later client holds
# no characterinfo row for, or whose rows name no saddle, keeps the
# fallback profile and no ride. Returns {codename: row} for
# cap110_skill_effects.join_characterinfo.
# ================
def fellow_ride_rows(char_rows, later_info):
	rides = {}
	for row in char_rows:
		code = row[characters.CODENAME_COLUMN]
		if not pet_rows.is_fellow(code) or pet_rows.is_evolution(code):
			continue
		base = later_info.get(pet_rows.family_of(code)) or later_info.get(row[characters.FIRST_FORM_COLUMN])
		saddle = row[characters.SADDLE_MODEL_COLUMN].strip() if len(row) > characters.SADDLE_MODEL_COLUMN else ""
		if base is None or not saddle:
			continue
		ride = list(base)
		ride[0] = code
		ride[RIDE_MODEL_COLUMN] = "res\\" + saddle.replace("/", "\\")
		rides[code] = ride
	return rides


def read_marker(output, source):
	path = Path(output) / source["report"]
	if not path.exists():
		return {}
	try:
		return json.loads(path.read_text(encoding="utf-8"))
	except (OSError, ValueError):
		return {}


def _encode(rows):
	return b"\xff\xfe" + ("\r\n".join("\t".join(row) for row in rows) + "\r\n").encode("utf-16-le")


# ================
# remove_import
#
# A source's off path: its shards leave the indexes and the variant, and
# its marker goes, leaving every other source's rows untouched.
# ================
def remove_import(variant, source):
	marker = read_marker(variant.root, source)
	mall.strip_mall(variant, set(marker.get("mall", {}).get("packages", [])))
	variant_tables.remove_shard(variant, CHARACTER_INDEX, source["char_shard"])
	variant_tables.remove_shard(variant, ITEM_INDEX, source["item_shard"])
	variant_tables.remove_shard(variant, SKILL_INDEX, source["skill_shard"])
	codes = set(marker.get("characterInfo", []))
	if codes and variant.laid_file(effects.effect_table()) is not None:
		text = effects.drop_characterinfo_rows(tables.decode_table(variant.read(effects.effect_table())), codes)
		variant.write(effects.effect_table(), effects.UTF16_MARK + text.encode("utf-16-le"))
	_remove_icons(variant, marker)
	(variant.root / source["report"]).unlink(missing_ok=True)


# ================
# icon_path
#
# The game path of a row's icon (column 54, relative to Media icon/).
# ================
def icon_path(name):
	return f"{ICON_FOLDER}/{name}"


# ================
# _remove_icons
#
# The icons a previous pass copied (its marker's "icons"), gone with it.
# Only files this importer wrote are named there; native icons never are.
# ================
def _remove_icons(variant, marker):
	for name in marker.get("icons", []):
		if variant.laid_file(icon_path(name)) is not None:
			variant.remove(icon_path(name))


# ================
# _copy_icons
#
# The icons of the added kinds and their scrolls (column 54, relative to
# Media icon/): a pet's portrait and its scroll's inventory picture. The
# later archive is the only source of a kind v1.150 lacks, and the row
# import alone left the item with no picture at all (the snowman scroll's
# "no image"). An icon the native tree has is never copied; one neither
# holds is reported. A rebuild first removes what the last pass copied.
# ================
def _copy_icons(root, variant, names, report):
	with open(Path(root) / "Media.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as media:
		index = tables.archive_index(media)

		def later_icon(name):
			entry = index.get("icon/" + name)
			return None if entry is None else sro_pk2.payload(media, entry)

		copy_icon_files(variant, names, report, later_icon)


# ================
# row_icons
#
# The icons rows name at one column, relative to Media icon/: column 54
# of a character or item row, SKILL_ICON of a skill row. The Fellows'
# innate skills (pet2/skill/*) are later-only pictures as much as their
# portraits are; copying only the item and character icons left all of
# them at icon_default (#5535).
# ================
def row_icons(rows, column):
	return [
		shared.normalized_path(row[column]) for row in rows
		if len(row) > column and row[column] not in ("", items.UNUSED)
	]


# ================
# copy_icon_files
#
# _copy_icons' rule over any later source: names are the wanted icons
# (row_icons), later_icon(name) answers the bytes of Media icon/<name>,
# or None. report's "_prior" is the previous
# marker, whose copies go first; report gains "icons" (what was copied)
# and, when some icon exists nowhere, "missingIcons".
# ================
def copy_icon_files(variant, names, report, later_icon):
	_remove_icons(variant, report.pop("_prior", {}))
	wanted = sorted(set(names))
	copied, absent = [], []
	for name in wanted:
		if variant.native.exists(icon_path(name)):
			continue
		raw = later_icon(name)
		if raw is None:
			absent.append(name)
			continue
		variant.write(icon_path(name), raw)
		copied.append(name)
	report["icons"] = copied
	if absent:
		report["missingIcons"] = absent


# ================
# _merge_name_text
#
# Name text for the imported kinds: rows the later object table carries
# under the kinds' name keys, appended to the variant's name table where
# it lacks them. The scrolls' description keys merge in the
# same pass (#4859): a tooltip names its scroll through the name row
# and describes it through the _TT_DESC row, and asking only for the
# name left every imported scroll's description empty. A key
# NAME_KEY_TYPOS lists, with no row of its own, takes the row of the key
# the table maps it to (reported as nameTextTypos). Missing keys are
# reported, not fatal (a kind whose name never arrived is still listed
# for the follow-up). Descriptions are optional body text - the build's
# title check excludes them by the same rule (itemNameCoverage.mjs) -
# so a missing one is reported apart (missingDescText), never with the
# names and never fatal.
# ================
def _merge_name_text(variant, char_rows, item_rows, later_text, report):
	name_path = variant_tables.text_path(NAME_TABLE)
	base = variant.read(name_path)
	known = {row[1] for row in characters.translation_rows(base) if len(row) > 1}
	wanted = ({row[characters.NAME_KEY_COLUMN] for row in char_rows if len(row) > characters.NAME_KEY_COLUMN}
		| {row[items.NAME_KEY] for row in item_rows if len(row) > items.NAME_KEY}
		| {row[items.DESCRIPTION_KEY] for row in item_rows
			if len(row) > items.DESCRIPTION_KEY and row[items.DESCRIPTION_KEY] != items.UNUSED}) - known
	# later_text_row brings a v1.696 17-column row (text id after the
	# service cell) to the VSRO layout this merge reads, as stage_kinds
	# does; a VSRO row passes through unchanged.
	later = [[row[cell] if cell is not None else "" for cell in NAME_TEXT_CELLS]
		for row in (later_world_import.later_text_row(row) for row in characters.translation_rows(later_text))
		if len(row) >= NAME_TEXT_WIDTH]
	texts = [row for row in later if row[1] in wanted]
	later = {row[1]: row for row in reversed(later)}
	typos = {key: NAME_KEY_TYPOS[key] for key in sorted(wanted - later.keys())
		if NAME_KEY_TYPOS.get(key) in later}
	texts += [[later[single][0], key, *later[single][NAME_TEXT_AFTER_KEY:]] for key, single in typos.items()]
	if texts:
		variant.write(name_path, characters.append_rows(base, texts))
	if typos:
		report["nameTextTypos"] = typos
	missing = wanted - {row[1] for row in texts}
	report["missingNameText"] = sorted(key for key in missing if not key.endswith("_TT_DESC"))
	report["missingDescText"] = sorted(key for key in missing if key.endswith("_TT_DESC"))


# ================
# tab_price
#
# The silk price most of a tab's goods carry in the built tree: an
# imported pet takes the price its own tab already asks (inferred: no
# mall lists these pets natively, so the tab's common price is the one
# a player of that tab expects). None when the tab sells nothing.
# ================
def tab_price(current, tab):
	packages = {row[mall.GOODS_PACKAGE] for row in current["refshopgoods.txt"]
		if len(row) > mall.GOODS_PACKAGE and row[mall.GOODS_TAB] == tab}
	prices = collections.Counter(
		row[mall.NATIVE_PRICE_AMOUNT] for row in current["refpricepolicyofitem.txt"]
		if len(row) > mall.NATIVE_PRICE_AMOUNT and row[mall.PRICE_PACKAGE] in packages
		and row[mall.PRICE_CURRENCY] == mall.SILK_CURRENCY
	)
	return prices.most_common(1)[0][0] if prices else None


# ================
# mall_table
#
# One mall table's bytes as the variant reads it, or None when the tree
# has none.
# ================
def mall_table(variant, name):
	game_path = variant_tables.text_path(name)
	return variant.read(game_path) if variant.exists(game_path) else None


# ================
# _list_in_mall
#
# The imported summon scrolls in the Item Mall: one authored package per
# scroll on its lane's pet tab, at the tab's price, in slots past the
# tab's last. A rebuild first strips what this source listed before
# (its marker's mall packages). A scroll some package already sells, an
# event copy, a full tab or a tab without a price is reported unlisted.
# ================
def _list_in_mall(variant, item_rows, report, prior, source, native_goods=()):
	mall.strip_mall(variant, set(prior.get("mall", {}).get("packages", [])))
	raw = {name: mall_table(variant, name) for name, _ in mall.MALL_TABLES}
	if any(raw[name] is None for name, _ in mall.MALL_TABLES):
		report["mall"] = {"packages": [], "listed": 0, "unlisted": [], "note": "no mall tables in the tree"}
		return
	current = {name: tables.table_rows(raw[name]) for name, _ in mall.MALL_TABLES}
	# A later source's listings from the previous build are stale: it strips
	# and re-lists them after this pass. They leave the tables this pass
	# counts, so neither the slots nor the authored ids walk upward a
	# rebuild at a time (mall_avatar_import.py does the same for avatars).
	stale = set()
	for later in SOURCES[SOURCES.index(source) + 1:]:
		stale |= set(read_marker(variant.root, later).get("mall", {}).get("packages", []))
	current = mall.without_packages(current, stale)
	kind_of_scroll = {code: added["kind"] for added in report.get("added", []) for code in added.get("scrolls", [])}
	kind_of_scroll.update({row[items.CODENAME]: kind for row, kind, _ in native_goods})
	sold = {row[mall.SCRAP_ITEM] for row in current["refscrapofpackageitem.txt"] if len(row) > mall.SCRAP_ITEM}
	# A native kind some scroll of it already sells (the flute's silk copy,
	# the rabbit's gold one) needs no second listing; only kinds nobody can
	# get list.
	sold_families = {family for row, _, family in native_goods if row[items.CODENAME] in sold}
	item_rows = list(item_rows)
	unlisted = []
	for row, _, family in native_goods:
		if family in sold_families and row[items.CODENAME] not in sold:
			unlisted.append({"code": row[items.CODENAME], "reason": "kind already sold"})
		else:
			item_rows.append(row)
	slots = collections.defaultdict(lambda: -1)
	for row in current["refshopgoods.txt"]:
		if len(row) > mall.GOODS_SLOT and row[mall.GOODS_SLOT].lstrip("-").isdigit():
			slots[row[mall.GOODS_TAB]] = max(slots[row[mall.GOODS_TAB]], int(row[mall.GOODS_SLOT]))
	rows = {name: [] for name, _ in mall.MALL_TABLES}
	ids = mall_authoring.AuthoredIds(
		{name: [] for name, _ in mall.MALL_TABLES}, current,
		mall.package_ids(current))
	packages = []
	for row in sorted(item_rows, key=lambda row: row[items.CODENAME]):
		code = row[items.CODENAME]
		tab = MALL_TAB.get(kind_of_scroll.get(code, ""))
		price = tab_price(current, tab) if tab else None
		if code.startswith(pet_rows.EVENT_SCROLL_PREFIX):
			unlisted.append({"code": code, "reason": "event copy"})
		elif code in sold:
			unlisted.append({"code": code, "reason": "already sold"})
		elif price is None:
			unlisted.append({"code": code, "reason": f"no priced tab for {kind_of_scroll.get(code, 'its kind')}"})
		elif slots[tab] + 1 >= mall.MALL_SLOTS:
			unlisted.append({"code": code, "reason": f"{tab} is full"})
		else:
			slots[tab] += 1
			package = mall_authoring.author_package(rows, row, ids, price)
			rows["refshopgoods.txt"].append(mall.goods_row(tab, package, slots[tab]))
			packages.append(package)
	for name, _ in mall.MALL_TABLES:
		if rows[name]:
			variant.write(variant_tables.text_path(name), characters.append_rows(raw[name], rows[name]))
	report["mall"] = {"packages": packages, "listed": len(packages), "unlisted": unlisted}


# ================
# native_scrolls
#
# The v1.150 summon scrolls of every native kind on a COS lane, as
# (scroll row, kind, family) triples for _list_in_mall. Nine native kinds (Rudolph,
# Unicorn, Wild Boar, Glider, Jinn, Raccoon Dog, Behemoth, Donkey, Lizard)
# have a scroll no shop or mall package sells, so no player could get one
# (owner 2026-11-28: every pet is in the game); _list_in_mall skips the
# ones some package already sells, the other scrolls of a kind one of them
# sells, and the event copies.
# ================
def native_scrolls(native_chars, native_items):
	families = collections.defaultdict(list)
	for row in native_chars:
		if len(row) > characters.LEVEL_COLUMN and row[characters.CODENAME_COLUMN].startswith("COS_"):
			families[pet_rows.family_of(row[characters.CODENAME_COLUMN])].append(row)
	kind_of_code = {}
	for family, rows in families.items():
		kind = kind_of(family, rows)
		if kind in LANE_KINDS:
			kind_of_code[family] = (kind, family)
			kind_of_code.update({row[characters.CODENAME_COLUMN]: (kind, family) for row in rows})
	return [
		(row,) + kind_of_code[row[items.SUMMONED_CHARACTER].strip()] for row in native_items
		if len(row) > items.SUMMONED_CHARACTER and row[items.SERVICE] == later_tables.SERVICE_ON
		and row[items.SUMMONED_CHARACTER].strip() in kind_of_code
	]


# ================
# inferred_tables
#
# The inferred source's tables: pet_inference's rows for the COS models
# no source has a row for, built on this client's template rows, with
# their object text encoded as a later object table. An inferred icon
# neither the native tree nor this client's Media holds takes the
# template's.
# ================
def inferred_tables(later_chars, later_items, later_text, native_tree, media_index):
	def has_icon(name):
		return native_tree.exists(icon_path(name)) or ("icon/" + name) in media_index

	texts = {row[1]: row for row in characters.translation_rows(later_text) if len(row) > 1}
	chars, scrolls, text_rows = pet_inference.infer_kinds(later_chars, later_items, texts, has_icon)
	return chars, scrolls, _encode(text_rows)


# ================
# lay_shard
#
# One source's shard of index_name: written and listed when rows stand,
# else removed with its index line (a listed but missing shard fails the
# table assembly that reads it).
# ================
def lay_shard(variant, index_name, shard, rows):
	if not rows:
		variant_tables.remove_shard(variant, index_name, shard)
		return
	variant.write(variant_tables.text_path(shard), _encode(rows))
	variant_tables.list_shard(variant, index_name, shard)


def _write_pass(variant, source, char_rows, item_rows, report):
	lay_shard(variant, CHARACTER_INDEX, source["char_shard"], sorted(char_rows, key=lambda row: int(row[characters.ID_COLUMN])))
	if not char_rows:
		variant_tables.remove_shard(variant, SKILL_INDEX, source["skill_shard"])
	lay_shard(variant, ITEM_INDEX, source["item_shard"], sorted(item_rows, key=lambda row: int(row[items.IDENTITY])))
	report["enabled"] = True
	report["source"] = source["name"]
	write_atomically(variant.root / source["report"], (json.dumps(report, indent=MARKER_INDENT) + "\n").encode("utf-8"))
	return report


def _disabled(source, note):
	return {"enabled": False, "added": [], "existing": [], "deferred": [], "skipped": [], "source": source["name"], "note": note}


# ================
# model_missing
#
# A family's selection fault when a row names no model, or one has_model
# cannot find in the native tree or the source's Data archive.
# ================
def model_missing(rows, has_model):
	for row in rows:
		model = row[characters.MODEL_COLUMN].replace("\\", "/").lower() if len(row) > characters.MODEL_COLUMN else ""
		if not model or not has_model(model):
			return ["model"]
	return []


# ================
# native_models
#
# The file names of every model (.bsr) under the native client's Data
# res/, lower case.
# ================
def native_models(native_tree):
	return {path.rsplit("/", 1)[-1].lower() for path in native_tree.files(MODEL_FOLDER) if path.lower().endswith(MODEL_SUFFIX)}


# ================
# reserved_objects
#
# The object identities a source's selection must not take: every object
# row of the variant but the source's own shards.
# ================
def reserved_objects(variant, source):
	return published_ids.occupied_objects(variant, (source["char_shard"], source["item_shard"]))


# ================
# add_pets
#
# One source's pass over a client root (pk2 archives). root None, the
# master flag off, or the archives absent removes the source's previous
# import and reports disabled. A pinned source's root is verified
# against the pins file; without the pins file in the tree the pass
# refuses (the supply chain is pinned, never guessed).
# ================
def add_pets(root, variant, source=VSRO_SOURCE, earlier_codes=(), env=None):
	if root is None or not enabled(env) or not all((Path(root) / f"{name}.pk2").is_file() for name in FOLDERS):
		remove_import(variant, source)
		return _disabled(source, "no later client found")
	if source["pins"] is not None:
		if not Path(source["pins"]).is_file():
			remove_import(variant, source)
			return _disabled(source, "archive pins not in tree")
		tables.require_vsro_pin(root, tuple(FOLDERS), pin_file.archive_pins(source["pins"]))
	own_shards = (source["char_shard"], source["item_shard"], source["skill_shard"])
	native_chars, native_items = native_tables(variant.native, exclude_shards=own_shards)
	later_chars, later_items, later_text = later_tables_from_pk2(root)
	models = native_models(variant.native)
	prior = read_marker(variant.root, source)
	with open(Path(root) / "Media.pk2", "rb") as media_handle, mmap.mmap(media_handle.fileno(), 0, access=mmap.ACCESS_READ) as media, \
			open(Path(root) / "Data.pk2", "rb") as handle, mmap.mmap(handle.fileno(), 0, access=mmap.ACCESS_READ) as data:
		media_index = tables.archive_index(media)
		data_index = tables.archive_index(data)
		if source.get("infer"):
			later_chars, later_items, later_text = inferred_tables(later_chars, later_items, later_text, variant.native, media_index)
		read = later_tables.Archive.media(media, media_index)
		# The v1.696 Fellows become level rows before selection, so they
		# are chosen, identified and staged like every growth pet.
		client_skills = skill_tables.client_skill_rows(read) if source.get("fellows") else None
		if client_skills is not None:
			later_chars, later_items, _ = pet_fellows.fellow_tables(later_chars, later_items, client_skills)
		skill_rows = []
		has_model = lambda model: model.rsplit("/", 1)[-1] in models or f"res/{model}" in data_index
		char_rows, item_rows, report = select_pets(
			native_chars, native_items, set(earlier_codes), later_chars, later_items,
			previous=mall_authoring.previous_targets(prior), missing=lambda family, rows: model_missing(rows, has_model),
			reserved_ids=reserved_objects(variant, source), pinned=published_ids.published(published_ids.OBJECTS))
	if char_rows:
		client_skills = client_skills if client_skills is not None else skill_tables.client_skill_rows(read)
		char_rows, skills, skill_rows = stage_pet_skills(client_skills, variant, source["skill_shard"], char_rows, prior.get("skills", {}))
		report["skills"] = skills
		if source.get("fellows"):
			rides = fellow_ride_rows(char_rows, effects.later_characterinfo(read))
			if rides:
				report["characterInfo"] = effects.join_characterinfo(variant, rides, set(rides))
	if char_rows:
		_merge_name_text(variant, char_rows, item_rows, later_text, report)
	report["_prior"] = prior
	_copy_icons(root, variant, row_icons(char_rows + item_rows, items.ICON) + row_icons(skill_rows, SKILL_ICON), report)
	native_goods = native_scrolls(native_chars, native_items) if source is VSRO_SOURCE else ()
	_list_in_mall(variant, item_rows, report, prior, source, native_goods)
	return _write_pass(variant, source, char_rows, item_rows, report)


# ================
# add_archive_pets
#
# The pinned-archive source: the v2.355 export's custom pets ride the
# one opensro archive the avatar pass reads (build_env.AVATARS_ZIP_ENV), opened
# through avatar_archive so its sha256 is verified against
# avatars_archive_pins.json before a byte is read; a mismatch stops the
# build. Unset build_env.AVATARS_ZIP_ENV, a missing archive, an archive carrying no
# pet tables or the master flag off removes the pass's previous import.
# The archive is read, never the export folder.
# ================
def add_archive_pets(variant, earlier_codes=(), env=None):
	zip_path = build_env.setting(build_env.AVATARS_ZIP_ENV, env)
	if not zip_path or not enabled(env) or not Path(zip_path).is_file():
		remove_import(variant, ARCHIVE_SOURCE)
		return _disabled(ARCHIVE_SOURCE, "no pets archive")
	archives, _identities = avatar_archive.open_archive(zip_path, AVATARS_PIN_FILE)
	media, media_index = archives["Media"]
	_data, data_index = archives["Data"]
	read = later_tables.Archive.media(media, media_index)
	if not read.has("characterdata.txt") or not read.has("itemdata.txt"):
		remove_import(variant, ARCHIVE_SOURCE)
		return _disabled(ARCHIVE_SOURCE, "archive carries no pet tables")
	own_shards = (ARCHIVE_SOURCE["char_shard"], ARCHIVE_SOURCE["item_shard"], ARCHIVE_SOURCE["skill_shard"])
	native_chars, native_items = native_tables(variant.native, exclude_shards=own_shards)
	later_chars, later_items, later_text = later_tables_from_media(media, media_index, object_text_required=False)
	has_model = lambda model: variant.native.exists(f"{MODEL_FOLDER}/{model}") or f"res/{model}" in data_index
	prior = read_marker(variant.root, ARCHIVE_SOURCE)
	char_rows, item_rows, report = select_pets(
		native_chars, native_items, set(earlier_codes), later_chars, later_items,
		previous=mall_authoring.previous_targets(prior), missing=lambda family, rows: model_missing(rows, has_model),
		reserved_ids=reserved_objects(variant, ARCHIVE_SOURCE), pinned=published_ids.published(published_ids.OBJECTS))
	if char_rows:
		stage_archive_kinds(variant, read, archives, (char_rows, item_rows, later_text), report, prior)
	_list_in_mall(variant, item_rows, report, prior, ARCHIVE_SOURCE)
	return _write_pass(variant, ARCHIVE_SOURCE, char_rows, item_rows, report)


# ================
# stage_archive_kinds
#
# The archive's chosen kinds staged: their skills (an archive that ships
# no skilldata cannot feed fighters; merge refuses a missing dependency,
# and pickup/vehicle kinds name no DefaultSkillIDs and stage an empty
# skill map), their name texts and the archive's resources. selected is
# (char_rows, item_rows, later_text); char_rows is remapped in place.
# ================
def stage_archive_kinds(variant, read, archives, selected, report, prior):
	char_rows, item_rows, later_text = selected
	if any(read.has(name) for name in ("skilldata.txt", "skilldataenc.txt")):
		staged, skills, _ = stage_pet_skills(
			skill_tables.client_skill_rows(read), variant, ARCHIVE_SOURCE["skill_shard"], char_rows, prior.get("skills", {}))
		char_rows[:] = staged
		report["skills"] = skills
	_merge_name_text(variant, char_rows, item_rows, later_text, report)
	lay_archive_resources(variant, archives)


# ================
# lay_archive_resources
#
# The archive's Data and Particles join the variant at their pk2 paths,
# so the model builder reads one tree for every source. Particles too: a
# pet's BSR names its own effect programs (the Circus Bear's stand1, the
# summer ghost's pick), and the asset build refuses a model whose
# runtime-reachable EFP closure is incomplete. A file the tree already
# holds is kept.
# ================
def lay_archive_resources(variant, archives):
	for kind in RESOURCE_ARCHIVES:
		if kind not in archives:
			continue
		blob, index = archives[kind]
		for key in sorted(index):
			lay_archive_file(variant, f"{kind}/{index[key].path}", blob, index[key])


# ================
# lay_archive_file
# ================
def lay_archive_file(variant, game_path, blob, entry):
	if not variant.exists(game_path):
		variant.write(game_path, sro_pk2.payload(blob, entry))


# ================
# v1696_root / add_all_sources
#
# The four passes in order over the variant, each seeing the row
# codenames the earlier ones imported.
# ================
def v1696_root(env=None):
	value = build_env.setting(build_env.V1696_ROOT_ENV, env)
	return Path(value) if value else None


def add_all_sources(vsro_root, native, output, env=None):
	with game_tree.variant_tree(native, output) as variant:
		vsro = add_pets(vsro_root, variant, VSRO_SOURCE, env=env)
		codes = set(read_marker(output, VSRO_SOURCE).get("idMap", {}))
		v1696 = add_pets(v1696_root(env), variant, V1696_SOURCE, earlier_codes=codes, env=env)
		codes |= set(read_marker(output, V1696_SOURCE).get("idMap", {}))
		archive = add_archive_pets(variant, earlier_codes=codes, env=env)
		codes |= set(read_marker(output, ARCHIVE_SOURCE).get("idMap", {}))
		inferred = add_pets(vsro_root, variant, INFERRED_SOURCE, earlier_codes=codes, env=env)
	return {"pets": vsro, "petsV1696": v1696, "petsArchive": archive, "petsInferred": inferred}


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description=__doc__)
	parser.add_argument("--vsro-root", type=Path, required=True)
	parser.add_argument("--v1696-root", type=Path, default=v1696_root(), help=f"the v1.696 client (else {build_env.V1696_ROOT_ENV})")
	parser.add_argument("--native-root", type=Path, default=GAME_ARCHIVE_ROOT)
	parser.add_argument("--output-extracted", type=Path, default=checkout_state_path(REPO_ROOT, "pets", "extracted"))
	args = parser.parse_args()
	summaries = add_all_sources(args.vsro_root, args.native_root, args.output_extracted)
	for name, summary in summaries.items():
		added = summary.get("added", [])
		print(f"[{name}] enabled: {summary.get('enabled')}; kinds added: {len(added)}; "
			f"existing: {len(summary.get('existing', []))}; deferred: {len(summary.get('deferred', []))}; skipped: {len(summary.get('skipped', []))}")
		for kind in added:
			print(f"  added {kind['family']} ({kind['kind']}, levels {kind['levels']}, scrolls {kind['scrolls']}, needs {kind['needs']})")
