/*
===========================================================================

socket-skills.test.mjs - using the skills socket stones lend (#3911)

A stone in worn, unbroken equipment lends its skill: the client casts it,
binds it to the hotbar and shows it beside the item on a right-click.

===========================================================================
*/
import { bag, STONE, STONES, WEAPON, WEAPON_FLAGS, weaponBody } from "../helpers/socket-bag.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

/** @typedef {import("../../src/engine/contracts/gameplay.ts").GameplayState} GameplayState */

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { castableSkill } = await import( "../../src/engine/foundation/gameplay/lent-skills.ts" );
const { itemTooltipSockets } = await import( "../../src/engine/foundation/ui/item-tooltip-sockets.ts" );
const { quickSlotCommand, quickSlotDrag } = await import( "../../src/engine/foundation/gameplay/quickslots.ts" );

// v1.150 skilldata rows of one mastery: an attack (basic activity 2) and a passive (0).
const USED_SKILL = 3, PASSIVE_SKILL = 39;
const WORN_SLOT = 6, BAG_SLOT = 13;
const SKILL_KIND = 0x49;
const HELP = "UIIT_STT_SOCKET_N_EQUIPMENT_SKILL_HELP_TIP";
const BACK = "socket-skills:" + WORN_SLOT;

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

/*
================
page

The open Inventory window with the weapon worn. Sockets are as weaponBody's.
================
*/
/** @param {import("node:test").TestContext} t @param {readonly (readonly [number, number, number])[]} sockets */
function page( t, sockets ) {
	const source = bag( sockets, [ { refObjId: STONE, name: "Gold Stone", skills: [ USED_SKILL, PASSIVE_SKILL ] } ] );
	const commands = [], f = uiFixture( sent => commands.push( sent.command ) );
	t.after( () => f.dispose() );
	const [weapon] = source.inventory.state().inventory;
	Object.assign( f.state.gameplay, {
		skills: [],
		inventory: [ { ...weapon, slot: WORN_SLOT, name: "Sword" } ],
		inventorySlotCount: 45,
		equipmentSlotCount: 13
	} );
	let now = 0, last = null;
	const step = () => {
		for ( let i = 0; i < 20; i++ ) last = f.ui.step( f.state, now += 100 ) ?? last;
		return defined( last ).controls;
	};
	const right = id => {
		f.ui.event( { kind: "right-activate", id } );
		return step();
	};
	step();
	f.ui.event( { kind: "key", code: "KeyI" } );
	step();
	return { f, step, right, commands };
}

const find = ( controls, id ) => controls.find( c => c.id === id );

test("a right-click on the worn item opens its skills, and one on a skill uses it", t => {
	const ui = page( t, [ [ 0, STONE, 1 ], [ 1, 0, 0 ] ] );
	const controls = ui.right( "slot:" + WORN_SLOT );
	const item = defined( find( controls, "slot:" + WORN_SLOT ) ).rect, back = defined( find( controls, BACK ) );
	const skill = defined( find( controls, "skill:" + USED_SKILL ) );
	assert.equal( back.rect[0], item[0] + item[2], "beside the item" );
	assert.equal( back.rect[3], 80, "one slot for each made socket" );
	assert.ok( controls.indexOf( skill ) > controls.indexOf( back ), "the skill is over the column" );
	assert.deepEqual( [ skill.rightActivate, skill.draggable ], [ true, true ] );
	assert.deepEqual( ui.commands.filter( c => c.kind === "inventory-move" ), [], "the item stays on" );
	ui.right( "skill:" + USED_SKILL );
	assert.deepEqual( ui.commands.filter( c => c.kind === "skill" ).map( c => c.skillId ), [ USED_SKILL ] );
	assert.equal( find( ui.right( "slot:" + WORN_SLOT ), BACK ), undefined, "a second right-click closes it" );
});

test("a skill that works by itself is shown, but is neither used nor dragged", t => {
	const controls = page( t, [ [ 0, STONE, 2 ] ] ).right( "slot:" + WORN_SLOT );
	const skill = defined( find( controls, "skill:" + PASSIVE_SKILL ) );
	assert.deepEqual( [ skill.rightActivate, skill.draggable ], [ false, false ] );
});

test("the tooltip says how to use the skills only for a worn item with a stone", () => {
	const text = key => key === HELP ? "Right-click to view" : "";
	const rows = ( stone, worn ) => {
		const item =
			/** @type {import("../../src/engine/contracts/gameplay.ts").InventoryItem} */ (/** @type {unknown} */ ({
				sockets: [ { index: 0, stone, level: 1 } ]
			}));
		return itemTooltipSockets( item, text, worn ).map( row => row.value );
	};
	assert.equal( rows( STONE, true ).at( -1 ), "Right-click to view" );
	assert.equal( rows( STONE, false ).length, 1 );
	assert.equal( rows( 0, true ).length, 1 );
});

test("the skills go with the item, the avatar page and the window", t => {
	const ui = page( t, [ [ 0, STONE, 1 ] ] );
	assert.ok( find( ui.right( "slot:" + WORN_SLOT ), BACK ) );
	ui.f.ui.event( { kind: "activate", id: "equipment-view" } );
	assert.equal( find( ui.step(), BACK ), undefined, "the avatar page has no weapon slot" );
	ui.f.ui.event( { kind: "activate", id: "equipment-view" } );
	assert.ok( find( ui.step(), BACK ) );
	const worn = ui.f.state.gameplay.inventory;
	ui.f.state.gameplay = { ...ui.f.state.gameplay, inventory: [] };
	assert.equal( find( ui.step(), BACK ), undefined );
	ui.f.state.gameplay = { ...ui.f.state.gameplay, inventory: worn };
	assert.equal( find( ui.step(), BACK ), undefined, "it does not open again by itself" );
	ui.right( "slot:" + WORN_SLOT );
	for ( let i = 0; i < 2; i++ ) {
		ui.f.ui.event( { kind: "key", code: "KeyI" } );
		assert.equal( find( ui.step(), BACK ), undefined, "closing the window closes it" );
	}
});

test("a worn item without a stone comes off on a right-click, as before", t => {
	const ui = page( t, [ [ 0, 0, 0 ] ] );
	assert.equal( find( ui.right( "slot:" + WORN_SLOT ), BACK ), undefined );
	assert.equal( ui.commands.filter( c => c.kind === "inventory-move" ).length, 1 );
});
