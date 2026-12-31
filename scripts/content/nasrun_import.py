"""
===========================================================================

nasrun_import.py - the Devil's Spirit (Nasrun) item rows, inert (#3348).

Port-only, not native. Off unless SRO_NASRUN is "1", "on" or "true";
an unset or off build is byte-identical to one without this import.

The later clients' Devil's Spirit is a wearable of type 3/1/14 (v1.150
knows avatars of type 3/1/13 only), with an awakening clock, an
extension gear that lengthens it and an alchemy line that upgrades it
(#3348). This is the first step of that strand: it stages the item rows
and their resources from the VSRO client, so the mechanics can follow
without another data pass. Nothing here gives the rows behaviour:

- the wearables (3/1/14/1) fit no equipment or avatar socket the port
  admits today, so they can be carried but not worn;
- the extension gear (3/3/13/16) and the four Nasrun stones and recipe
  (3/3/11/5, 3/3/11/3) match no use or alchemy handler;
- Sabakun's jewel (3/3/10/1) has an elixir's type, but its parameters
  admit only item class 14, the Spirit itself, so reinforcing any v1.150
  item with it is refused.

The rows arrive by GM grant only: no drop, no event reward, no mall
listing (the listing waits for the mechanics, #3348 step 5).

Left out on purpose: the event copies (ITEM_EVENT_*), which belong to
events this port does not have, and the Umdu magic stone, whose option
(MATTR_NASRUN_UMDU) has no row in the v1.150 magicoption table.

The Spirit has no worn model: every 3/1/14 row of the VSRO client
carries only a drop model and an icon, so there is no body geometry to
import. The mall avatar import's "absent resources" note on these rows
was that missing worn column, not a missing source.

A second pass (add_nasrun_skills, #3456) stages the eleven skills a
worn Spirit lends, in their own skill shard under fresh ids; it runs
after the skill tier, which rewrites the skill manifest.

A switch off removes exactly what the marker records: the shard, its
manifest line, the name texts it added and the marker itself. Copied
resources stay, as the other imports leave theirs: no row names them.

===========================================================================
"""
import json
from contextlib import ExitStack
import re
import shutil
from pathlib import Path

from avatars import avatar_effects as avatar_fx
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as skill_effects
from core import published_ids
from vsro import import_vsro_alexandria as tables
from avatars import mall_avatar_import as avatars
from core import skilldata_enc as skill_tables
from core import sro_pk2
from content import later_tables
from content import variant_tables
from core import game_tree
from core.atomic_write import safe_target, write_atomically
from core.sro_paths import trees_overlap
from core import build_env

FLAG = "SRO_NASRUN"
MARKER = ".opensro-nasrun.json"
ITEM_SHARD = "itemdata_190001.txt"
ITEM_MANIFEST = "itemdata.txt"
NAME_TABLE = "textdataname.txt"
# The VSRO text tables that carry item names (mall_avatar_import reads
# the same three).
LATER_TEXT_TABLES = ("textdata_equip&skill.txt", "textdata_object.txt", "textdata_new.txt")

WEARABLE_TYPE = ["3", "1", "14", "1"]
EXTENSION_TYPE = ["3", "3", "13", "16"]
JEWEL_TYPE = ["3", "3", "10", "1"]
RECIPE_TYPE = ["3", "3", "11", "3"]
STONE_TYPE = ["3", "3", "11", "5"]

JEWEL_CODE = "ITEM_ETC_NASRUN_ARCHEMY_UPGRADE_STONE"

# The admitted rows and the type each must carry, in import order. The
# VSRO client's ids are 24405-24412 and 24415-24422.
ROWS = (
	("ITEM_MALL_AVATAR_M_NASRUN", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_W_NASRUN", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_M_NASRUN_YELLOW", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_W_NASRUN_YELLOW", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_M_NASRUN_BLUE", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_W_NASRUN_BLUE", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_M_NASRUN_UNIQUE", WEARABLE_TYPE),
	("ITEM_MALL_AVATAR_W_NASRUN_UNIQUE", WEARABLE_TYPE),
	("ITEM_MALL_NASRUN_EXTENSION", EXTENSION_TYPE),
	(JEWEL_CODE, JEWEL_TYPE),
	("ITEM_ETC_NASRUN_ARCHEMY_RECIPE", RECIPE_TYPE),
	("ITEM_ETC_NASRUN_ARCHEMY_STONE_01", STONE_TYPE),
	("ITEM_ETC_NASRUN_ARCHEMY_STONE_02", STONE_TYPE),
	("ITEM_ETC_NASRUN_ARCHEMY_STONE_03", STONE_TYPE),
	("ITEM_ETC_NASRUN_ARCHEMY_STONE_04", STONE_TYPE),
)

# The jewel's elixir parameters (Params[0] and Params[4]) list the item
# classes it reinforces, one per byte (alchemy.elixirClasses). Class 14
# is the Spirit's; a jewel naming any other class could reinforce a
# v1.150 item and would no longer be inert.
SPIRIT_CLASS = 14

# Bound rows (port-only, the owner's pick on #3456: the extension gear is
# sold bound; the Spirit and the jewel were bound too until they became
# tradable, see TRADABLE_CODES). v1.150's own bound
# goods, the honor shop's rows, clear CanTrade, CanBorrow and CanDrop
# (honor_items.py); these also clear CanSell, so a token bought row never
# turns into gold. The server reads each cell (exchange, stall, market,
# warehouse, drop, merchant sale).
BOUND_TYPES = (WEARABLE_TYPE, EXTENSION_TYPE)
CAN_TRADE, CAN_SELL, CAN_BORROW, CAN_DROP = 16, 17, 19, 20

# Tradable again (port-only, owner request): the Spirits, which the unique
# drops and the token shop hand out, and Sabakun's jewel, which the unique
# drops hand out. CanTrade opens (exchange, stall, market); CanSell and
# CanDrop stay cleared, so no merchant turns either into gold. Mall copies
# stay bound by their seal and earned-Silk marks, which the exchange
# checks beside CanTrade (nasrun.MallCopy).
#
# Storable (port-only, owner 2026-12-18): a Spirit also keeps the later
# row's own CanBorrow cell (VSRO itemdata_25000.txt: 223 or 192, both with
# the warehouse bit 0x80). A tradable Spirit refused by its owner's own
# warehouse was a #bug-reports thread (BR-261217-2243); the mall copies
# were already storable (nasrun.StorableMallCopy, #4459).
ELIXIR_CLASS_PARAMS = (items.PARAM_FIRST, items.PARAM_FIRST + 4 * items.PARAM_STRIDE)


# ================
# flag_enabled
# ================
def flag_enabled(env=None):
	"""True only when SRO_NASRUN names an on value; unset is native."""
	return build_env.switch(FLAG, env)


# ================
# jewel_classes
#
# The item classes an elixir row admits: the non-zero bytes of its two
# class parameters, read as the server reads them.
# ================
def jewel_classes(row):
	classes = set()
	for column in ELIXIR_CLASS_PARAMS:
		value = int(row[column]) & 0xFFFFFFFF
		for shift in range(0, 32, 8):
			if value >> shift & 0xFF:
				classes.add(value >> shift & 0xFF)
	return classes


# ================
# select_rows
#
# The admitted rows of the later item tables, in ROWS order. A missing
# or miscast row refuses: half the family would stage items the later
# steps cannot pair. Every row must name a drop model and an icon; a
# worn model would mean the source is not the client this was read
# from.
# ================
def select_rows(later_rows):
	by_code = {}
	for row in later_rows:
		if len(row) > items.CODENAME and row[items.SERVICE] == "1":
			by_code.setdefault(row[items.CODENAME], row)
	selected = []
	for code, kind in ROWS:
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"the later client has no Nasrun row {code}")
		if len(row) != items.ITEM_COLUMNS or row[items.TYPE_FIRST:items.TYPE_FOURTH + 1] != kind:
			raise ValueError(f"Nasrun row {code} is not of type {'/'.join(kind)}")
		if row[items.MODEL] not in ("", "0", items.UNUSED):
			raise ValueError(f"Nasrun row {code} names a worn model ({row[items.MODEL]!r})")
		for column in (items.DROP_MODEL, items.ICON):
			if row[column] in ("", "0", items.UNUSED):
				raise ValueError(f"Nasrun row {code} has no resource at column {column}")
		if kind is JEWEL_TYPE and jewel_classes(row) != {SPIRIT_CLASS}:
			raise ValueError(f"Nasrun jewel {code} reinforces classes {sorted(jewel_classes(row))}, want only {SPIRIT_CLASS}")
		selected.append(row)
	return selected


# ================
# remove_import
#
# The off path: the shard, its manifest line, the texts the marker
# records and the marker.
# ================
def remove_import(variant, prior, marker):
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	variant_tables.remove_shard(variant, ITEM_MANIFEST, ITEM_SHARD)
	marker.unlink(missing_ok=True)


# ================
# add_nasrun
#
# The item pass the Alexandria builder runs after the mall avatars:
# stage the rows in their shard under marker-kept identities, their
# name texts and their resources, or (switch off, or no VSRO client)
# reap a previous import.
# ================
def add_nasrun(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("Nasrun output must be separate from the native extraction")
	marker = output / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not flag_enabled():
			remove_import(variant, prior, marker)
			return {"enabled": False}
		if not avatars.source_present(vsro_root, avatars.VSRO_SOURCE):
			remove_import(variant, prior, marker)
			return {"enabled": False, "skipped": "no VSRO client found"}
		return stage_items(variant, vsro_root, marker, prior)


# ================
# staged_item
#
# One admitted row under its identity, bound when its type is, except that
# the Spirits and the jewel open CanTrade and the Spirits keep their
# warehouse cell.
# ================
def staged_item(row, identity):
	converted = list(row)
	converted[items.IDENTITY] = str(identity)
	converted[items.PLACEHOLDER_NAME] = items.UNUSED
	if converted[items.TYPE_FIRST:items.TYPE_FOURTH + 1] in BOUND_TYPES:
		for column in (CAN_TRADE, CAN_SELL, CAN_BORROW, CAN_DROP):
			converted[column] = "0"
	if converted[items.TYPE_FIRST:items.TYPE_FOURTH + 1] == WEARABLE_TYPE or converted[items.CODENAME] == JEWEL_CODE:
		converted[CAN_TRADE] = "1"
	if converted[items.TYPE_FIRST:items.TYPE_FOURTH + 1] == WEARABLE_TYPE:
		converted[CAN_BORROW] = row[CAN_BORROW]
	return converted


# ================
# stage_items
#
# The on path: the admitted rows in their shard, their name texts, their
# resources and the manifest line.
# ================
def stage_items(variant, vsro_root, marker, prior):
	# A rebuild starts from the tables without this import's own rows.
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	with ExitStack() as stack:
		archives, identities = avatars.open_archives(stack, vsro_root, avatars.VSRO_SOURCE)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		rows = select_rows(shared.read_item_tables(read_later))
		codes = [row[items.CODENAME] for row in rows]
		shared.refuse_standing_items(variant, ITEM_SHARD, codes, "Nasrun row")
		# Identities stand above every object row of the tree, items and
		# characters alike (#3994).
		occupied = published_ids.occupied_objects(variant, (ITEM_SHARD,))
		allocated = published_ids.allocate(published_ids.OBJECTS, occupied, codes, prior.get("items", {}))
		staged = [staged_item(row, allocated[row[items.CODENAME]]) for row in rows]
		later_texts = [row for name in LATER_TEXT_TABLES for row in avatars.later_text_rows(read_later, name)]
		base_names = variant.read(variant_tables.text_path(NAME_TABLE))
		merged_names, absent_descriptions = items.merge_texts(base_names, later_texts, staged)
		known = {row[1] for row in tables.table_rows(base_names) if len(row) > 1}
		added_texts = sorted({row[1] for row in tables.table_rows(merged_names) if len(row) > 1} - known)
		assets = shared.copy_asset_closure(staged, variant, archives, worn=False)
	staged.sort(key=lambda row: int(row[items.IDENTITY]))
	variant.write(variant_tables.text_path(ITEM_SHARD), variant_tables.encode_rows(staged))
	variant.write(variant_tables.text_path(NAME_TABLE), merged_names)
	variant_tables.list_shard_last(variant, ITEM_MANIFEST, ITEM_SHARD)
	summary = {
		"enabled": True, "format": "opensro-nasrun-v1", "portOnly": True, "source": "vsro",
		"laterArchiveHashes": identities,
		"items": {row[items.CODENAME]: int(row[items.IDENTITY]) for row in staged},
		"texts": added_texts, "absentDescriptions": absent_descriptions, "assets": assets,
		"limits": [
			"Inert: no socket, use, alchemy or mall listing admits these rows yet (#3348).",
			"No drop or event reward is added; the rows arrive by GM grant alone.",
			"Event copies and the Umdu magic stone (MATTR_NASRUN_UMDU has no v1.150 option row) are not imported.",
		],
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


#============================================================================
# The skills a worn Spirit lends (#3456)
#============================================================================

SKILL_MARKER = ".opensro-nasrun-skills.json"
SKILL_SHARD = "skilldata_130000.txt"
SKILL_MANIFEST = "skilldata.txt"
SKILL_COLUMNS = 118
SKILL_SERVICE, SKILL_ID, SKILL_CODENAME = 0, 1, 3
SKILL_CHAIN_NEXT = 9
SKILL_PREREQ_IDS = (40, 41, 42)
SKILL_ICON, SKILL_NAME_KEY, SKILL_DESCRIPTION_KEY = 61, 62, 64
SKILL_UNUSED = ("", "0", "xxx")
SKILL_BASIC_LEVEL, SKILL_COOLDOWN_GROUP = 7, 18

# The two Monster Defence Ignore ranks, as the later official tables
# author them: the iSRO-R server's skilldata_35000 and the v1.696 client
# agree that rank 2 is basic level 2 and that both ranks share cooldown
# group 0xCC000000 (stored signed). The VSRO client stages both ranks at
# level 1 with no group, so rank 2 would read as rank 1 by group and
# level, and the ranks would not share a cooldown (#3797 review).
SKILL_OVERRIDES = {
	"SKILL_MALL_NASRUN_MOBDEFENCEIGNORE_01": {SKILL_BASIC_LEVEL: "1", SKILL_COOLDOWN_GROUP: "-872415232"},
	"SKILL_MALL_NASRUN_MOBDEFENCEIGNORE_02": {SKILL_BASIC_LEVEL: "2", SKILL_COOLDOWN_GROUP: "-872415232"},
}

# What nasrun.AbilitySkills names (apps/server/internal/game/nasrun/
# ability.go): the three Devil skills of each colour, the red line first,
# and the two Monster Defence Ignore ranks. The VSRO client's ids are
# 31142-31152; the event pair's 31141 belongs to the event copies, which
# are not imported.
SKILL_CODES = tuple(
	f"SKILL_MALL_NASRUN_{name}{colour}_01"
	for colour in ("", "_YELLOW", "_BLUE")
	for name in ("ECCENTRICDEMON", "THEDEVILCONFUSION", "DESTROYTHEDEVIL")
) + ("SKILL_MALL_NASRUN_MOBDEFENCEIGNORE_01", "SKILL_MALL_NASRUN_MOBDEFENCEIGNORE_02")


# ================
# select_skill_rows
#
# The lent skills of the later skill tables, in SKILL_CODES order. A
# missing, short or chained row refuses: a chain or a prerequisite would
# name a skill id this import does not stage.
# ================
def select_skill_rows(later_rows):
	by_code = {}
	for row in later_rows:
		if len(row) > SKILL_CODENAME and row[SKILL_SERVICE] == "1":
			by_code.setdefault(row[SKILL_CODENAME], row)
	selected = []
	for code in SKILL_CODES:
		row = by_code.get(code)
		if row is None:
			raise ValueError(f"the later client has no Nasrun skill {code}")
		if len(row) != SKILL_COLUMNS:
			raise ValueError(f"Nasrun skill {code} has {len(row)} columns, want {SKILL_COLUMNS}")
		if any(row[column] != "0" for column in (SKILL_CHAIN_NEXT,) + SKILL_PREREQ_IDS):
			raise ValueError(f"Nasrun skill {code} chains to or requires another skill")
		for column in (SKILL_ICON, SKILL_NAME_KEY):
			if row[column] in SKILL_UNUSED:
				raise ValueError(f"Nasrun skill {code} has nothing at column {column}")
		selected.append(row)
	return selected


# ================
# remove_skills
#
# The skill pass's off path: its shard, its manifest line, the texts its
# marker records and the marker.
# ================
def remove_skills(variant, prior, marker):
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	for table in (SKILL_SHARD, VISUAL_CHANGE_TABLE):
		if variant.laid_file(variant_tables.text_path(table)) is not None:
			variant.remove(variant_tables.text_path(table))
	shutil.rmtree(safe_target(variant.root, LATER_BSR_DIR), ignore_errors=True)
	effect_path = variant_tables.text_path(SKILL_EFFECT_TABLE)
	if variant.laid_file(effect_path) is not None and prior.get("effectKeys"):
		text, _ = merge_skill_effects(tables.decode_table(variant.read(effect_path)), "", set(), set(prior["effectKeys"]))
		variant.write(effect_path, variant_tables.UTF16_MARK + text.lstrip(variant_tables.BYTE_ORDER_MARK).encode("utf-16-le"))
	variant_tables.unlist_shard(variant, SKILL_MANIFEST, SKILL_SHARD)
	marker.unlink(missing_ok=True)


# ================
# effect_sections
#
# The table's lines grouped as [header, [(section, lines)]] with each
# line's own ending kept.
# ================
def effect_sections(text):
	header, sections = [], []
	for line in text.splitlines(keepends=True):
		if line.startswith("#section"):
			sections.append((line.split("\t")[1].strip(), [line]))
		elif sections:
			sections[-1][1].append(line)
		else:
			header.append(line)
	return header, sections


# ================
# effect_key
#
# The key a row of section names, or None for a comment or blank line.
# ================
def effect_key(section, line):
	column = EFFECT_SECTIONS.get(section)
	cells = line.rstrip("\r\n").split("\t")
	if column is None or line.startswith("//") or len(cells) <= column:
		return None
	return cells[column].strip()


# ================
# merge_skill_effects
#
# The tree's skilleffect.txt with the previous pass's rows (by key) taken
# out and later's rows of keys joined at the end of their sections, through
# the one skill-effect owner (cap110_skill_effects, #4730). Returns the
# text and the (archive, path) files the joined rows name.
# ================
def merge_skill_effects(tree_text, later_text, keys, previous):
	kept = skill_effects.remove_presentation(tree_text, previous, previous)
	selected = skill_effects.select_later_rows(later_text, keys)
	sections = {skill_effects.section_name(line) for line in tree_text.splitlines()}
	missing = sorted(name for name in selected if name not in sections)
	if missing:
		raise ValueError(f"the tree's skilleffect.txt has no {missing} section")
	merged, _ = skill_effects.merge_skill_effect_text(kept, selected)
	rows = [(section, line.split("\t")) for section, lines in selected.items() for _, line in lines]
	return merged, sorted(skill_effects.row_resources(rows))


# ================
# costume_effects
#
# The costume effect sets' steady loops (ACT_L / AT_LOOP) as worn-avatar
# auras, by effect set key (avatar_effects.loop_effect), for the build to
# hang on each costume's body piece. A row's character scale token
# (SCT_CHAR_SCALE, the transformation's growth) is not a particle scale:
# the particle keeps its own size. Returns ({key: [effect]}, refused).
# ================
def costume_effects(later_text, keys, has_particle):
	_, sections = effect_sections(later_text)
	effects, refused = {}, []
	for name, lines in sections:
		if name != "skilleffectset":
			continue
		for line in lines[1:]:
			key = effect_key(name, line)
			if key not in keys:
				continue
			# The VSRO row in the v1.150 layout, shifted to the later one
			# avatar_effects reads (service and id columns first).
			row = [later_tables.SERVICE_ON, "0"] + line.rstrip("\r\n").split("\t")
			row += [avatar_fx.NO_VALUE] * max(0, avatar_fx.EFFECT_COLUMNS - len(row))
			if row[avatar_fx.EFFECT_SCALE].startswith(CHAR_SCALE_TOKEN):
				row[avatar_fx.EFFECT_SCALE] = avatar_fx.NO_VALUE
			if row[avatar_fx.EFFECT_PHASE] != avatar_fx.LOOP_PHASE:
				continue
			avatar_fx.loop_effect_row(row, key, has_particle, effects, refused)
	return effects, refused


# ================
# item_effects
#
# The itemcodename rows of the later itemeffect.txt for codes, as
# {codename: {transition: effect key}}. A Spirit must name all four
# transitions once, and only the states the table defines: a partial or
# unknown row refuses, so the client never plays half the family.
# ================
def item_effects(later_text, codes):
	effects, section = {}, None
	for line in later_text.splitlines():
		cells = [cell.strip() for cell in line.split("	")]
		if cells[0] == "#section":
			section = cells[1] if len(cells) > 1 else None
			continue
		if section != ITEM_EFFECT_SECTION or line.startswith("//") or cells[0] not in codes:
			continue
		state = cells[2] if len(cells) > 2 and cells[2] else "0"
		transition = ITEM_EFFECT_TRANSITIONS.get(state)
		rows = effects.setdefault(cells[0], {})
		if transition is None or len(cells) < 2 or not cells[1] or transition in rows:
			raise ValueError(f"Nasrun item effect row {line.strip()!r} is not a single known state")
		rows[transition] = cells[1]
	for code in sorted(codes):
		if sorted(effects.get(code, {})) != sorted(ITEM_EFFECT_TRANSITIONS.values()):
			raise ValueError(f"Nasrun item {code} lacks item effects: {sorted(effects.get(code, {}))}")
	return {code: effects[code] for code in sorted(codes)}


# ================
# add_nasrun_skills
#
# The skill pass the Alexandria builder runs after the skill tier
# (cap110_skill_import.add_skills, which rewrites the skill manifest from
# the native one): stage the eleven lent skills in their shard under
# marker-kept identities above every skill the tree holds, with their
# name texts and icons, or reap a previous import. The rows are the
# VSRO client's as authored; only the id changes.
# ================
# The later clients' active-Spirit icon edge: a 512x32 sheet of sixteen
# 32x32 cells (item-slot-effects.ts spiritActiveOverlay).
SPIRIT_EDGE_SHEET = "icon/item/etc/icon_edge_nasrun.ddj"

# The later clients' character visual change table (#4407): a lent skill's
# buff (ConditionID 3, the skill codename in StrPram1) dresses its caster in
# the Spirit's costume, one row per piece: its slot mask, priority,
# animation set and male/female BSR. The v1.150 tree has no such table;
# the import stages the lent skills' rows alone, as the client ships them.
VISUAL_CHANGE_TABLE = "charactervisualchange.txt"
VC_SERVICE, VC_SKILL, VC_AVATAR_EFFECT, VC_BSR_M, VC_BSR_F = 0, 9, 10, 19, 20

# The later clients' item presentation table: each Spirit names the
# skill effect record its wearer plays when it is worn (state 0), taken
# off (1), woken (2) and when its clock runs out (3) - the dark force that
# enters or leaves the character (avatar_nasrun01_equip01 / unequip01 /
# awake01.efp on Bip01 Spine1, with their sounds). Its itemcodename
# section keys a row by item codename; the itemtypeid section is empty
# for every Spirit. v1.150 has no such table: the import keeps the
# Spirits' rows in its marker for the build (spirit-effects.ts).
ITEM_EFFECT_TABLE = "itemeffect.txt"
ITEM_EFFECT_SECTION = "itemcodename"
ITEM_EFFECT_TRANSITIONS = {"0": "equip", "1": "unequip", "2": "awake", "3": "expire"}

# The lent skills' cast effects and their costume's looping auras (#4407):
# the VSRO skilleffect.txt rows keyed by a lent skill (its skillaniset2 row
# and its READY/SHOT effects) or by the costume's effect set
# (AVATAR_MALL_NASRUN_*: ACT_S, ACT_L loops, DEACT), in the v1.150 layout.
# They join the tree's table in their own sections.
SKILL_EFFECT_TABLE = "skilleffect.txt"
EFFECT_SECTIONS = {"skillaniset2": 2, "skilleffectset": 1}
# A skilleffectset scale cell that grows the character, not the particle.
CHAR_SCALE_TOKEN = "SCT_CHAR_SCALE"
# The skill rows' animation group, AVATAR_NASRUN1, names a set the later
# character BSRs author and the v1.150 ones lack: the transformation's
# contraction (state 40) and explosive jump (state 191), then its stand,
# run and wait. Those BSRs are staged beside the tree (LATER_BSR_DIR) for
# the locomotion build to take the sets from (laterAnimationSets.mjs), and
# their clips are copied into it.
TRANSFORM_SETS = ("avatar_nasrun1", "avatar_nasrun2", "avatar_nasrun3")
LATER_BODY_ROOT = "res/char/"
LATER_BSR_DIR = ".opensro-nasrun-bsr"
TRANSFORM_CLIP_ROOT = "prim/ani/avatar/nasrun"
BAN_PATH = re.compile(rb"prim[\\/]ani[\\/][ -~]+?\.ban", re.IGNORECASE)
TRANSFORM_EFFECT_PATH = re.compile(rb"system[\\/]avatar_nasrun[ -~]+?\.efp", re.IGNORECASE)


# ================
# later_bodies
#
# The later client's character BSRs that author the transformation sets,
# for the bodies the variant has: {archive path: bytes}, and the Nasrun
# clips and state-bound effects they play, as (archive, path) pairs. The
# builds take only those sets from them (laterAnimationSets.mjs); every
# other clip they name is the body's own.
# ================
def later_bodies(data, index, variant):
	bodies, clips = {}, set()
	for key, entry in index.items():
		if not key.endswith(".bsr") or not key.startswith(LATER_BODY_ROOT):
			continue
		body = bytes(sro_pk2.payload(data, entry))
		if TRANSFORM_SETS[0].encode() not in body or not variant.exists(f"Data/{key}"):
			continue
		bodies[key] = body
		clips |= body_clips(body)
	return bodies, clips


# ================
# body_clips
#
# The Nasrun clips one body plays and the state-bound auras of its sets
# (ModDataParticle, keep03), as (archive, path) pairs.
# ================
def body_clips(body):
	clips = set()
	for match in BAN_PATH.findall(body):
		clip = shared.normalized_path(match.decode("ascii"))
		if clip.startswith(TRANSFORM_CLIP_ROOT):
			clips.add(("Data", clip))
	for match in TRANSFORM_EFFECT_PATH.findall(body):
		clips.add(("Particles", shared.normalized_path(match.decode("ascii"))))
	return clips


# ================
# add_nasrun_skills
#
# The skills a worn Spirit lends: their rows in their shard under
# marker-kept ids, their texts, cast effects, costume rows, the later
# bodies that author the transformation and every resource they name,
# or (switch off, or no VSRO client) reap a previous import.
# ================
def add_nasrun_skills(vsro_root, native, output):
	native, output = Path(native).resolve(), Path(output).resolve()
	if trees_overlap(native, output):
		raise ValueError("Nasrun output must be separate from the native extraction")
	marker = output / SKILL_MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	with game_tree.variant_tree(native, output) as variant:
		if not flag_enabled():
			remove_skills(variant, prior, marker)
			return {"enabled": False}
		if not avatars.source_present(vsro_root, avatars.VSRO_SOURCE):
			remove_skills(variant, prior, marker)
			return {"enabled": False, "skipped": "no VSRO client found"}
		return stage_skills(variant, vsro_root, marker, prior)


# ================
# occupied_skills
#
# The skill ids of the variant's tables, less this import's shard: ids
# stand above every skill of the native tables and of each shard an
# earlier pass wrote. A lent skill already standing there refuses.
# ================
def occupied_skills(variant):
	occupied = set()
	for row in later_tables.Archive.game(variant).rows(SKILL_MANIFEST, excluding=(SKILL_SHARD,)):
		if len(row) <= SKILL_CODENAME or not row[SKILL_ID].strip().isdigit():
			continue
		occupied.add(int(row[SKILL_ID]))
		if row[SKILL_CODENAME] in SKILL_CODES:
			raise ValueError(f"Nasrun skill {row[SKILL_CODENAME]} already stands in the skill tables")
	return occupied


# ================
# staged_skill
#
# One lent skill under its id, with the later official tables' overrides.
# ================
def staged_skill(row, identity):
	converted = list(row)
	converted[SKILL_ID] = str(identity)
	for column, value in SKILL_OVERRIDES.get(row[SKILL_CODENAME], {}).items():
		converted[column] = value
	return converted


# ================
# visual_change_rows
#
# The lent skills' costume rows (#4407).
# ================
def visual_change_rows(read_later):
	visual_table = read_later.rows(VISUAL_CHANGE_TABLE) if read_later.has(VISUAL_CHANGE_TABLE) else []
	return [row for row in visual_table
		if len(row) > VC_BSR_F and row[VC_SERVICE].strip() == "1" and row[VC_SKILL].strip() in SKILL_CODES]


# ================
# skill_seeds
#
# The resources the lent skills name before their effects: their icons,
# the worn, awake Spirit's icon edge (#4384: the later clients animate it
# over the Spirit's avatar socket, item-slot-effects.ts) and the BSRs
# their costume rows name.
# ================
def skill_seeds(staged, visual_rows):
	seeds = {("Media", "icon/" + shared.normalized_path(row[SKILL_ICON])) for row in staged}
	seeds.add(("Media", SPIRIT_EDGE_SHEET))
	for row in visual_rows:
		seeds |= {("Data", shared.normalized_path(row[column])) for column in (VC_BSR_M, VC_BSR_F)}
	return seeds


# ================
# merged_names
#
# The variant's name table with the lent skills' names and descriptions,
# the texts it already had, and the descriptions the later client lacks.
# A missing name refuses.
# ================
def merged_names(variant, read_later, staged):
	symbols = {row[column] for row in staged for column in (SKILL_NAME_KEY, SKILL_DESCRIPTION_KEY)} - set(SKILL_UNUSED)
	later_texts = [row for name in LATER_TEXT_TABLES for row in avatars.later_text_rows(read_later, name)]
	base_names = variant.read(variant_tables.text_path(NAME_TABLE))
	merged, absent = items.merge_texts(base_names, later_texts, [], extra=sorted(symbols))
	known = {row[1] for row in tables.table_rows(base_names) if len(row) > 1}
	after = {row[1] for row in tables.table_rows(merged) if len(row) > 1}
	missing_names = {row[SKILL_NAME_KEY] for row in staged} - after
	if missing_names:
		raise ValueError(f"missing Nasrun skill names: {sorted(missing_names)}")
	return merged, absent, sorted(after - known)


# ================
# stage_skills
#
# The on path; see add_nasrun_skills.
# ================
def stage_skills(variant, vsro_root, marker, prior):
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	with ExitStack() as stack:
		archives, identities = avatars.open_archives(stack, vsro_root, avatars.VSRO_SOURCE)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)
		rows = select_skill_rows(skill_tables.client_skill_rows(read_later))
		allocated = published_ids.allocate_unheld(published_ids.SKILLS, occupied_skills(variant), list(SKILL_CODES),
			prior.get("skills", {}))
		staged = [staged_skill(row, allocated[row[SKILL_CODENAME]]) for row in rows]
		names, absent, added_texts = merged_names(variant, read_later, staged)
		visual_rows = visual_change_rows(read_later)
		seeds = skill_seeds(staged, visual_rows)
		effects = skill_effect_rows(variant, read_later, visual_rows, prior)
		seeds.update(effects["files"])
		# The transformation's animation sets and clips.
		bodies, clips = {}, set()
		if effects["merged"] is not None and "Data" in archives:
			data, data_index = archives["Data"]
			bodies, clips = later_bodies(data, data_index, variant)
		seeds.update(clips)
		assets = shared.copy_resource_closure(seeds, variant, archives)
		# The costume's steady auras, its effect files now in the tree.
		worn, worn_refused = costume_effects(tables.decode_table(read_later(SKILL_EFFECT_TABLE)),
			{row[VC_AVATAR_EFFECT].strip() for row in visual_rows},
			lambda path: variant.exists(f"Particles/{path}")) if effects["merged"] is not None else ({}, [])
	write_skills(variant, staged, effects["merged"], visual_rows, bodies)
	variant.write(variant_tables.text_path(NAME_TABLE), names)
	variant_tables.list_shard_last(variant, SKILL_MANIFEST, SKILL_SHARD)
	summary = {
		"enabled": True, "format": "opensro-nasrun-skills-v1", "portOnly": True, "source": "vsro",
		"laterArchiveHashes": identities,
		"skills": {row[SKILL_CODENAME]: int(row[SKILL_ID]) for row in staged},
		"texts": added_texts, "absentDescriptions": absent, "assets": assets,
		"visualChanges": len(visual_rows),
		"effectKeys": sorted(effects["keys"]),
		"costumeEffects": worn, "costumeEffectsRefused": worn_refused,
		"itemEffects": effects["items"],
		"animationSources": {key: f"{LATER_BSR_DIR}/{key}" for key in sorted(bodies)},
		"animationSets": list(TRANSFORM_SETS) if bodies else [],
		"limits": [
			"Lent by a worn, awake Devil's Spirit alone (nasrun/ability.go); no learn row or mastery names them.",
			"The event Spirit's skill (31141 in the VSRO client) is not imported, as the event copies are not.",
		],
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary


# ================
# skill_effect_rows
#
# The lent skills' cast effects and costume auras, and the Spirits'
# presentation records (equip, unequip, wake, lapse), merged into the
# variant's skilleffect.txt: {"keys", "items", "merged" (the table's text,
# or None when the variant or the later client lacks the table, as the
# unit fixtures do), "files" (the effect files they play)}.
# ================
def skill_effect_rows(variant, read_later, visual_rows, prior):
	keys = set(SKILL_CODES) | {row[VC_AVATAR_EFFECT].strip() for row in visual_rows} - {"xxx", ""}
	spirits = {code for code, kind in ROWS if kind is WEARABLE_TYPE}
	spirit_effects = item_effects(tables.decode_table(read_later(ITEM_EFFECT_TABLE)), spirits) \
		if read_later.has(ITEM_EFFECT_TABLE) else {}
	keys |= {key for rows in spirit_effects.values() for key in rows.values()}
	effect_path = variant_tables.text_path(SKILL_EFFECT_TABLE)
	merged, files = None, []
	if variant.exists(effect_path) and read_later.has(SKILL_EFFECT_TABLE):
		merged, files = merge_skill_effects(tables.decode_table(variant.read(effect_path)),
			tables.decode_table(read_later(SKILL_EFFECT_TABLE)), keys, set(prior.get("effectKeys", [])))
	return {"keys": keys, "items": spirit_effects, "merged": merged, "files": files}


# ================
# write_skills
#
# The shard, the merged effect table, the costume rows (or their removal)
# and the later bodies, staged beside the tree (LATER_BSR_DIR, a record
# of the variant's folder, not a game path).
# ================
def write_skills(variant, staged, merged_effects, visual_rows, bodies):
	variant.write(variant_tables.text_path(SKILL_SHARD), variant_tables.encode_rows(staged))
	if merged_effects is not None:
		variant.write(variant_tables.text_path(SKILL_EFFECT_TABLE),
			variant_tables.UTF16_MARK + merged_effects.lstrip(variant_tables.BYTE_ORDER_MARK).encode("utf-16-le"))
	visual_path = variant_tables.text_path(VISUAL_CHANGE_TABLE)
	if visual_rows:
		variant.write(visual_path, variant_tables.encode_rows(visual_rows))
	elif variant.laid_file(visual_path) is not None:
		variant.remove(visual_path)
	later_root = safe_target(variant.root, LATER_BSR_DIR)
	shutil.rmtree(later_root, ignore_errors=True)
	for key, body in bodies.items():
		target = safe_target(later_root, key)
		target.parent.mkdir(parents=True, exist_ok=True)
		write_atomically(target, body)
