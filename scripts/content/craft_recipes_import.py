"""
===========================================================================

craft_recipes_import.py - the socket stone recipes of the Craft window (v1.696, #4575).

Port-only, not native. Off unless SRO_CRAFTING is "1", "on" or "true",
the switch the server's crafting rules read too. It needs the socket
stones the recipes make (SRO_SOCKET_ALCHEMY) and refuses without them.

The later client ships its crafting rules as data: refalchemy_mk_recipedata
names each recipe with its material groups and its result group,
refalchemy_mk_recipeshopdata the NPCs that teach it and their price. Here
only the socket stone recipes an NPC teaches are staged: grades A to D of
six kinds. The job equipment recipes wait for the equipment itself, and
the four gold stone recipes no NPC teaches would be dead rows.

Rows are staged as authored but for one material. Grades A to C ask for
ITEM_ETC_MK_LEVEL_MATERIAL_01, which the later client sold for coins this
game does not have; they take the ordinary Artisan's Magic Stone of grade
D instead (port choice), so one new item serves every recipe.

===========================================================================
"""
from contextlib import ExitStack
from pathlib import Path

from avatars import mall_avatar_import as avatars
from cap110 import cap110_items as items
from content import later_items_import
from content import later_tables
from content import later_world_import
from content import variant_tables
from core import build_env
from core import game_tree
from core import pin_file

FLAG = "SRO_CRAFTING"
MARKER = ".opensro-craft-recipes.json"
LABEL = "craft recipe"
# The crafting band's item shard: no other importer writes this file.
ITEM_SHARD = "itemdata_400000.txt"

RECIPES = "refalchemy_mk_recipedata.txt"
MATERIALS = "refalchemy_mk_materialgroup.txt"
RESULTS = "refalchemy_mk_resultgroup.txt"
TEACHERS = "refalchemy_mk_recipeshopdata.txt"
TABLES = (RECIPES, MATERIALS, RESULTS, TEACHERS)

# refalchemy_mk_recipedata: the codename, the name's text key, the tab and
# the group columns.
RECIPE_CODE, RECIPE_NAME, RECIPE_TAB = 2, 4, 7
MATERIAL_GROUPS = (15, 17, 19)
RESULT_GROUP = 21
SOCKET_STONE_TAB = "1"
# The group tables: the group and the item of each row.
GROUP, GROUP_ITEM = 1, 2
TEACHER_RECIPE = 2

# The Artisan's Magic Stone, and the coin shops' version of it.
MATERIAL = "ITEM_ETC_MK_MATERIAL_01"
COIN_MATERIAL = "ITEM_ETC_MK_LEVEL_MATERIAL_01"
MATERIAL_TYPE = ["3", "3", "11", "12"]

# The later client's words on the Craft and Learn Recipe windows.
CAPTIONS = (
	"UIIT_CTL_MK_RC_LEARN",
	"UIIT_STT_ALCHEMY",
	"UIIT_STT_ARCHEMY_HIDE",
	"UIIT_STT_MK",
	"UIIT_STT_MK_DEMAND",
	"UIIT_STT_MK_LEARN",
	"UIIT_STT_MK_MAKE",
	"UIIT_STT_MK_MAKE_ALL",
	"UIIT_STT_MK_MATERIAL",
	"UIIT_STT_MK_MATERIAL_SLOT",
	"UIIT_STT_MK_RC_LEARN",
	"UIIT_STT_MK_RC_LEARN_1",
	"UIIT_STT_MK_RC_LEARN_CONFIRM",
	"UIIT_STT_MK_RC_LEARN_TOOLTIP",
	"UIIT_STT_MK_RC_MATERIAL",
	"UIIT_STT_MK_UI_OPEN",
	"UIIT_STT_MK_WATING_TIME",
	"UIIT_MSG_MK_ERR_ALREADY_LEARNED_RECIPE",
	"UIIT_MSG_MK_ERR_CANT_ACTION",
	"UIIT_MSG_MK_ERR_CANT_LEARN_RECIPE_LOW_CHARLEVEL",
	"UIIT_MSG_MK_ERR_CANT_LEARN_RECIPE_NOT_ENOUTH_COST",
	"UIIT_MSG_MK_ERR_CANT_MAKE",
	"UIIT_MSG_MK_ERR_CANT_ON_SLOT",
	"UIIT_MSG_MK_ERR_CONDITION",
	"UIIT_MSG_MK_ERR_ELEMENT_MISMATCH",
	"UIIT_MSG_MK_ERR_NOTEXITS_RC",
	"UIIT_MSG_MK_ERR_NOT_CHOICE_RECIPE",
	"UIIT_MSG_MK_ERR_NOT_ENOUGH_SLOT",
	"UIIT_MSG_MK_ERR_WRONG_MATERAL",
	"UIIT_MSG_MK_MAKE_CANCEL",
	"UIIT_MSG_ULTRA_SMITH_PRODUCT_FAIL",
)

SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=FLAG,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=((MATERIAL, MATERIAL_TYPE),),
	ui_symbols=CAPTIONS,
	summary_format="opensro-craft-recipes-v1",
	limits=(),
)


# ================
# select_recipes
#
# The staged rows of each table: the socket stone recipes an NPC teaches
# and the groups they name. read answers a later table's rows in service.
# ================
def select_recipes(read):
	taught = {row[TEACHER_RECIPE] for row in read(TEACHERS)}
	recipes = [row for row in read(RECIPES) if row[RECIPE_TAB] == SOCKET_STONE_TAB and row[RECIPE_CODE] in taught]
	if not recipes:
		raise ValueError(f"the later client teaches no {LABEL} of the socket stones")
	codes = {row[RECIPE_CODE] for row in recipes}
	materials = {row[column] for row in recipes for column in MATERIAL_GROUPS} - {items.UNUSED}
	results = {row[RESULT_GROUP] for row in recipes}
	return {
		RECIPES: recipes,
		MATERIALS: [plain_material(row) for row in group_rows(read(MATERIALS), materials)],
		RESULTS: group_rows(read(RESULTS), results),
		TEACHERS: [row for row in read(TEACHERS) if row[TEACHER_RECIPE] in codes],
	}


# ================
# group_rows
#
# The rows of the wanted groups. A group without a row refuses: its recipe
# could never be made, or would make nothing.
# ================
def group_rows(rows, wanted):
	found = [row for row in rows if row[GROUP] in wanted]
	missing = wanted - {row[GROUP] for row in found}
	if missing:
		raise ValueError(f"{LABEL} groups without a row: {sorted(missing)}")
	return found


# ================
# plain_material
# ================
def plain_material(row):
	return [MATERIAL if cell == COIN_MATERIAL else cell for cell in row]


# ================
# read_recipes
#
# The later client's recipe rows, from its pinned archive.
# ================
def read_recipes(v1696_root):
	root = later_world_import.client_root(v1696_root, build_env.V1696_ROOT_ENV)
	pin_file.require_pinned_archives(pin_file.V1696, root, ("Media",))
	with ExitStack() as stack:
		archives, _ = avatars.open_archives(stack, root, avatars.V1696_SOURCE)
		source = later_tables.Archive.media(*archives["Media"])
		return select_recipes(lambda name: [row for row in source.rows(name) if len(row) > GROUP_ITEM])


# ================
# refuse_unstaged_items
#
# Every item a recipe takes or makes must stand in the build.
# ================
def refuse_unstaged_items(variant, selected):
	staged = {row[items.CODENAME] for row in later_tables.Archive.game(variant).rows(later_items_import.ITEM_MANIFEST)
		if len(row) > items.CODENAME}
	named = {row[GROUP_ITEM] for table in (MATERIALS, RESULTS) for row in selected[table]}
	missing = sorted(named - staged)
	if missing:
		raise ValueError(f"{FLAG} needs SRO_SOCKET_ALCHEMY: the build has no {', '.join(missing)}")


# ================
# add_craft_recipes
#
# The pass the variant builder runs after the socket stones: stage the
# material, the recipes' names, the window's words and the four tables, or
# (switch off) reap a previous import. Port-only, not native.
# ================
def add_craft_recipes(native, output, v1696_root=None):
	selected = read_recipes(v1696_root) if later_items_import.flag_enabled(SPEC) else {}
	names = [row[RECIPE_NAME] for row in selected.get(RECIPES, ())]
	summary = later_items_import.add_items(SPEC, native, output, v1696_root, extra_texts=names)
	with game_tree.variant_tree(Path(native).resolve(), Path(output).resolve()) as variant:
		for name in TABLES:
			variant_tables.remove_file(variant, name)
		if not summary["enabled"]:
			return summary
		refuse_unstaged_items(variant, selected)
		for name in TABLES:
			variant.write(variant_tables.text_path(name), variant_tables.encode_rows(selected[name]))
	return {**summary, "recipes": len(selected[RECIPES])}
