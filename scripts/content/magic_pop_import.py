"""
===========================================================================

magic_pop_import.py - the v1.696 Magic POP prize pool and its prize items

Later-native (v1.696), the port's default: on unless SRO_MAGIC_POP_V1696
is "0", "off", "false" or "no" (owner, 2026-11-27). With the switch off,
or with no v1.696 client named (SRO_V1696_ROOT), a previous import is
reaped and the server keeps the v1.150 gachaitemset.txt.

The v1.696 machine's normal card plays set 1 (the prizes a player picks)
and set 2 (the losing draw); gachanpcmap.txt names them for NPC 9251.
This layer writes three tables beside the native ones, which stay
byte-identical:

  gachaitemset_v1696.txt            the surviving set 1 and 2 rows, all
                                    twenty v1.696 columns, column 3 (the
                                    reward) rewritten to this tree's id
                                    by codename
  gachanpcmap_v1696.txt             the v1.696 machine row, verbatim
  refgachatreeforclientuidata.txt   the select window's category tree,
                                    verbatim

and stages every prize item the tree lacks in its own shard
(itemdata_190004.txt) under fresh, marker-kept identities. Every such item
is v1.696 event Seal gear (ITEM_EVENT_*_RARE, degrees 1 to 10) with a
"maximum sockets" parameter, which the v1.150 layout has no reader for and
which this import resets to its unused value. The event rows reuse the
native names, models and icons; the asset closure copies whatever this
tree does not have yet.

Prize stats (owner, 2026-12-22, #6657): v1.696 rebalanced its weapons and
accessories, this tree's normal gear did not follow, so a prize blade hit
32% harder than the same blade from a monster. A prize takes every stat
cell from this tree's normal item of its name: the native row up to degree
9, the equipment import's row (cap110_item_import, an earlier step) at
degree 10. Only while that import is off, and the tree has no such item to
differ from, does a degree-10 prize keep the later stats.

The pool rules (owner, 2026-11-27):
  - sets 1 and 2 only: the premium card's sets 3 and 4 are out of scope;
  - no degree-11 prize: a row whose minimum level cap (column 16) is 101
    or more is dropped;
  - degree-10 gear only once the cap moves (owner, 2026-11-30): while
    the shard's level cap (variant_gates.gate_level_cap) is below 91,
    degree-10 equipment rows (cap 91) are dropped like degree 11's;
    from cap 91 up (the cap-100 shard) they stay; degree-10
    expendables (the alchemy stones) are not gear and always stay;
  - Seal-tier odds (owner, 2026-11-30, port-only): the later pool pays
    Star, Moon and Sun entries of a degree at one chance; here a gear
    entry's chance scales by its tier, Star x3, Moon x2, Sun x1 over 3,
    the ladder the monster rare table keeps, so Sun stays the rarest
    prize of its degree;
  - no Luck or Steady stones (owner, 2026-11-30): the Jangan alchemy
    shop sells both at 5,000,000 gold (degrees 9, Steady also 10), so
    a card-priced stone entry can only undercut that shop or, at gear
    odds, trap the player; the stones leave the pool (WITHHELD below);
  - WITHHELD below: prizes the owner dropped, and win prizes whose wear
    effect a later change adds (each such change deletes its line);
  - the lose set ships every native prize as it is (owner, 2026-11-28):
    an expendable the tree lacks is staged with its v1.696 parameters
    verbatim, whether or not the server serves its use yet (one the
    server does not know is refused on use and nothing is spent).

A prize the tree lacks that is neither withheld, equipment, nor a lose-set
expendable refuses the build: the pool never pays an item with no lane.

===========================================================================
"""
import json
import re
from contextlib import ExitStack
from pathlib import Path

from content import alexandria_npcs as characters
from content import alexandria_npcs as text_tables
from content import berserk_look_import as looks
from cap110 import cap110_item_import as shared
from cap110 import cap110_items as items
from cap110 import cap110_monsters as cap110
from cap110 import cap110_skill_effects as effects
from vsro import import_vsro_alexandria as tables
from content import later_mall_goods as goods
from content import later_tables
from content import later_world_import
from avatars import mall_avatar_import as avatars
from content import nasrun_import as nasrun
from core import published_ids
from content import variant_tables
from core.atomic_write import write_atomically
from core import build_env
from core import pin_file
from variant import variant_gates

FLAG = "SRO_MAGIC_POP_V1696"
MARKER = ".opensro-magic-pop.json"
FORMAT = "opensro-magic-pop-v1"
# The mall bands run gears 190000, Nasrun 190001, honor goods 190002 and
# the Magic Cubes 190003; 340000 is the pet import's item shard. The
# Magic POP layer owns the whole 190004 band: its prize items, the summon
# flower structure kinds those prizes place and the skills the kinds run.
ITEM_SHARD = "itemdata_190004.txt"
CHARACTER_SHARD = "characterdata_190004.txt"
SKILL_SHARD = "skilldata_190004.txt"
NAME_TABLE = "textdataname.txt"
UI_TABLE = "textuisystem.txt"
# The indexes the shards are listed in.
ITEM_INDEX = "itemdata.txt"
CHARACTER_INDEX = "characterdata.txt"
SKILL_INDEX = "skilldata.txt"

# The v1.696 source tables (Media.pk2 server_dep/silkroad/textdata).
SOURCE_POOL = "gachaitemset.txt"
SOURCE_NPC_MAP = "gachanpcmap.txt"
SOURCE_TREE = "refgachatreeforclientuidata.txt"
# What this layer writes, beside the native tables.
POOL_TABLE = "gachaitemset_v1696.txt"
NPC_MAP_TABLE = "gachanpcmap_v1696.txt"
TREE_TABLE = "refgachatreeforclientuidata.txt"
GACHA_TABLES = (POOL_TABLE, NPC_MAP_TABLE, TREE_TABLE)

# gachaitemset.txt, 0-based: enabled, set, reward, weight, quantity,
# entry, ..., minimum level cap (the client shows a prize only when the
# level cap reaches it, v1.696 0x7D47A0).
POOL_COLUMNS = 20
POOL_ENABLED, POOL_SET, POOL_REWARD, POOL_CHANCE, POOL_ENTRY, POOL_MIN_LEVEL = 0, 1, 2, 3, 5, 15
NORMAL_SETS = ("1", "2")
# Degree 11 opens at cap 101 (degree 10 at 91).
DROPPED_MIN_LEVEL = 101
# The lowest shard level cap that opens degree-10 gear: the v1.696 cap
# column every degree-10 row carries. Below it the gear leaves the pool.
DEGREE10_GEAR_OPENS_AT = 91
DEGREE10 = 10
# refgachatreeforclientuidata.txt: the group and subgroup label columns.
TREE_COLUMNS = 10
TREE_LABELS = (6, 8)
# gachanpcmap.txt: enabled, machine NPC, then the sets.
NPC_MAP_NPC = 1
MACHINE_ID = 9251
MACHINE_CODENAME = "NPC_CH_GACHA_MACHINE"
CHARACTER_ID, CHARACTER_CODE = 1, 2

# ================
# WITHHELD
#
# Prize codenames left out of the pool, with why. Owner-dropped prizes
# stay out; a pending-effect line goes when the change that makes that
# prize work lands (it imports the item itself). A codename matches the
# first pattern that fits.
# ================
WITHHELD = (
	# Owner, 2026-11-27: the v1.696 fellow pets have no server lane.
	(re.compile(r"^ITEM_(EVENT|PRE)_PET2_SCROLL_"), "dropped: PET2 fellow pet scroll"),
	# Owner, 2026-11-30: the Luck and Steady stones are shop goods
	# (5,000,000 gold at the Jangan alchemy shop); a card-priced entry
	# can only undercut the shop or trap the player against it.
	(re.compile(r"^ITEM_ETC_ARCHEMY_MAGICSTONE_(LUCK|SOLID)_\d\d$"), "dropped: shop stone"),
	# Pending: event Spirits (3.1.14.x) grant no ability yet.
	(re.compile(r"^ITEM_EVENT_AVATAR_[MW]_(NASRUN|AMALRUN)_UNIQUE$"), "pending: event Spirit"),
	# Pending: event avatars (3.1.13.x) need their own import.
	(re.compile(r"^ITEM_EVENT_AVATAR_"), "pending: event avatar"),
	# Pending: the attach-slot flags (3.1.13.4); the Roc has no worn model.
	(re.compile(r"^ITEM_ETC_E090429_(GACHA_)?ROC_[MW]$"), "pending: Roc flag"),
	(re.compile(r"^ITEM_ETC_E060529_GACHA_GOLDDRAGONFLAG_"), "pending: gold dragon flag"),
	# Owner, 2026-11-28: the lose set's prizes (the skill point scroll, the
	# alchemy catalyst, the summon flowers, the Hwan look items) are no
	# longer withheld; they ship as native and their effects follow.
)
# ================
# RETIRED
#
# Prizes whose pool row leaves while the item itself still imports: a
# player may already hold one, so its row and id stay (published_ids).
# Owner, 2026-12-14: the skill point scroll leaves the lose set. Neither
# the v1.188 server nor the later one handles its type (3/3/3/12): use
# falls to the default refusal, so as a prize it is a dead draw (#6385).
# ================
RETIRED = {
	"ITEM_EVENT_SKILLPOINT_SCROLL": "retired: native item without an effect",
}
# The lose set (gachanpcmap column 4 of the normal card).
LOSE_SET = "2"
EXPENDABLE = ("3", "3")

# The summon flower structure kinds: the item's first parameter description
# names the kind; the kind's default skill (column 84) is the field skill.
# Flower 01 is the taunt (the server's summonflowertaunt.go): monsters
# around it attack the flower.
FLOWER_KIND_PREFIX = "STRUCTURE_SUMMON_FLOWER_"
FLOWER_KIND_IDS = (41225, 41226, 41227, 41228, 41229)
# The ambient animation sets the kinds play. No skill column reaches them,
# so they are handed to stage_kinds beside the skills it stages.
FLOWER_EFFECT_BASES = tuple(f"EFFECT_AM_{code}" for code in
	("STRUCTURE_SUMMON_FLOWER_01", "STRUCTURE_SUMMON_FLOWER_02", "STRUCTURE_SUMMON_FLOWER_03",
		"STRUCTURE_SUMMON_FLOWER_04", "STRUCTURE_SUMMON_FLOWER_05"))
FLOWER_DEATH_BASE = "SKILL_SUMMON_FLOWER_01_DEAD"
# The staged skills' own texts, which no object or item row names. The
# v1.696 client ships the names; its skill descriptions are absent, and
# none is synthesized.
FLOWER_SKILL_TEXTS = tuple(f"SN_SKILL_SUMMON_FLOWER_{number:02d}" for number in range(1, 6)) + tuple(
	f"SN_SKILL_SUMMON_FLOWER_{number:02d}_TT_DESC" for number in range(1, 6))

# The v1.696 event gear's twentieth parameter (0-based cells 156, 157):
# "maximum sockets the item may hold", 0 or 3. The v1.150 rare row keeps
# that pair unused.
SOCKET_PARAM = 156
SOCKET_LABEL = "소유 가능한 최대 소켓 수"
EVENT_PREFIX = "ITEM_EVENT_"
NORMAL_PREFIX = "ITEM_"
MAX_DEGREE = 10
# The stat cells of an equipment row: durability, defense, absorption,
# attack, reinforce, critical and their ranges (enterworld/itemrefs.go).
STAT_FIRST = items.SET + 1
# What a prize and its normal item have in common, by column.
KIND_COLUMNS = (items.TYPE_FIRST, items.TYPE_SECOND, items.TYPE_THIRD, items.TYPE_FOURTH, items.RACE, items.CLASS)


# ================
# drop_closed_degree10
#
# The pool without its degree-10 gear while the shard's level cap is below
# DEGREE10_GEAR_OPENS_AT (owner, 2026-11-30: the 10th degree opens when
# the cap moves). Expendables of that degree (the alchemy stones) are not
# gear and stay. Each dropped row is counted in dropped.
# ================
def drop_closed_degree10(pool, later_by_code, dropped, level_cap):
	if level_cap >= DEGREE10_GEAR_OPENS_AT:
		return pool
	kept = []
	for row, code in pool:
		if gear_degree(later_by_code[code]) == DEGREE10:
			reason = "dropped: degree 10 gear"
			dropped[reason] = dropped.get(reason, 0) + 1
			continue
		kept.append((row, code))
	return kept


# ================
# flag_enabled
#
# Unset takes the registry's Default (on).
# ================
def flag_enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# withheld_reason
# ================
def withheld_reason(code):
	for pattern, reason in WITHHELD:
		if pattern.search(code):
			return reason
	return None


# ================
# gear_degree
#
# The degree of an equipment row by its class cell (three classes per
# degree, enterworld.EquipmentDegree's rule); 0 for anything else. Unlike
# cap110_items.equipment_degree, an ITEM_EVENT_ code is admitted.
# ================
def gear_degree(row):
	if row[items.SERVICE] != "1" or row[items.TYPE_FIRST:items.TYPE_SECOND + 1] != ["3", "1"]:
		return 0
	if row[items.TYPE_THIRD] not in items.EQUIPMENT_TYPES or row[items.RACE] not in items.RACES:
		return 0
	item_class = int(row[items.CLASS])
	return (item_class - 1) // items.CLASSES_PER_DEGREE + 1 if item_class > 0 else 0


# The Seal tiers by codename suffix (enterworld/itemgrade.go: A is Star,
# B is Moon, C is Sun) and the odds weight of each (owner, 2026-11-30):
# a gear entry's authored chance is its Star chance, and Moon and Sun
# scale by 2/3 and 1/3, never below 1 in 10000.
TIER_SUFFIXES = ("_A_RARE", "_B_RARE", "_C_RARE")
TIER_WEIGHTS = (3, 2, 1)


# ================
# seal_tier
#
# The Seal tier a prize codename names, or None: only the plain rare
# suffixes count (a _SET_A_RARE piece is the set family's other ladder
# and its rows are degree 11, already dropped).
# ================
def seal_tier(code):
	for tier, suffix in enumerate(TIER_SUFFIXES):
		if code.endswith(suffix):
			return tier
	return None


# ================
# tier_chance
#
# One gear entry's chance under the tier ladder.
# ================
def tier_chance(chance, tier):
	return max(1, chance * TIER_WEIGHTS[tier] // len(TIER_WEIGHTS))


# ================
# convert_gear
#
# One v1.696 prize gear row in the v1.150 layout under identity. Only the
# socket parameter is reset; any other authored parameter refuses, so no
# later mechanic rides in unread.
# ================
def convert_gear(row, identity):
	code = row[items.CODENAME]
	if len(row) != items.ITEM_COLUMNS:
		raise ValueError(f"Magic POP prize {code} is not a {items.ITEM_COLUMNS}-column item row")
	degree = gear_degree(row)
	if not 1 <= degree <= MAX_DEGREE:
		raise ValueError(f"Magic POP prize {code} has no import lane (not degree 1-{MAX_DEGREE} equipment)")
	if not 0 < identity <= items.MAX_ID:
		raise ValueError("imported item ID exceeds the wire width")
	for column in range(items.PARAM_FIRST, SOCKET_PARAM, items.PARAM_STRIDE):
		if not (row[column] == "-1" and row[column + 1] == items.UNUSED):
			raise ValueError(f"Magic POP prize {code} authors parameter {row[column + 1]!r} at {column}")
	converted = list(row)
	socket = row[SOCKET_PARAM:SOCKET_PARAM + items.PARAM_STRIDE]
	if socket != ["-1", items.UNUSED]:
		if socket[1] != SOCKET_LABEL:
			raise ValueError(f"Magic POP prize {code} authors parameter {socket[1]!r} at {SOCKET_PARAM}")
		converted[SOCKET_PARAM:SOCKET_PARAM + items.PARAM_STRIDE] = ["-1", items.UNUSED]
	converted[items.IDENTITY], converted[items.PLACEHOLDER_NAME] = str(identity), items.UNUSED
	return converted


# ================
# normal_code
#
# The normal item a prize codename stands for.
# ================
def normal_code(code):
	return NORMAL_PREFIX + code.removeprefix(EVENT_PREFIX)


# ================
# take_normal_stats
#
# A converted prize row with the stats of this tree's normal item, and
# whether there was one. normal_rows is the tree's gear by codename. A
# missing item refuses, except at degree 10 with the equipment import off
# (degree10_items): then nothing in the tree has the prize's name.
# ================
def take_normal_stats(row, normal_rows, degree10_items):
	code = row[items.CODENAME]
	twin = normal_rows.get(normal_code(code))
	if twin is None:
		if gear_degree(row) == DEGREE10 and not degree10_items:
			return row, False
		raise ValueError(f"Magic POP prize {code} has no normal item {normal_code(code)} in this tree")
	if any(row[column] != twin[column] for column in KIND_COLUMNS):
		raise ValueError(f"Magic POP prize {code} is not the kind of {normal_code(code)}")
	matched = list(row)
	matched[STAT_FIRST:items.PARAM_FIRST] = twin[STAT_FIRST:items.PARAM_FIRST]
	return matched, True


# ================
# select_pool
#
# The surviving pool rows and why the others went. later_codes maps the
# v1.696 item ids to codenames; a pool row naming an id the client has no
# item for refuses.
# ================
def select_pool(pool_rows, later_codes):
	kept, dropped = [], {}
	for row in pool_rows:
		if not row or not row[0].strip():
			continue
		if len(row) != POOL_COLUMNS:
			raise ValueError(f"gachaitemset row has {len(row)} columns, want {POOL_COLUMNS}")
		if row[POOL_ENABLED] != "1" or row[POOL_SET] not in NORMAL_SETS:
			continue
		code = later_codes.get(row[POOL_REWARD])
		if code is None:
			raise ValueError(f"gachaitemset entry {row[POOL_ENTRY]} rewards unknown item {row[POOL_REWARD]}")
		reason = "dropped: degree 11" if int(row[POOL_MIN_LEVEL]) >= DROPPED_MIN_LEVEL else withheld_reason(code)
		if reason:
			dropped[reason] = dropped.get(reason, 0) + 1
			continue
		kept.append((row, code))
	entries = [row[POOL_ENTRY] for row, _ in kept]
	if len(entries) != len(set(entries)):
		raise ValueError("gachaitemset repeats an entry id")
	for set_id in NORMAL_SETS:
		if not any(row[POOL_SET] == set_id for row, _ in kept):
			raise ValueError(f"the Magic POP pool keeps no set {set_id} row")
	return kept, dropped


# ================
# tree_item_rows
#
# This tree's item rows by codename, every listed shard but this layer's.
# ================
def tree_item_rows(read):
	rows = {}
	for shard in read.files("itemdata.txt"):
		if shard == ITEM_SHARD:
			continue
		for cells in read.rows(shard):
			if len(cells) > items.CODENAME and cells[items.SERVICE] == "1":
				rows.setdefault(cells[items.CODENAME], cells)
	return rows


# ================
# check_machine
#
# The machine the v1.696 map names is this tree's NPC_CH_GACHA_MACHINE.
# ================
def check_machine(read, npc_rows):
	machines = {row[NPC_MAP_NPC] for row in npc_rows if row and row[0].strip() == "1"}
	if machines != {str(MACHINE_ID)}:
		raise ValueError(f"gachanpcmap names machines {sorted(machines)}, want {MACHINE_ID}")
	characters = goods.sharded_ids(read, "characterdata.txt", CHARACTER_CODE, CHARACTER_ID)
	if characters.get(MACHINE_CODENAME) != str(MACHINE_ID):
		raise ValueError(f"{MACHINE_CODENAME} is not object {MACHINE_ID} in this tree")


# ================
# remove_import
#
# The off path: the shard, its manifest line, the three gacha tables, the
# later files and the marker. The texts went before this runs.
# ================
def remove_import(variant, prior, marker):
	effects.reap_later_effects(variant, prior)
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("nameSymbols", [])))
	variant_tables.remove_shard(variant, ITEM_INDEX, ITEM_SHARD)
	variant_tables.remove_shard(variant, CHARACTER_INDEX, CHARACTER_SHARD)
	variant_tables.remove_shard(variant, SKILL_INDEX, SKILL_SHARD)
	for name in GACHA_TABLES:
		variant_tables.remove_file(variant, name)
	variant_tables.remove_later_assets(variant, prior.get("assets", []))
	marker.unlink(missing_ok=True)


# ================
# ui_labels
#
# The tree's label rows the UI table lacks, from the later client's own
# English. A label the later client has no text for is reported, never
# synthesized.
# ================
def ui_labels(ui_raw, tree_rows, source):
	known = {row[1] for row in tables.table_rows(ui_raw or b"") if len(row) > 1}
	wanted = sorted({row[column] for row in tree_rows for column in TREE_LABELS} - known)
	found = goods.later_label_texts(source, set(wanted))
	return [goods.tab_label_row(symbol, found[symbol]) for symbol in wanted if symbol in found], \
		[symbol for symbol in wanted if symbol not in found]


# ================
# convert_carried
#
# One v1.696 lose-set expendable (TID 3.3) under identity, every parameter
# kept as the later client authors it: the owner ships the lose set as
# native, and each prize's effect change reads those parameters.
# ================
def convert_carried(row, identity):
	code = row[items.CODENAME]
	if len(row) != items.ITEM_COLUMNS:
		raise ValueError(f"Magic POP prize {code} is not a {items.ITEM_COLUMNS}-column item row")
	if tuple(row[items.TYPE_FIRST:items.TYPE_SECOND + 1]) != EXPENDABLE:
		raise ValueError(f"Magic POP prize {code} has no import lane (not an expendable)")
	if not 0 < identity <= items.MAX_ID:
		raise ValueError("imported item ID exceeds the wire width")
	converted = list(row)
	converted[items.IDENTITY], converted[items.PLACEHOLDER_NAME] = str(identity), items.UNUSED
	return converted


# ================
# flower_rows
#
# The five STRUCTURE_SUMMON_FLOWER_01..05 rows from the later
# characterdata, converted to the 120-column layout. The ids are pinned:
# the item rows' first parameter description names them, so a source that
# moves one refuses rather than staging a kind no prize places.
# ================
def flower_rows(read):
	found = {}
	for row in read.rows("characterdata.txt"):
		if len(row) <= characters.CODENAME_COLUMN:
			continue
		code = row[characters.CODENAME_COLUMN]
		if code in found or not code.startswith(FLOWER_KIND_PREFIX) or int(row[characters.ID_COLUMN]) not in FLOWER_KIND_IDS:
			continue
		converted = characters.convert_character(row)
		if converted[characters.TID_COLUMNS[0]:characters.TID4_COLUMN + 1] != ["1", "2", "1", "8"]:
			raise ValueError(f"Magic POP flower {code} is not a 1/2/1/8 structure")
		found[code] = converted
	missing = [identity for identity in FLOWER_KIND_IDS
		if identity not in {int(row[characters.ID_COLUMN]) for row in found.values()}]
	if missing:
		raise ValueError(f"Magic POP flower kinds are absent from the later characterdata: {missing}")
	return found


# ================
# stage_flowers
#
# The prize closure the item rows cannot carry: the five structure kinds
# (all five, the taunt flower included), their
# skills, names, characterinfo rows and ambient animation sets on
# later_world_import.stage_kinds, then the kinds' own models. The model
# walk also copies their materials and idle particles. The skills' effect
# programs and sound tracks are later_presentation's pass in the builder.
# The Berserk looks' auras are staged in the same skilleffect pass.
# Returns the stage summary and the asset records its marker owns.
# ================
def stage_flowers(variant, read, prior, archives):
	refs = flower_rows(read)
	staged = later_world_import.stage_kinds(
		"Magic POP flowers", read, refs, variant, prior, CHARACTER_SHARD, SKILL_SHARD,
		lambda code: code.startswith(FLOWER_KIND_PREFIX),
		# The death base is an animation/effect base alone: v1.696
		# skilldata has no row for it, so it is not a staged skill.
		extra_effect_bases=FLOWER_EFFECT_BASES + (FLOWER_DEATH_BASE,) + looks.LOOK_EFFECT_BASES)
	# The later Data archive holds its models under res/ (the equipment
	# walk resolves them the same way); the characterinfo model cell
	# names them without it, so the seed carries the prefix.
	models = {("Data", "res/" + shared.normalized_path(row[characters.MODEL_COLUMN]))
		for row in refs.values() if row[characters.MODEL_COLUMN].lower() not in ("", "xxx")}
	assets = shared.copy_resource_closure(models, variant,
		{"Data": archives["Data"], "Particles": archives["Particles"]}, posture=shared.WALK_EVERYTHING)
	return staged, assets


# ================
# add_magic_pop
#
# The variant step (variant_later_layers): stage the pool, its tables and
# its missing prize items, or reap a previous import.
# ================
def add_magic_pop(native, output, v1696_root=None, env=None):
	with later_world_import.open_variant("Magic POP", native, output) as variant:
		return stage_magic_pop(variant, v1696_root, env)


# ================
# stage_magic_pop
# ================
def stage_magic_pop(variant, v1696_root, env):
	marker = variant.root / MARKER
	prior = cap110.read_json(marker) if marker.exists() else {}
	name_path = variant_tables.text_path(NAME_TABLE)
	# A rebuild, and the off path, start from the tables without this
	# import's own text rows.
	variant_tables.strip_records(variant, NAME_TABLE, set(prior.get("texts", [])))
	variant_tables.strip_records(variant, UI_TABLE, set(prior.get("uiTexts", [])))
	named = str(v1696_root or "").strip() or build_env.setting(build_env.V1696_ROOT_ENV, env)
	if not flag_enabled(env) or not named:
		remove_import(variant, prior, marker)
		reason = f"{FLAG} is off" if not flag_enabled(env) else f"{build_env.V1696_ROOT_ENV} is not set"
		return {"enabled": False, "reason": reason}
	root = Path(named)
	pin_file.require_pinned_archives(pin_file.V1696, root, tuple(shared.FOLDERS))
	read = later_tables.Archive.game(variant)
	with ExitStack() as stack:
		archives, identities = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		media, index = archives["Media"]
		read_later = later_tables.Archive.media(media, index)

		later_rows = [row for row in shared.read_item_tables(read_later)
			if len(row) == items.ITEM_COLUMNS and row[items.SERVICE] == "1"]
		later_by_code = {}
		for row in later_rows:
			later_by_code.setdefault(row[items.CODENAME], row)
		later_codes = {row[items.IDENTITY]: row[items.CODENAME] for row in later_rows}
		pool, dropped = select_pool(read_later.rows(SOURCE_POOL), later_codes)
		pool = drop_closed_degree10(pool, later_by_code, dropped, variant_gates.gate_level_cap(env))
		npc_rows = [row for row in read_later.rows(SOURCE_NPC_MAP) if row and row[0].strip()]
		tree_rows = [row for row in read_later.rows(SOURCE_TREE) if row and row[0].strip()]
		if any(len(row) != TREE_COLUMNS for row in tree_rows):
			raise ValueError(f"refgachatreeforclientuidata rows must have {TREE_COLUMNS} columns")
		check_machine(read, npc_rows)
		flowers, flower_assets = stage_flowers(variant, read_later, prior, archives)

		normal_rows = tree_item_rows(read)
		present = {code: int(row[items.IDENTITY]) for code, row in normal_rows.items()}
		missing = sorted({code for _, code in pool if code not in present})
		occupied = published_ids.occupied_objects(variant, (ITEM_SHARD,))
		allocated = published_ids.allocate(published_ids.OBJECTS, occupied, missing, prior.get("items", {}))
		lose_codes = {code for row, code in pool if row[POOL_SET] == LOSE_SET}
		carried_codes = {code for code in missing if code in lose_codes and gear_degree(later_by_code[code]) == 0}
		converted = [convert_gear(later_by_code[code], allocated[code]) for code in missing if code not in carried_codes]
		matches = [take_normal_stats(row, normal_rows, shared.enabled(env)) for row in converted]
		gear = [row for row, _ in matches]
		later_stats = [row[items.CODENAME] for row, matched in matches if not matched]
		carried = [convert_carried(later_by_code[code], allocated[code]) for code in missing if code in carried_codes]
		items.plain_worn_models(gear)
		staged = gear + carried

		later_texts = [row for name in nasrun.LATER_TEXT_TABLES for row in avatars.later_text_rows(read_later, name)]
		base_names = variant.read(name_path)
		merged_names, absent_descriptions = items.merge_texts(base_names, later_texts, staged,
			extra=sorted(FLOWER_SKILL_TEXTS))
		known = {row[1] for row in tables.table_rows(base_names) if len(row) > 1}
		added_texts = sorted({row[1] for row in tables.table_rows(merged_names) if len(row) > 1} - known)
		absent_skill_texts = sorted(set(FLOWER_SKILL_TEXTS) - set(added_texts) - known)
		ui_path = variant_tables.text_path(UI_TABLE)
		ui_raw = read.file(UI_TABLE, missing=b"")
		labels, absent_labels = ui_labels(ui_raw, tree_rows, read_later)
		# Carried prizes have an icon and a drop model but no worn mesh; the
		# Berserk looks' suits are copied beside them.
		assets = shared.copy_asset_closure(gear, variant, archives, worn=True) if gear else []
		if carried:
			assets += shared.copy_asset_closure(carried, variant, archives, worn=False)
			assets += looks.copy_look_suits(carried_codes, variant, archives)
		assets += flower_assets
	variant_tables.remove_dropped_assets(variant, prior.get("assets", []), assets)

	ids = {**present, **{code: allocated[code] for code in missing}}
	pool_out = []
	for row, code in pool:
		if code in RETIRED:
			dropped[RETIRED[code]] = dropped.get(RETIRED[code], 0) + 1
			continue
		cells = list(row)
		cells[POOL_REWARD] = str(ids[code])
		# Seal-tier odds (owner, 2026-11-30): the authored chance is the
		# Star chance; Moon and Sun entries scale down the ladder.
		tier = seal_tier(code)
		if tier is not None and gear_degree(later_by_code[code]):
			cells[POOL_CHANCE] = str(tier_chance(int(cells[POOL_CHANCE]), tier))
		pool_out.append(cells)
	staged.sort(key=lambda row: int(row[items.IDENTITY]))
	if staged:
		variant.write(variant_tables.text_path(ITEM_SHARD), cap110.encode_rows(staged))
		variant_tables.list_shard_last(variant, ITEM_INDEX, ITEM_SHARD)
	else:
		variant_tables.remove_shard(variant, ITEM_INDEX, ITEM_SHARD)
	variant.write(name_path, merged_names)
	if labels:
		variant.write(ui_path, text_tables.append_rows(ui_raw, labels))
	variant.write(variant_tables.text_path(POOL_TABLE), cap110.encode_rows(pool_out))
	variant.write(variant_tables.text_path(NPC_MAP_TABLE), cap110.encode_rows(npc_rows))
	variant.write(variant_tables.text_path(TREE_TABLE), cap110.encode_rows(tree_rows))
	per_set = {set_id: sum(1 for row in pool_out if row[POOL_SET] == set_id) for set_id in NORMAL_SETS}
	summary = {
		"enabled": True, "format": FORMAT, "source": "v1696",
		"laterArchiveHashes": identities,
		"pool": {"rows": len(pool_out), "perSet": per_set, "dropped": dict(sorted(dropped.items()))},
		"items": {row[items.CODENAME]: int(row[items.IDENTITY]) for row in staged},
		"laterStats": later_stats,
		"characters": flowers["characters"], "skills": flowers["skills"],
		"animationBases": flowers["animationBases"], "effectBases": flowers["effectBases"],
		"characterInfo": flowers["characterInfo"], "nameSymbols": flowers["nameSymbols"],
		"texts": added_texts, "absentDescriptions": absent_descriptions,
		"absentTexts": absent_skill_texts,
		"uiTexts": sorted(row[1] for row in labels), "absentUiTexts": absent_labels,
		"assets": assets,
		"limits": [
			"The server reads gachaitemset_v1696.txt only with SRO_MAGIC_POP_V1696 on.",
			"v1.696 authors no glow or seal row for ITEM_EVENT_ gear; none is added.",
			"Premium card sets 3 and 4 are not staged.",
			"Owner balance (2026-11-30, port-only): degree-10 gear only from level cap 91, gear chances scale Star x3, Moon x2, Sun x1 over 3, and no Luck/Steady stone prizes (shop goods).",
			"Owner (2026-12-22, #6657): prize gear has the stats of this tree's normal item; laterStats names the prizes with no such item.",
			"Owner (2026-12-14): the skill point scroll stays an item but is no lose-set prize; no server version gives it an effect.",
		],
	}
	write_atomically(marker, (json.dumps(summary, indent=2) + "\n").encode())
	return summary
