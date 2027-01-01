"""
===========================================================================

craft_recipes_import.py - the recipes of the Craft window (v1.696, #4575).

Port-only, not native. Three switches, which the server's crafting rules read
too, each bring recipes of their own; with all off nothing is staged:

  - SRO_CRAFTING: the socket stone recipes an NPC teaches, grades A to D of
    six kinds. They need the stones they make (SRO_SOCKET_ALCHEMY). The
    four gold stone recipes no NPC teaches would be dead rows.
  - SRO_JOB_EQUIPMENT: the hunters' and thieves' gear
    (job_equipment_import). No NPC teaches these.
  - SRO_FORTRESS_SIEGE_ENGINES: the catapult's and the ram's summon scrolls,
    with their recipe scrolls and materials (siege_engine_recipes). A recipe
    scroll teaches these.

The later client ships its crafting rules as data: refalchemy_mk_recipedata
names each recipe with its material groups and its result group,
refalchemy_mk_recipeshopdata the NPCs that teach it and their price.

Rows are staged as authored but for two materials. The socket stones of
grades A to C ask for ITEM_ETC_MK_LEVEL_MATERIAL_01, which the later client
sold for coins this game does not have; they take the ordinary Artisan's
Magic Stone of grade D instead (port choice), so one new item serves every
recipe. A piece of job equipment costs Shining Stones alone.

===========================================================================
"""
from contextlib import ExitStack
from dataclasses import replace
from pathlib import Path

from avatars import mall_avatar_import as avatars
from cap110 import cap110_items as items
from content import job_equipment_import
from content import later_items_import
from content import later_tables
from content import later_world_import
from content import siege_engine_recipes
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

# refalchemy_mk_recipedata: the codename, the name's text key, the text key
# of what it makes, the tab, the group columns and how the result group's
# rows are drawn: "2" gives exactly one of them.
RECIPE_CODE, RECIPE_NAME, RECIPE_MAKES, RECIPE_TAB = 2, 4, 5, 7
MATERIAL_GROUPS = (15, 17, 19)
RESULT_GROUP, RESULT_MODE = 21, 22
ONE_RESULT = "2"
SOCKET_STONE_TAB = "1"
# The group tables: the group and the item of each row.
GROUP, GROUP_ITEM = 1, 2
TEACHER_RECIPE = 2

# The Artisan's Magic Stone, and the coin shops' version of it.
MATERIAL = "ITEM_ETC_MK_MATERIAL_01"
COIN_MATERIAL = "ITEM_ETC_MK_LEVEL_MATERIAL_01"
MATERIAL_TYPE = ["3", "3", "11", "12"]
# How many missing items a refusal names, and the switches that stage what
# the recipes of each setting make.
MISSING_NAMED = 5
NEEDED = f"{FLAG} needs SRO_SOCKET_ALCHEMY and {siege_engine_recipes.FLAG} needs SRO_PETS"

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



# ================
# enabled
# ================
def enabled(env=None):
	return any(build_env.switch(flag, env) for flag in (FLAG, job_equipment_import.FLAG, siege_engine_recipes.FLAG))


SPEC = later_items_import.ItemsImport(
	label=LABEL,
	flag=FLAG,
	gate=enabled,
	marker=MARKER,
	item_shard=ITEM_SHARD,
	rows=(),
	ui_symbols=CAPTIONS,
	summary_format="opensro-craft-recipes-v1",
	limits=(),
)


# ================
# socket_recipes
#
# The socket stone recipes an NPC teaches.
# ================
def socket_recipes(read):
	taught = {row[TEACHER_RECIPE] for row in read(TEACHERS)}
	return [row for row in read(RECIPES) if row[RECIPE_TAB] == SOCKET_STONE_TAB and row[RECIPE_CODE] in taught]


# ================
# select_recipes
#
# The staged rows of each table: the recipes of the switches that are on and
# the groups they name. read answers a later table's rows in service.
# ================
def select_recipes(read):
	sources = (
		(FLAG, socket_recipes),
		(job_equipment_import.FLAG, lambda later: job_equipment_import.job_recipes(later(RECIPES), RECIPE_CODE)),
		(siege_engine_recipes.FLAG, lambda later: siege_engine_recipes.siege_recipes(later(RECIPES), RECIPE_CODE)),
	)
	recipes = []
	for flag, pick in sources:
		picked = pick(read) if build_env.switch(flag) else []
		if build_env.switch(flag) and not picked:
			raise ValueError(f"the later client has no {LABEL} for {flag}")
		recipes += picked
	codes = {row[RECIPE_CODE] for row in recipes}
	materials = {row[column] for row in recipes for column in MATERIAL_GROUPS} - {items.UNUSED}
	results = {row[RESULT_GROUP] for row in recipes}
	return {
		RECIPES: recipes,
		MATERIALS: [plain_material(row) for row in group_rows(
			job_equipment_import.without_plain_pieces(read(MATERIALS), GROUP_ITEM), materials)],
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
		raise ValueError(f"{NEEDED}: the build has no {', '.join(missing[:MISSING_NAMED])}")


# ================
# shown_names
#
# The columns of a recipe's own name and, when it makes one of several, of
# what the window shows for them.
# ================
def shown_names(row):
	return (RECIPE_NAME, RECIPE_MAKES) if row[RESULT_MODE] == ONE_RESULT else (RECIPE_NAME,)


# ================
# switched_spec
#
# SPEC with the items and words of the switches that are on.
# ================
def switched_spec():
	rows = ((MATERIAL, MATERIAL_TYPE),) if build_env.switch(FLAG) else ()
	if siege_engine_recipes.enabled():
		rows += siege_engine_recipes.ROWS
	words = job_equipment_import.CAPTIONS if build_env.switch(job_equipment_import.FLAG) else ()
	return replace(SPEC, rows=rows, ui_symbols=CAPTIONS + tuple(word for word in words if word not in CAPTIONS))


# ================
# add_craft_recipes
#
# The pass the variant builder runs after the socket stones and the job
# equipment: stage the recipes' materials and scrolls, the recipes' names, the
# window's words and the four tables, or (every switch off) reap a previous
# import. Port-only, not native.
# ================
def add_craft_recipes(native, output, v1696_root=None):
	selected = read_recipes(v1696_root) if enabled() else {}
	names = [row[column] for row in selected.get(RECIPES, ()) for column in shown_names(row)]
	summary = later_items_import.add_items(switched_spec(), native, output, v1696_root, extra_texts=names)
	with game_tree.variant_tree(Path(native).resolve(), Path(output).resolve()) as variant:
		for name in TABLES:
			variant_tables.remove_file(variant, name)
		if not summary["enabled"]:
			return summary
		refuse_unstaged_items(variant, selected)
		for name in TABLES:
			variant.write(variant_tables.text_path(name), variant_tables.encode_rows(selected[name]))
	return {**summary, "recipes": len(selected[RECIPES])}
