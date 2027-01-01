/*
===========================================================================

craft-staging.ts - what the craft window's slots hold (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING. The
player puts one stack of each material into the window's six slots. The
rules are the later client's own (0xee07e0 to 0xee0f01): one stack of an
item, and one kind of element. The server reads the stacks again for every
piece (item/alchemy/craft.go); this only refuses what can never be made.

===========================================================================
*/
import type { CraftItem, CraftMaterials, CraftRecipe } from "@/engine/contracts/crafting";
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { tooltipFormat } from "./tooltip-rows";

export const CRAFT_SLOTS = 6;
// The request counts its pieces in one byte; the later client stops here.
export const CRAFT_MOST_PIECES = 250;
const FIRST_BAG_SLOT = 13;

const NO_RECIPE = "UIIT_MSG_MK_ERR_NOT_CHOICE_RECIPE";
const WRONG_MATERIAL = "UIIT_MSG_MK_ERR_WRONG_MATERAL";
const PLACED_ALREADY = "UIIT_MSG_MK_ERR_CANT_ON_SLOT";
const ONE_ELEMENT = "UIIT_MSG_MK_ERR_ELEMENT_MISMATCH";
const ELEMENT_NAME = "UIIT_PORT_CRAFT_ELEMENT";
const ITEM_LINE = "%s ( %d / %d )";

/*
================
CraftPlacement

A bag slot in the window, with what lay in it when it was put there.
================
*/
export interface CraftPlacement {
	readonly slot: number;
	readonly refObjId: number;
}

export interface CraftStagingStep {
	readonly placed: readonly CraftPlacement[];
	readonly refusal?: string;
}

/*
================
holds
================
*/
function holds( group: CraftMaterials, placed: readonly CraftPlacement[] ): boolean {
	return group.items.some( item => placed.some( row => row.refObjId === item.refObjId ) );
}

/*
================
placeCraftItem
================
*/
export function placeCraftItem(
	recipe: CraftRecipe | undefined,
	placed: readonly CraftPlacement[],
	item: Pick<InventoryItem, "slot" | "refObjId">
): CraftStagingStep {
	if ( !recipe ) return { placed, refusal: NO_RECIPE };
	const group = recipe.materials.find( row => row.items.some( one => one.refObjId === item.refObjId ) );
	if ( !group || item.slot < FIRST_BAG_SLOT ) return { placed, refusal: WRONG_MATERIAL };
	if ( placed.length === CRAFT_SLOTS || placed.some( row => row.refObjId === item.refObjId ) ) {
		return { placed, refusal: PLACED_ALREADY };
	}
	if ( group.one && holds( group, placed ) ) {
		return { placed, refusal: group.items[0]?.degree ? ONE_ELEMENT : PLACED_ALREADY };
	}
	return { placed: [ ...placed, { slot: item.slot, refObjId: item.refObjId } ] };
}

/*
================
heldCraftPlacements

The slots whose stack still lies where it was taken from. The same list when
nothing changed.
================
*/
export function heldCraftPlacements(
	placed: readonly CraftPlacement[],
	inventory: readonly InventoryItem[]
): readonly CraftPlacement[] {
	const kept = placed.filter( row =>
		inventory.some( item => item.slot === row.slot && item.refObjId === row.refObjId )
	);
	return kept.length === placed.length ? placed : kept;
}

/*
================
craftPieces

How many pieces the placed stacks make; 0 while a material is missing. A recipe
with a wait makes one.
================
*/
export function craftPieces(
	recipe: CraftRecipe,
	placed: readonly CraftPlacement[],
	inventory: readonly InventoryItem[]
): number {
	const pieces = ( item: CraftItem ) => {
		const slot = placed.find( row => row.refObjId === item.refObjId )?.slot;
		const stack = inventory.find( row => row.slot === slot );
		return Math.floor( (stack?.quantity ?? 0) / item.amount );
	};
	const groups = recipe.materials.map( group => {
		const counts = group.items.map( pieces );
		return group.one ? Math.max( ...counts ) : Math.min( ...counts );
	} );
	return Math.min( recipe.wait ? 1 : CRAFT_MOST_PIECES, ...groups );
}

/*
================
CraftMaterialLine
================
*/
export interface CraftMaterialLine {
	readonly text: string;
	readonly enough: boolean;
}

/*
================
elementLines

One line per degree of a group of elements, as the later client groups them
(0xee4eff). Its line counts all four elements together, though a piece takes
only one of them: the port counts the one the bag has the most of.
================
*/
function elementLines(
	items: readonly CraftItem[],
	have: ( item: CraftItem ) => number,
	copy: ( key: string ) => string
) {
	const degrees = [ ...new Set( items.map( item => item.degree ) ) ];
	return degrees.map( degree => {
		const same = items.filter( item => item.degree === degree );
		return {
			name: tooltipFormat( copy( ELEMENT_NAME ), degree ?? 0 ),
			need: same[0]!.amount,
			count: Math.max( ...same.map( have ) )
		};
	} );
}

/*
================
groupLines

One line for a group of many alike, which counts them all; elements by
degree; else one for each item.
================
*/
function groupLines(
	{ one, caption, items }: CraftMaterials,
	have: ( item: CraftItem ) => number,
	copy: ( key: string ) => string
) {
	if ( caption ) {
		return [ { name: copy( caption ), need: 1, count: items.reduce( ( sum, item ) => sum + have( item ), 0 ) } ];
	}
	if ( one && items[0]?.degree ) return elementLines( items, have, copy );
	return items.map( item => ({ name: item.name, need: item.amount, count: have( item ) }) );
}

/*
================
craftMaterialLines
================
*/
export function craftMaterialLines(
	recipe: CraftRecipe,
	inventory: readonly InventoryItem[],
	copy: ( key: string ) => string
): readonly CraftMaterialLine[] {
	const have = ( item: CraftItem ) =>
		inventory.reduce(
			( sum, row ) => sum + (row.slot >= FIRST_BAG_SLOT && row.refObjId === item.refObjId ? row.quantity : 0),
			0
		);
	const rows = recipe.materials.flatMap( group => groupLines( group, have, copy ) );
	return rows.map( ( { name, need, count } ) => ({
		text: tooltipFormat( ITEM_LINE, name, count, need ),
		enough: count >= need
	}) );
}
