"""
===========================================================================

siege_engine_recipes.py - what makes the catapult and the ram (v1.696, #4982).

Port-only, not native. Off unless SRO_FORTRESS_SIEGE_ENGINES is "1", "on" or
"true", the switch the server reads too.

The two siege engines and their summon scrolls are staged with the pets
(pet_import). The later client has one way to a scroll: a recipe bought from
the fortress officials and used once, and five materials the guild shops
sell. This file names those seven items and the two recipes;
craft_recipes_import stages them with the other recipes.

===========================================================================
"""
from core import build_env

FLAG = "SRO_FORTRESS_SIEGE_ENGINES"

ENGINES = ("CATAPULT", "BATTERING")
# Using a recipe scroll teaches the recipe of its own name without ITEM_.
RECIPES = tuple(f"MK_RC_FORTRESS_{engine}" for engine in ENGINES)
RECIPE_TYPE = ["3", "3", "11", "11"]
MATERIALS = tuple(f"ITEM_ETC_MK_MATERIAL_{name}" for name in ("FIRESTONE", "BLOCK", "CHAIN", "ROPE", "HAMMER"))
MATERIAL_TYPE = ["3", "3", "11", "12"]

ROWS = tuple((f"ITEM_{recipe}", RECIPE_TYPE) for recipe in RECIPES) + tuple((code, MATERIAL_TYPE) for code in MATERIALS)


# ================
# enabled
# ================
def enabled(env=None):
	return build_env.switch(FLAG, env)


# ================
# siege_recipes
#
# The two recipes of recipes, whose codename is in column code. One without
# the other refuses: its scroll would be sold and teach nothing.
# ================
def siege_recipes(recipes, code):
	found = [row for row in recipes if row[code] in RECIPES]
	if len(found) != len(RECIPES):
		raise ValueError(f"the later client has {len(found)} of the {len(RECIPES)} siege engine recipes")
	return found
