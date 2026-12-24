/*
===========================================================================

socket-skills-ui.test.mjs - right-click on socketed gear in the rendered inventory

The window fixture reads the published HUD. The rules and session tests
in socket-skills.test.mjs run without the game assets.

===========================================================================
*/
import { bag, STONE } from "../helpers/socket-bag.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";
import { defined } from "../helpers/defined.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { itemTooltipSockets } = await import( "../../src/engine/foundation/ui/item-tooltip-sockets.ts" );

// v1.150 skilldata rows of one mastery: an attack (basic activity 2) and a passive (0).
const USED_SKILL = 3, PASSIVE_SKILL = 39;
const WORN_SLOT = 6;
const BACK = "socket-skills:" + WORN_SLOT;

/*
================
page

The open Inventory window with the weapon worn. Sockets are as weaponBody's.
================
*/
/** @param {import("node:test").TestContext} t @param {readonly (readonly [number, number, number])[]} sockets */
function page( t, sockets, listed = true ) {
	const stones = [ { refObjId: STONE, name: "Gold Stone", skills: [ USED_SKILL, PASSIVE_SKILL ] } ];
	const source = bag( sockets, listed ? stones : [] );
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

test("a saved stone on a shard with sockets off leaves right-click free to unequip", t => {
	const ui = page( t, [ [ 0, STONE, 1 ] ], false );
	const item = defined( ui.f.state.gameplay.inventory[0] );
	assert.equal( item.sockets?.[0]?.stone, STONE );
	assert.equal( item.sockets?.[0]?.skill, undefined );
	assert.equal( find( ui.right( "slot:" + WORN_SLOT ), BACK ), undefined );
	assert.equal( ui.commands.filter( c => c.kind === "inventory-move" ).length, 1 );
	assert.equal( itemTooltipSockets( item, key => key, true ).length, 1 );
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
