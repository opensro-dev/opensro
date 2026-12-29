/*
===========================================================================

craft-list.ts - the names and lists of the three craft windows (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING. The
recipes window lists what the character learned, an NPC's lesson window what
that NPC teaches; both fold under one title. The state
(runtime/ui/hud/craft-hud.ts) and the drawers share the control ids here.

===========================================================================
*/
import type { CraftRecipe, CraftState } from "@/engine/contracts/crafting";

export const CRAFT_RECIPES_PANEL = "Craft recipes";
export const CRAFT_PANEL = "Craft";
export const CRAFT_LESSON_PANEL = "Craft lesson";

// Every control of the three windows, so one click handler takes them all.
export const CRAFT_ID = "craft-";
export const CRAFT_LESSON_OPEN = "craft-lesson-open";
export const CRAFT_FOLD = "craft-fold";
export const CRAFT_ROW = "craft-row:";
export const CRAFT_SCROLL = "craft-scroll";
export const CRAFT_USE = "craft-use";
export const CRAFT_HIDE_KNOWN = "craft-hide-known";
export const CRAFT_LEARN = "craft-learn";
export const CRAFT_LEARN_YES = "craft-learn-yes";
export const CRAFT_LEARN_NO = "craft-learn-no";
export const CRAFT_GIVE = "craft-give:";
export const CRAFT_SLOT = "craft-slot:";
export const CRAFT_EMPTY_SLOT = "craft-empty:";
export const CRAFT_COUNT = "craft-count";
export const CRAFT_MORE = "craft-more";
export const CRAFT_FEWER = "craft-fewer";
export const CRAFT_MAKE = "craft-make";
export const CRAFT_MAKE_ALL = "craft-make-all";
export const CRAFT_STOP = "craft-stop";

export const CRAFT_COUNT_LENGTH = 3;

/*
================
isCraftPanel
================
*/
export function isCraftPanel( panel: string ): boolean {
	return panel === CRAFT_RECIPES_PANEL || panel === CRAFT_LESSON_PANEL || panel === CRAFT_PANEL;
}

/*
================
CraftListRow

A recipe's row, or null for the title every recipe folds under.
================
*/
export type CraftListRow = CraftRecipe | null;

/*
================
craftListRows
================
*/
export function craftListRows( recipes: readonly CraftRecipe[], folded: boolean ): readonly CraftListRow[] {
	return folded || !recipes.length ? [ null ] : [ null, ...recipes ];
}

/*
================
learnedCraftRecipes
================
*/
export function learnedCraftRecipes( recipes: readonly CraftRecipe[], state: CraftState ): readonly CraftRecipe[] {
	return recipes.filter( recipe => state.learned.includes( recipe.id ) );
}

/*
================
taughtCraftRecipes

What an NPC teaches, without the known ones when they are hidden.
================
*/
export function taughtCraftRecipes(
	recipes: readonly CraftRecipe[],
	state: CraftState,
	npc: string,
	hideKnown: boolean
): readonly CraftRecipe[] {
	return recipes.filter( recipe =>
		Object.hasOwn( recipe.lessons, npc ) && !(hideKnown && state.learned.includes( recipe.id ))
	);
}
