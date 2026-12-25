"""
===========================================================================

socket_stone_items_import.py - the socket stones and their tools (v1.696, #3911).

Port-only, not native. Off unless SRO_SOCKET_ALCHEMY is "1", "on" or
"true", the switch the server's socket rules read too
(game/item/alchemy/socket.go). The client's Alchemy window has a Socket
page on a shard that runs them.

Socket alchemy (stones set into weapons and chest pieces) is v1.696
content the v1.150 client never had. Two tools go with the stones: the
Magic Stone of Sockets makes a socket and the Destruction Rondo clears
one. The later client authors 54 socket stones,
ITEM_ETC_SOCKET_STONE_<kind>_<grade>, every one TID 3/3/11/8, each
carrying its kind label (SOCKET_STONE_<kind>_<grade>), its equipment
class (weapon or armor) and its 3-5 granted skills
(SKILL_ITEM_ETC_SOCKET_STONE_<kind>_<grade>_0N) as item params (the
pinned v1.696 Media.pk2 itemdata, ids 26593..40690, read on
2026-12-04). This import stages those rows through the shared
later-items pass (later_items_import.py): each row verbatim but its
marker-kept identity and its placeholder name cell, with the later
client's English name and its icon.

The server reads the granted skills' codenames as a stone's levels, and
the skill rows they name are staged first (later_skills_import.py). The
Alexandria accessory shops then sell the seven kinds the v1.188 tables
give them (alexandria_npc_services.py). The transformation stone (CM)
fills a mask of its own from a dead monster, as the Rogue's Monster Mask
fills the native one; that mask and the skill it starts are staged with
the stones. The stones' name keys (SN_ITEM_ETC_SOCKET_STONE_*) sit
in none of the later Media text tables, so an on-build against a tree
that lacks them in its own text tables stops at the shared pass's
name refusal rather than staging a nameless item. A switch off
removes exactly what the marker records.
The shard is this import's own (itemdata_370000.txt, free between the
Battle Arena 360000 band and the temple 380000 band): one importer
owns one shard.

===========================================================================
"""
from cap110 import cap110_items as items
from cap110 import cap110_skills
from content import later_items_import
from content import later_skills_import
from content import later_world_import
from content import variant_tables
from core import build_env
from core import game_tree
from vsro import import_vsro_alexandria as tables

FLAG = "SRO_SOCKET_ALCHEMY"
MARKER = ".opensro-socket-stones.json"
SKILL_MARKER = ".opensro-socket-stone-skills.json"
LABEL = "socket stone"
# The socket band's item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_370000.txt"
CHARACTER_SHARD = "characterdata_430000.txt"
SKILL_SHARD = "skilldata_430000.txt"

# A stone's params are (value, label) pairs: its kind, its gear, then the
# skill of each level as a label.
FIRST_SKILL_PARAM = 2
MOST_LEVELS = 5
SKILL_PREFIX = "SKILL_ITEM_ETC_SOCKET_STONE_"

# The stones' type: TID 3/3/11/8, the socket stones' group in the
# later client's itemdata.
STONE_TYPE = ["3", "3", "11", "8"]

# Every socket-stone row of the pinned v1.696 itemdata, in its order:
# the grade-E set (ids 26593..26606), the A-D ladders (36219..36246),
# grade F (38363..38368) and grade G (40670..40690).
STONES = (
	("ITEM_ETC_SOCKET_STONE_SP_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HWAN_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_DMRETURN_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_AR_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_CRITICAL_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ACTIONON_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_KB_E", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_GOLD_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_A", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_B", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_C", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_D", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ER_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HEAL_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MENTAL_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HPI_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_MPI_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HR_F", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_ACTIONON_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_CS_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_HD_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_FW_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_CM_G", STONE_TYPE),
	("ITEM_ETC_SOCKET_STONE_BL_G", STONE_TYPE),
)

# The Magic Stone of Sockets and the Destruction Rondo.
TOOLS = (
	("ITEM_ETC_ARCHEMY_ETC_02", ["3", "3", "11", "10"]),
	("ITEM_ETC_ARCHEMY_RONDO_03", ["3", "3", "11", "9"]),
)

# The mask the transformation stone's skill (mcap) fills, and the skill it
# starts: the Rogue's mask, but for 10 minutes instead of 15. The skill names
# the mask by its id in the pinned v1.696 itemdata.
MASK = "ITEM_ETC_TRANS_MONSTER_SOCKET_STONE"
MASK_TYPE = ["3", "2", "2", "0"]
MASK_SKILL = "SKILL_ETC_TRANS_MONSTER_SOCKET_STONE_01"
MASK_LATER_ID = "40764"

# The later client's words the item tooltip and the Socket page show.
CAPTIONS = (
	"UIIT_CTL_SOCKET_TAP_TITLE",
	"UIIT_STT_SOCKET_EMPTY_SLOT",
	"UIIT_STT_SOCKET_N_EQUIPMENT_SKILL_HELP_TIP",
	"UIIT_STT_SOCKET_BUTTON_SOCKET_MAKE",
	"UIIT_STT_SOCKET_SELECT_LEVEL",
	"UIIT_STT_SOCKET_IN",
	"UIIT_STT_SOCKET_OUT",
	"UIIT_CTL_SOCKET_BUTTON_MAKE",
	"UIIT_CTL_SOCKET_BUTTON_REMOVE",
	"UIIT_STT_SOCKETERR_ITS_NOT_SOCKET_STUFF",
	"UIIT_STT_SOCKET_HELP_SOCKET_DEFAULT",
	"UIIT_STT_SOCKETERR_THERE_IS_NO_EMPTY_HOLE",
	"UIIT_STT_SOCKETERR_THIS_HOLE_IS_EMPTY",
	"UIIT_MSG_SOCKET_ALCHEMY_SUCCESS",
	"UIIT_MSG_SOCKET_DELETE_SUCCESS",
	"UIIT_STT_SOCKETERR_NOT_ABNORMAL",
	"UIIT_STT_SOCKETERR_NOT_EXIST_RECIPE",
	"UIIT_STT_SOCKETERR_OVERFLOW_RESERVED_SOCKET_HOLE_COUNT",
	"UIIT_STT_SOCKETERR_CANT_HOLE_PUNCHING_THIS_ITEM",
	"UIIT_STT_SOCKETERR_THIS_HOLE_PUNCHED_ALREADY",
	"UIIT_STT_SOCKETERR_SAME_SOCKET_STONE_IS_INSERTED",
	"UIIT_STT_SOCKETERR_THE_ITEM_ISNT_PARING_THIS_SOCKET_STONE",
	"UIIT_STT_SOCKETERR_THIS_HOLE_USED_ALREADY",
	"UIIT_STT_SOCKETERR_ITEM_LEVEL_LESS_THAN_THIS_SOCKET_STONE",
)

SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=STONES + TOOLS + ((MASK, MASK_TYPE),),
	ui_symbols=CAPTIONS,
	summary_format="opensro-socket-stones-v1",
	limits=(),
)
SKILL_SPEC = later_world_import.WorldImport(
	label=LABEL,
	flag=FLAG,
	root_env=build_env.V1696_ROOT_ENV,
	character_shard=CHARACTER_SHARD,
	skill_shard=SKILL_SHARD,
	marker=SKILL_MARKER,
	pin_file=tables.PIN_FILE,
	pin_sentence="The socket stones are built from the one pinned v1.696 client; its archives are never committed.",
	region_label=LABEL,
	population_files=(),
)


# ================
# stone_skills
#
# The skill of every level of every stone, read from the stones' own rows,
# and the one the transformation stone's mask starts.
# ================
def stone_skills(read):
	stones = {code for code, _ in STONES}
	first = items.PARAM_FIRST + 2 * FIRST_SKILL_PARAM + 1
	lent = [row[column] for row in read.rows("itemdata.txt")
		if len(row) > items.CODENAME and row[items.CODENAME] in stones
		for column in range(first, first + 2 * MOST_LEVELS, 2)
		if row[column].startswith(SKILL_PREFIX)]
	return lent + [MASK_SKILL]


# ================
# point_at_mask
#
# The staged capture skills name the mask by its later id; here they take
# the id this build gave it. An id of another item refuses: the skill would
# fill the wrong one.
# ================
def point_at_mask(variant, mask_id):
	path = variant_tables.text_path(SKILL_SHARD)
	rows = tables.table_rows(variant.read(path))
	for row in rows:
		if row[cap110_skills.FIRST_PARAMETER] != cap110_skills.CAPTURE_TAG:
			continue
		if row[cap110_skills.CAPTURE_ITEM] != MASK_LATER_ID:
			raise ValueError(f"{LABEL} skill {row[cap110_skills.CODENAME]} fills item "
				f"{row[cap110_skills.CAPTURE_ITEM]}, not the mask {MASK}")
		row[cap110_skills.CAPTURE_ITEM] = str(mask_id)
	variant.write(path, variant_tables.encode_rows(rows))


# ================
# add_socket_stone_items
#
# The pass the variant builder runs with the item layers: stage the stones'
# skills, the 54 stone rows, the two tools and the mask, or (switch off) reap
# a previous import. Port-only, not native.
# ================
def add_socket_stone_items(native, output, v1696_root=None):
	with later_world_import.open_variant(LABEL, native, output) as variant:
		skills = later_skills_import.stage_skills(SKILL_SPEC, "opensro-socket-stone-skills-v1",
			variant, v1696_root, stone_skills)
	staged = later_items_import.add_items(SPEC, native, output, v1696_root, extra_texts=skills["symbols"])
	if staged["enabled"]:
		with game_tree.variant_tree(native, output) as variant:
			point_at_mask(variant, staged["items"][MASK])
	return {**staged, "skills": skills["skills"]}
