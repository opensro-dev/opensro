/*
===========================================================================

craft-list.ts - the names and lists of the three craft windows (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING,
SRO_JOB_EQUIPMENT and SRO_FORTRESS_SIEGE_ENGINES. The recipes window lists
what the character knows, an NPC's lesson window what that NPC teaches; both
fold each page under its title. The state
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
export const CRAFT_FOLD = "craft-fold:";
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

// The titles of the later client's pages of recipes, by page. The socket
// stones' is the first; there is no page 0.
const SOCKET_STONES = 1;
const PAGE_TITLES = [
	"",
	"UIIT_STT_ALCHEMY",
	"UIIT_STT_MK_RC_MATERIAL",
	"UIIT_STT_TRADE_HUNTER_WEAPON",
	"UIIT_STT_TRADE_HUNTER_ARMOR",
	"UIIT_STT_TRADE_HUNTER_ACCESSARY",
	"UIIT_STT_TRADE_THIEF_WEAPON",
	"UIIT_STT_TRADE_THIEF_ARMOR",
	"UIIT_STT_TRADE_THIEF_ACCESSARY",
	// The later client has no title for the siege engines' page.
	"UIIT_PORT_CRAFT_SIEGE"
] as const;

/*
================
CraftPage

The title a page's recipes fold under, as a text key.
================
*/
export interface CraftPage {
	readonly page: number;
	readonly title: string;
	readonly folded: boolean;
}

export type CraftListRow = CraftRecipe | CraftPage;

/*
================
isCraftPage
================
*/
export function isCraftPage( row: CraftListRow ): row is CraftPage {
	return "page" in row;
}

/*
================
craftPage
================
*/
function craftPage( page: number, folded: boolean ): CraftPage {
	return { page, title: PAGE_TITLES[page] ?? PAGE_TITLES[SOCKET_STONES], folded };
}

/*
================
craftListRows

Each page's title and, unless it is folded, its recipes. A single page starts
open and several start folded; turned holds the ones the player changed. An
empty list keeps the first page's title.
================
*/
export function craftListRows( recipes: readonly CraftRecipe[], turned: ReadonlySet<number> ): readonly CraftListRow[] {
	if ( !recipes.length ) return [ craftPage( SOCKET_STONES, turned.has( SOCKET_STONES ) ) ];
	const pages = [ ...new Set( recipes.map( recipe => recipe.tab ) ) ];
	return pages.flatMap( page => {
		const title = craftPage( page, turned.has( page ) !== pages.length > 1 );
		return title.folded ? [ title ] : [ title, ...recipes.filter( recipe => recipe.tab === page ) ];
	} );
}

/*
================
craftWaitMs

How long the recipe cannot be crafted yet; 0 when it can.
================
*/
export function craftWaitMs( state: CraftState, recipe: number, nowMs: number ): number {
	const endsAtMs = state.waits.find( wait => wait.recipe === recipe )?.endsAtMs ?? 0;
	return Math.max( 0, endsAtMs - nowMs );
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
