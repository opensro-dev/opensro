/*
===========================================================================

craft-hud.ts - the state of the three craft windows (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING. An NPC's
lesson window teaches recipes for gold; the recipes window lists the learned
ones; the craft window makes the chosen one from the materials put into its
slots. The rules are foundation/ui/craft-staging.ts and craft-list.ts, the
drawing craft-windows.ts, and the running batch the worker's (crafting.ts).

===========================================================================
*/
import type { CraftCommand, CraftRecipe } from "@/engine/contracts/crafting";
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiEvent, UiRect } from "@/engine/contracts/ui";
import {
	CRAFT_COUNT_LENGTH,
	CRAFT_FEWER,
	CRAFT_FOLD,
	CRAFT_GIVE,
	CRAFT_HIDE_KNOWN,
	CRAFT_LEARN,
	CRAFT_LEARN_NO,
	CRAFT_LEARN_YES,
	CRAFT_LESSON_OPEN,
	CRAFT_LESSON_PANEL,
	CRAFT_MAKE,
	CRAFT_MAKE_ALL,
	CRAFT_MORE,
	CRAFT_PANEL,
	CRAFT_ROW,
	CRAFT_SCROLL,
	CRAFT_SLOT,
	CRAFT_STOP,
	CRAFT_USE,
	craftListRows,
	learnedCraftRecipes,
	taughtCraftRecipes
} from "@/engine/foundation/ui/craft-list";
import {
	type CraftPlacement,
	craftPieces,
	heldCraftPlacements,
	placeCraftItem
} from "@/engine/foundation/ui/craft-staging";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import { dragRow } from "@/engine/foundation/ui/row-drag";
import { tooltipFormat } from "@/engine/foundation/ui/tooltip-rows";
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";

const NO_RECIPE = "UIIT_MSG_MK_ERR_NOT_CHOICE_RECIPE";
const KNOWN_ALREADY = "UIIT_MSG_MK_ERR_ALREADY_LEARNED_RECIPE";
const NONE_LEARNED = "UIIT_MSG_MK_ERR_NOTEXITS_RC";
const NO_MATERIALS = "UIIT_MSG_MK_ERR_CONDITION";
const CRAFTING_NOW = "UIIT_MSG_MK_ERR_CANT_ACTION";
const NOT_A_NUMBER = /\D/g;
const NOTHING_PLACED: readonly CraftPlacement[] = [];
const NO_RECIPES: readonly CraftRecipe[] = [];
const NOTHING = {};

/*
================
CraftPress

What a click asks of the HUD: a request to send, a line to print, a window to
open.
================
*/
export interface CraftPress {
	readonly command?: CraftCommand;
	readonly refusal?: string;
	readonly open?: typeof CRAFT_PANEL | typeof CRAFT_LESSON_PANEL;
}

/*
================
CraftTeacher
================
*/
export interface CraftTeacher {
	readonly gid: number;
	readonly name: string;
	readonly codename: string;
}

interface DrawnList {
	readonly rect: UiRect;
	readonly page: number;
	readonly travel: number | undefined;
}

/*
================
createCraftHud
================
*/
export function createCraftHud() {
	let chosen: number | null = null, placed = NOTHING_PLACED, count = "1";
	let teacher: CraftTeacher | null = null, hideKnown = false, asking = false;
	// The list on show; the recipes and lesson windows never stand together.
	let picked: number | null = null, firstRow = 0, drawn: DrawnList | null = null;
	// The pages the player folded or opened (craftListRows).
	let turned: ReadonlySet<number> = new Set();

	/*
	================
	listed
	================
	*/
	function listed( game: GameplayState | null | undefined ): readonly CraftRecipe[] {
		if ( !game?.craft || !game.craftRecipes ) return NO_RECIPES;
		return teacher ?
			taughtCraftRecipes( game.craftRecipes, game.craft, teacher.codename, hideKnown ) :
			learnedCraftRecipes( game.craftRecipes, game.craft );
	}

	/*
	================
	pickedRecipe
	================
	*/
	function pickedRecipe( game: GameplayState | null | undefined ): CraftRecipe | undefined {
		return listed( game ).find( recipe => recipe.id === picked );
	}

	/*
	================
	chosenRecipe
	================
	*/
	function chosenRecipe( game: GameplayState | null | undefined ): CraftRecipe | undefined {
		return game?.craftRecipes?.find( recipe => recipe.id === chosen );
	}

	/*
	================
	scrollTo
	================
	*/
	function scrollTo( row: number, game: GameplayState | null | undefined ) {
		const last = Math.max( 0, craftListRows( listed( game ), turned ).length - (drawn?.page ?? 0) );
		firstRow = Math.min( last, Math.max( 0, row ) );
	}

	/*
	================
	showList

	Opens the list from its top: an NPC's lessons, or what is learned.
	================
	*/
	function showList( npc: CraftTeacher | null ) {
		teacher = npc;
		picked = drawn = null;
		turned = new Set();
		asking = hideKnown = false;
		firstRow = 0;
	}

	/*
	================
	makePieces

	All asks for as many as the placed stacks make.
	================
	*/
	function makePieces( game: GameplayState, all: boolean ): CraftPress {
		const recipe = chosenRecipe( game );
		if ( !recipe ) return { refusal: NO_RECIPE };
		const most = craftPieces( recipe, placed, game.inventory );
		if ( !most ) return { refusal: NO_MATERIALS };
		const pieces = all ? most : Math.min( most, Math.max( 1, Number( count ) ) );
		count = String( pieces );
		return {
			command: { kind: "craft-start", recipe: recipe.id, slots: placed.map( row => row.slot ), count: pieces }
		};
	}

	/*
	================
	learn
	================
	*/
	function learn( game: GameplayState ): CraftPress {
		const recipe = pickedRecipe( game );
		asking = false;
		return recipe && teacher ?
			{ command: { kind: "craft-learn", gid: teacher.gid, recipe: recipe.id } } :
			NOTHING;
	}

	/*
	================
	askLesson

	The price is asked first, unless the recipe is learned already.
	================
	*/
	function askLesson( game: GameplayState ): CraftPress {
		const recipe = pickedRecipe( game );
		if ( !recipe ) return { refusal: NO_RECIPE };
		if ( game.craft?.learned.includes( recipe.id ) ) return { refusal: KNOWN_ALREADY };
		asking = true;
		return NOTHING;
	}

	/*
	================
	choosePicked
	================
	*/
	function choosePicked( game: GameplayState ): CraftPress {
		const recipe = pickedRecipe( game );
		if ( !recipe ) return { refusal: listed( game ).length ? NO_RECIPE : NONE_LEARNED };
		if ( recipe.id !== chosen ) placed = NOTHING_PLACED;
		chosen = recipe.id;
		count = "1";
		return { open: CRAFT_PANEL };
	}

	/*
	================
	give
	================
	*/
	function give( item: InventoryItem | undefined, game: GameplayState ): CraftPress {
		if ( !item ) return NOTHING;
		const step = placeCraftItem( chosenRecipe( game ), placed, item );
		placed = step.placed;
		return step.refusal ? { refusal: step.refusal } : NOTHING;
	}

	/*
	================
	pressIdle

	The craft window's controls while nothing is being made.
	================
	*/
	function pressIdle( id: string, game: GameplayState ): CraftPress {
		const slot = Number( id.slice( id.indexOf( ":" ) + 1 ) );
		if ( id.startsWith( CRAFT_GIVE ) ) return give( game.inventory.find( item => item.slot === slot ), game );
		if ( id.startsWith( CRAFT_SLOT ) ) return takeOut( slot );
		if ( id === CRAFT_MORE || id === CRAFT_FEWER ) return step( id === CRAFT_MORE ? 1 : -1, game );
		return makePieces( game, id === CRAFT_MAKE_ALL );
	}

	/*
	================
	pressCraft

	The craft window's own controls. A running batch only stops.
	================
	*/
	function pressCraft( id: string, game: GameplayState ): CraftPress | null {
		if ( id === CRAFT_STOP ) return { command: { kind: "craft-stop" } };
		const known = id.startsWith( CRAFT_GIVE ) || id.startsWith( CRAFT_SLOT ) || id === CRAFT_MORE ||
			id === CRAFT_FEWER || id === CRAFT_MAKE || id === CRAFT_MAKE_ALL;
		if ( !known ) return null;
		return game.craft?.batch ? { refusal: CRAFTING_NOW } : pressIdle( id, game );
	}

	/*
	================
	takeOut
	================
	*/
	function takeOut( slot: number ): CraftPress {
		placed = placed.filter( row => row.slot !== slot );
		return NOTHING;
	}

	/*
	================
	step
	================
	*/
	function step( by: number, game: GameplayState ): CraftPress {
		const recipe = chosenRecipe( game );
		const most = recipe ? craftPieces( recipe, placed, game.inventory ) : 0;
		count = String( Math.max( 1, Math.min( most, Number( count ) + by ) ) );
		return NOTHING;
	}

	/*
	================
	fold
	================
	*/
	function fold( page: number ) {
		const next = new Set( turned );
		if ( !next.delete( page ) ) next.add( page );
		turned = next;
	}

	/*
	================
	pressList

	The controls of the list on show.
	================
	*/
	function pressList( id: string, game: GameplayState ): CraftPress | null {
		const { up, down } = verticalScrollIds( CRAFT_SCROLL );
		if ( id === CRAFT_USE ) return choosePicked( game );
		if ( id === CRAFT_LEARN_YES ) return learn( game );
		if ( id === CRAFT_LEARN ) return askLesson( game );
		if ( id === CRAFT_LEARN_NO ) asking = false;
		else if ( id.startsWith( CRAFT_ROW ) ) picked = Number( id.slice( CRAFT_ROW.length ) );
		else if ( id.startsWith( CRAFT_FOLD ) ) fold( Number( id.slice( CRAFT_FOLD.length ) ) );
		else if ( id === CRAFT_HIDE_KNOWN ) hideKnown = !hideKnown;
		else if ( id === up || id === down ) firstRow = Math.round( firstRow ) + (id === up ? -1 : 1);
		else return null;
		scrollTo( firstRow, game );
		return NOTHING;
	}

	/*
	================
	thumbDragged
	================
	*/
	function thumbDragged( dy: number, game: GameplayState | null | undefined ) {
		const range = craftListRows( listed( game ), turned ).length - (drawn?.page ?? 0);
		firstRow = dragRow( firstRow, dy, Math.max( 0, range ), drawn?.travel ?? 0 );
	}

	return {
		/*
		================
		state
		================
		*/
		state( game: GameplayState | null | undefined ) {
			return {
				recipe: chosenRecipe( game ),
				placed,
				count,
				teacher,
				hideKnown,
				rows: craftListRows( listed( game ), turned ),
				picked,
				firstRow: Math.round( firstRow )
			};
		},
		/*
		================
		press

		Null for a control of another window.
		================
		*/
		press( id: string, game: GameplayState | null | undefined, npc: CraftTeacher | null ): CraftPress | null {
			if ( !game?.craft ) return null;
			if ( id !== CRAFT_LESSON_OPEN ) return pressCraft( id, game ) ?? pressList( id, game );
			showList( npc );
			return npc ? { open: CRAFT_LESSON_PANEL } : NOTHING;
		},
		/*
		================
		pointer

		The wheel over the list and its thumb.
		================
		*/
		pointer( event: UiEvent, game: GameplayState | null | undefined ): boolean {
			if ( event.kind === "scroll" ) {
				if ( !drawn || !containsPoint( drawn.rect, event.x, event.y ) ) return false;
				scrollTo( Math.round( firstRow ) + Math.sign( event.delta ), game );
				return true;
			}
			const thumb = verticalScrollIds( CRAFT_SCROLL ).thumb;
			if ( event.kind !== "drag" && event.kind !== "drag-end" || event.id !== thumb ) return false;
			if ( event.kind === "drag" ) thumbDragged( event.dy, game );
			return true;
		},
		/*
		================
		edit
		================
		*/
		edit( value: string ) {
			count = value.replace( NOT_A_NUMBER, "" ).slice( 0, CRAFT_COUNT_LENGTH );
		},
		/*
		================
		noteDrawn
		================
		*/
		noteDrawn( list: DrawnList | null ) {
			drawn = list;
		},
		/*
		================
		question

		The lesson's price, asked before the gold is paid.
		================
		*/
		question( game: GameplayState | null | undefined, copy: ( key: string ) => string ) {
			const recipe = asking && teacher ? pickedRecipe( game ) : undefined;
			if ( !recipe || !teacher ) return null;
			return {
				title: copy( "UIIT_STT_CONFIRM_BOX" ),
				lines: [
					recipe.name,
					copy( "UIIT_STT_MK_RC_LEARN" ),
					tooltipFormat( copy( "UIIT_STT_MK_RC_LEARN_1" ), recipe.lessons[teacher.codename] ?? 0 )
				],
				yes: CRAFT_LEARN_YES,
				no: CRAFT_LEARN_NO
			};
		},
		/*
		================
		panelChanged

		The recipes window starts at the top of what is learned. Leaving the
		craft window ends its batch and empties its slots, and leaving an NPC's
		window forgets the NPC. The worker knows whether a batch runs: one
		started a moment ago is not in the game's state yet.
		================
		*/
		panelChanged(
			from: string | null,
			to: string | null,
			game: GameplayState | null | undefined
		): CraftCommand | null {
			if ( to !== CRAFT_LESSON_PANEL ) showList( null );
			if ( from !== CRAFT_PANEL ) return null;
			placed = NOTHING_PLACED;
			return game?.craft ? { kind: "craft-stop" } : null;
		},
		/*
		================
		reconcile

		A stack that left the bag leaves its slot.
		================
		*/
		reconcile( inventory: readonly InventoryItem[] ) {
			placed = heldCraftPlacements( placed, inventory );
		},
		/*
		================
		reset
		================
		*/
		reset() {
			showList( null );
			chosen = null;
			placed = NOTHING_PLACED;
			count = "1";
		}
	};
}
