/*
===========================================================================

craft-recipes.mjs - a small set of craft recipes for tests

Two socket stones an NPC teaches, shaped as the shard publishes them: one of
four elements of three degrees, and an Artisan's Magic Stone.

===========================================================================
*/

export const NPC = "NPC_CH_ACCESSORY";
export const STONE = 5000;
export const FIRE = 1010;
export const ICE = 1011;
export const FIRE_TWO = 1020;

/*
================
elements

The fire and ice elements of one degree.
================
*/
function elements( degree, amount ) {
	return [ "Fire", "Ice" ].map( ( name, kind ) => ({
		refObjId: 1000 + 10 * degree + kind,
		name: `${name} element`,
		amount,
		degree
	}) );
}

/*
================
craftRecipe
================
*/
export function craftRecipe( id, more = {} ) {
	return {
		id,
		code: "MK_RC_" + id,
		name: "Stone " + id,
		tab: 1,
		level: 20,
		seconds: 1,
		materials: [
			{ one: true, items: [ ...elements( 1, 5 ), ...elements( 2, 10 ) ] },
			{ one: false, items: [ { refObjId: STONE, name: "Magic Stone", amount: 2 } ] }
		],
		results: [ { refObjId: 6000 + id, name: "Made " + id, icon: "item\\made.ddj", amount: 1, chance: 0.5 } ],
		lessons: { [NPC]: 80000 },
		...more
	};
}

/*
================
bagRow
================
*/
export function bagRow( slot, refObjId, quantity ) {
	return /** @type {any} */ ({ slot, refObjId, quantity, plus: 0, durability: 0, variance: "0", magic: [] });
}

/*
================
craftGame

What the page holds of a character who learned the first recipe.
================
*/
export function craftGame( more = {} ) {
	return /** @type {any} */ ({
		craftRecipes: [ craftRecipe( 1 ), craftRecipe( 2, { level: 64 } ), craftRecipe( 3, { lessons: {} } ) ],
		craft: { learned: [ 1 ], waits: [], batch: null },
		inventory: [ bagRow( 13, FIRE, 40 ), bagRow( 14, STONE, 7 ), bagRow( 15, ICE, 3 ), bagRow( 16, 999, 1 ) ],
		progression: { level: 30 },
		...more
	});
}
