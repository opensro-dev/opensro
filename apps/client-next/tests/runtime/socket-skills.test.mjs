/*
===========================================================================

socket-skills.test.mjs - using the skills socket stones lend (#3911)

A stone in worn, unbroken equipment lends its skill: the client casts it,
binds it to the hotbar and offers the right-click hint in the tooltip.

===========================================================================
*/
import { STONE, STONES, WEAPON, WEAPON_FLAGS, weaponBody } from "../helpers/socket-bag.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

/** @typedef {import("../../src/engine/contracts/gameplay.ts").GameplayState} GameplayState */

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { castableSkill } = await import( "../../src/engine/foundation/gameplay/lent-skills.ts" );
const { itemTooltipSockets } = await import( "../../src/engine/foundation/ui/item-tooltip-sockets.ts" );
const { quickSlotCommand, quickSlotDrag } = await import( "../../src/engine/foundation/gameplay/quickslots.ts" );

// An active attack from v1.150 skilldata.
const USED_SKILL = 3;
const WORN_SLOT = 6, BAG_SLOT = 13;
const SKILL_KIND = 0x49;
const HELP = "UIIT_STT_SOCKET_N_EQUIPMENT_SKILL_HELP_TIP";

/*
================
holder

A character with nothing learned and one socketed item.
================
*/
/** @param {number} slot @param {number} durability */
function holder( slot, durability = 60 ) {
	const sockets = [ { index: 0, stone: STONE, level: 1, skill: USED_SKILL } ];
	return /** @type {GameplayState} */ (/** @type {unknown} */ ({
		skills: [],
		inventory: [ { slot, durability, sockets } ]
	}));
}

test("a stone lends its skill from worn, unbroken equipment only", () => {
	assert.equal( castableSkill( holder( WORN_SLOT ), USED_SKILL ), true );
	assert.equal( castableSkill( holder( WORN_SLOT ), USED_SKILL + 1 ), false );
	assert.equal( castableSkill( holder( WORN_SLOT, 0 ), USED_SKILL ), false, "a broken item lends nothing" );
	assert.equal( castableSkill( holder( BAG_SLOT ), USED_SKILL ), false, "a carried item lends nothing" );
	assert.equal( castableSkill( holder( -1 ), USED_SKILL ), false, "a missing slot is not worn" );
	const drag = quickSlotDrag( "skill:" + USED_SKILL, 3, holder( WORN_SLOT ) );
	assert.equal( drag?.payload, USED_SKILL );
	assert.equal( quickSlotDrag( "skill:" + USED_SKILL, 3, holder( BAG_SLOT ) ), null );
	const binding = { slot: 3, kind: SKILL_KIND, payload: USED_SKILL };
	assert.deepEqual( quickSlotCommand( binding, holder( WORN_SLOT ) ), { kind: "skill", skillId: USED_SKILL } );
	assert.equal( quickSlotCommand( binding, holder( BAG_SLOT ) ), null );
});

/*
================
session

A session wearing the socketed weapon, or carrying it, on a shard that lists
its stones or does not.
================
*/
/** @param {{ slot?: number; listed?: boolean; }} options */
function session( { slot = WORN_SLOT, listed = true } = {} ) {
	const game = createGameplay( () => {} );
	const local = /** @type {import("../../src/engine/contracts/world.ts").EntityState} */ ({
		gid: 7,
		refObjId: 1907,
		kind: "local-player",
		name: "wearer",
		regionId: 257,
		x: 100,
		y: 0,
		z: 100,
		heading: 0
	});
	game.bootstrap( {
		simulationProtocolVersion: 1,
		character: { skills: [] },
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refSkillSnapshot: [],
		refItemSnapshot: [ { refObjId: WEAPON, typeFlags: WEAPON_FLAGS } ],
		equipItems: [ { slot, refObjId: WEAPON, body: weaponBody( [ [ 0, STONE, 2 ] ] ) } ],
		...(listed ? { socketStones: STONES } : {})
	} );
	game.seed( local );
	return () => game.command( { kind: "quickslot-bind", slot: 0, skillId: 2 }, 0, undefined, local );
}

test("the session takes a worn stone's skill as learned, and only on a shard with the setting", () => {
	assert.doesNotThrow( session() );
	assert.throws( session( { slot: BAG_SLOT } ), /not learned/ );
	assert.throws( session( { listed: false } ), /not learned/ );
});

test("the tooltip offers the column only while the item lends a skill", () => {
	const text = key => key === HELP ? "Right-click to view" : "";
	const rows = ( stone, worn, durability = 60 ) => {
		const item =
			/** @type {import("../../src/engine/contracts/gameplay.ts").InventoryItem} */ (/** @type {unknown} */ ({
				slot: WORN_SLOT,
				durability,
				sockets: [ { index: 0, stone, level: 1, skill: stone ? USED_SKILL : undefined } ]
			}));
		return itemTooltipSockets( item, text, worn ).map( row => row.value );
	};
	assert.equal( rows( STONE, true ).at( -1 ), "Right-click to view" );
	assert.equal( rows( STONE, false ).length, 1 );
	assert.equal( rows( STONE, true, 0 ).length, 1 );
	assert.equal( rows( 0, true ).length, 1 );
});
