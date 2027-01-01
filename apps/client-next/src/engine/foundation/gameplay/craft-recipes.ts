/*
===========================================================================

craft-recipes.ts - the recipes a shard publishes at world entry (#4575)

Port-only, later-native (v1.696), behind the server's SRO_CRAFTING,
SRO_JOB_EQUIPMENT and SRO_FORTRESS_SIEGE_ENGINES. The later client reads its
recipes from its own tables; this one takes the list the shard runs. It is
absent on a shard without any.

===========================================================================
*/
import type { CraftItem, CraftMaterials, CraftRecipe } from "@/engine/contracts/crafting";

const MAX_RECIPES = 512;
const MAX_ITEMS = 64;
const MAX_GROUPS = 3;
// A group that takes one of many alike lists their ids alone.
const MAX_ALIKE = 1024;
const MAX_TAB = 255;
// The socket stones' page, which a server from before the pages means.
const FIRST_TAB = 1;
const MAX_ID = 0xffffffff;
const MAX_AMOUNT = 0xffff;
const MAX_TEXT = 256;
const MAX_SECONDS = 255;

type Row = Readonly<Record<string, unknown>>;

/*
================
row
================
*/
function row( value: unknown ): Row {
	if ( typeof value !== "object" || value === null ) throw Error( "Invalid craft recipe" );
	return value as Row;
}

/*
================
whole
================
*/
function whole( value: unknown, low: number, high: number ): number {
	if ( typeof value !== "number" || !Number.isInteger( value ) || value < low || value > high ) {
		throw Error( "Invalid craft recipe" );
	}
	return value;
}

/*
================
text
================
*/
function text( value: unknown ): string {
	if ( typeof value !== "string" || value.length > MAX_TEXT ) throw Error( "Invalid craft recipe" );
	return value;
}

/*
================
list
================
*/
function list( value: unknown, most: number ): readonly unknown[] {
	if ( !Array.isArray( value ) || value.length === 0 || value.length > most ) throw Error( "Invalid craft recipe" );
	return value;
}

/*
================
publishedItem
================
*/
function publishedItem( value: unknown ): CraftItem {
	const { refObjId, name, icon, amount, degree, chance } = row( value );
	if ( chance !== undefined && (typeof chance !== "number" || !(chance > 0 && chance <= 1)) ) {
		throw Error( "Invalid craft recipe" );
	}
	return {
		refObjId: whole( refObjId, 1, MAX_ID ),
		name: text( name ),
		amount: whole( amount, 1, MAX_AMOUNT ),
		...(icon === undefined ? {} : { icon: text( icon ) }),
		...(degree === undefined ? {} : { degree: whole( degree, 1, MAX_ITEMS ) }),
		...(chance === undefined ? {} : { chance })
	};
}

/*
================
alike

A group of many items under one caption, of which a piece takes one.
================
*/
function alike( caption: string, ids: unknown ): CraftMaterials {
	const items = list( ids, MAX_ALIKE ).map( id => ({ refObjId: whole( id, 1, MAX_ID ), name: caption, amount: 1 }) );
	return { one: true, caption, items };
}

/*
================
publishedMaterials
================
*/
function publishedMaterials( value: unknown ): CraftMaterials {
	const { one, items, caption, anyOf } = row( value );
	if ( anyOf !== undefined ) return alike( text( caption ), anyOf );
	return { one: one === true, items: list( items, MAX_ITEMS ).map( publishedItem ) };
}

/*
================
publishedLessons
================
*/
function publishedLessons( value: unknown ): Readonly<Record<string, number>> {
	if ( value === undefined ) return {};
	return Object.fromEntries(
		Object.entries( row( value ) ).map( ( [npc, price] ) => [ npc, whole( price, 0, Number.MAX_SAFE_INTEGER ) ] )
	);
}

/*
================
publishedRecipe
================
*/
function publishedRecipe( value: unknown ): CraftRecipe {
	const { id, code, name, tab, level, seconds, wait, materials, results, lessons } = row( value );
	return {
		id: whole( id, 1, MAX_ID ),
		code: text( code ),
		name: text( name ),
		tab: whole( tab === undefined ? FIRST_TAB : tab, FIRST_TAB, MAX_TAB ),
		level: whole( level, 0, MAX_AMOUNT ),
		seconds: whole( seconds, 0, MAX_SECONDS ),
		...(wait === undefined ? {} : { wait: whole( wait, 1, MAX_ID ) }),
		materials: list( materials, MAX_GROUPS ).map( publishedMaterials ),
		results: list( results, MAX_ITEMS ).map( publishedItem ),
		lessons: publishedLessons( lessons )
	};
}

/*
================
publishedCraftRecipes

In the order the shard lists them. A malformed list is refused whole.
================
*/
export function publishedCraftRecipes( value: unknown ): readonly CraftRecipe[] {
	return value === undefined ? [] : list( value, MAX_RECIPES ).map( publishedRecipe );
}

/*
================
craftTeacher

Whether the NPC teaches any of the recipes.
================
*/
export function craftTeacher( recipes: readonly CraftRecipe[], npc: string | undefined ): boolean {
	return npc !== undefined && recipes.some( recipe => Object.hasOwn( recipe.lessons, npc ) );
}
