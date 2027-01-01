/*
===========================================================================

craft-recipes.mjs - opens the three craft windows for the gallery and tests

The windows need the shard's recipes, and the lessons an NPC that teaches one
(#4575). Shared by entry-recipes.mjs and tests/helpers/ui-panel-scenarios.mjs.

===========================================================================
*/

const TEACHER = 19;
const TEACHER_CODE = "NPC_CH_ACCESSORY";
const BAG_SLOT = 13;
const ICON = "item/etc/hp_potion_01.ddj";
const MATERIAL = { refObjId: 41100, name: "Artisan's Magic Stone", icon: ICON, amount: 2 };
const STONE = { refObjId: 41000, name: "Socket Stone of Block (Least)", icon: ICON, amount: 1, chance: 0.5 };

/** @typedef {{ state: any, ui: { event: ( event: any ) => void } }} Fixture */

/*
================
crafter

A character who learned one recipe and holds its material.
================
*/
/** @param {Fixture} f */
function crafter( f ) {
	const { name } = STONE;
	Object.assign( f.state.gameplay, {
		craftRecipes: [ {
			id: 1,
			code: "MK_RC_1",
			name,
			tab: 1,
			level: 20,
			seconds: 1,
			materials: [ { one: false, items: [ MATERIAL ] } ],
			results: [ STONE ],
			lessons: { [TEACHER_CODE]: 80000 }
		} ],
		craft: { learned: [ 1 ], waits: [], batch: null },
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		inventory: [ {
			slot: BAG_SLOT,
			...MATERIAL,
			typeFlags: 0,
			quantity: 40,
			plus: 0,
			durability: 0,
			variance: "0",
			magic: []
		} ]
	} );
}

/*
================
CRAFT_OPENERS
================
*/
/** @type {Record<string, (f: Fixture, step: () => void | Promise<void>) => void | Promise<void>>} */
export const CRAFT_OPENERS = {
	"Craft recipes"( f ) {
		crafter( f );
		f.ui.event( { kind: "activate", id: "open-window:Craft recipes" } );
	},
	"Craft lesson"( f ) {
		crafter( f );
		const row = { ...f.state.entities[0], gid: TEACHER, kind: "npc", name: "Jeweler", codename: TEACHER_CODE };
		f.state.entities.push( { ...row, mountedOn: 0 } );
		f.state.gameplay.target = TEACHER;
		f.ui.event( { kind: "activate", id: "craft-lesson-open" } );
	},
	"Craft"( f ) {
		crafter( f );
		f.ui.event( { kind: "activate", id: "open-window:Craft" } );
	}
};
