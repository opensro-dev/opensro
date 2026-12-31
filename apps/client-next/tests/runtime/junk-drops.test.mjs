/*
===========================================================================

junk-drops.test.mjs - tests for the Experimental junk row: ground-item.ts,
entities.ts, pickup-nearest.ts, ground-item-label.ts, character-selection.ts

Port-only, custom: a plain drop is stamped hidden while the row is on, and
every reader that shows or picks a drop passes a hidden one by.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { junkDrop, nearestGroundItem } = await import( "../../src/engine/foundation/gameplay/ground-item.ts" );
const { nearestPickable } = await import( "../../src/engine/foundation/gameplay/pickup-nearest.ts" );
const { groundItemNameVisible } = await import( "../../src/engine/foundation/ui/ground-item-label.ts" );
const { createCharacterSelection } = await import( "../../src/engine/foundation/animation/character-selection.ts" );
const { experimentalOptions, experimentalGameplay } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);
const { createWorldCore } = await import( "../../src/engine/runtime/simulation/worker/session/world/core.ts" );
const { createEntities } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/entities.ts"
);

const REGION = 0x6b4f;
const POTION_REF = 5, ELIXIR_REF = 6, LATER_REF = 7;
const POTION_TYPE = 0x8ec, ELIXIR_TYPE = 0x0d6c;
const SINGLE_SPAWN = 0x30d7, LOCAL_GID = 0x32a6, ACTION_REQUEST = 0x72cd;

/*
================
dropRow

One unowned expendable drop (decodeGroundItem, band 0x60).
================
*/
function dropRow( /** @type {number} */ refObjId, /** @type {number} */ gid ) {
	const row = Buffer.alloc( 27 );
	row.writeUInt32LE( refObjId, 0 );
	row.writeUInt32LE( gid, 4 );
	row.writeUInt16LE( REGION, 8 );
	row.writeFloatLE( 10, 10 );
	row.writeFloatLE( 0, 14 );
	row.writeFloatLE( 10, 18 );
	return row;
}

/*
================
worldBootstrap

A world that knows one potion and one elixir.
================
*/
function worldBootstrap() {
	return {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [],
		refItemSnapshot: [
			{ refObjId: POTION_REF, typeFlags: POTION_TYPE, codename: "ITEM_ETC_HP_POTION_03", name: "Potion" },
			{
				refObjId: ELIXIR_REF,
				typeFlags: ELIXIR_TYPE,
				codename: "ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B",
				name: "Elixir"
			}
		],
		localPlayerEntry: { modelRef: 1933, startProfile: { regionId: REGION, x: 1, y: 2, z: 3, angle: 0 } }
	};
}

/*
================
droppedWorld

A world with an elixir already lying at gid 2 and a potion at gid 1.
================
*/
function droppedWorld() {
	const entities = createEntities();
	entities.bootstrap( worldBootstrap() );
	entities.receive( { opcode: SINGLE_SPAWN, payload: dropRow( POTION_REF, 1 ) }, 100 );
	entities.receive( { opcode: SINGLE_SPAWN, payload: dropRow( ELIXIR_REF, 2 ) }, 100 );
	return entities;
}

test("only plain consumables, ammunition, materials and the plain return scroll are junk", () => {
	const junk = [
		"ITEM_ETC_HP_POTION_01",
		"ITEM_ETC_MP_POTION_05",
		"ITEM_ETC_ALL_POTION_02",
		"ITEM_ETC_CURE_ALL_04",
		"ITEM_ETC_CURE_RANDOM_01",
		"ITEM_ETC_AMMO_ARROW_01",
		"ITEM_ETC_AMMO_BOLT_01",
		"ITEM_ETC_ARCHEMY_MATERIAL_CH_BIGEYEGHOST_CLON1",
		"ITEM_ETC_SCROLL_RETURN_01"
	];
	const kept = [
		"",
		"ITEM_ETC_GOLD_01",
		"ITEM_CH_BLADE_09_C_RARE",
		"ITEM_ETC_ARCHEMY_REINFORCE_RECIPE_WEAPON_B",
		"ITEM_ETC_ARCHEMY_MAGICSTONE_STR_10",
		"ITEM_ETC_ARCHEMY_ATTRSTONE_PA_10",
		"ITEM_ETC_ARCHEMY_MAGICTABLET_STR_10",
		"ITEM_ETC_ARCHEMY_ELEMENT_FIRE_10",
		"ITEM_ETC_SCROLL_RETURN_02",
		"ITEM_ETC_SCROLL_RETURN_THIEFDEN_01",
		"ITEM_MALL_RETURN_SCROLL_HIGH_SPEED",
		"ITEM_MALL_HP_SUPERSET_5_BAG",
		"ITEM_ETC_COS_HP_POTION_01",
		"ITEM_QNO_RM_MEETROC_ECT_1_01",
		"ITEM_QNO_CA_POTION_1_01"
	];
	assert.deepEqual( junk.filter( name => !junkDrop( name ) ), [] );
	assert.deepEqual( kept.filter( junkDrop ), [] );
});

test("the row hides the junk on the ground and every later drop, and off shows it again", () => {
	const entities = droppedWorld();
	const hidden = () => entities.groundItems().map( drop => [ drop.gid, defined( drop.groundItem ).hidden === true ] );
	assert.deepEqual( hidden(), [ [ 1, false ], [ 2, false ] ], "off by default" );
	entities.hideJunkDrops( true );
	entities.receive( { opcode: SINGLE_SPAWN, payload: dropRow( POTION_REF, 3 ) }, 101 );
	assert.deepEqual( hidden(), [ [ 1, true ], [ 2, false ], [ 3, true ] ] );
	entities.hideJunkDrops( false );
	assert.deepEqual( hidden(), [ [ 1, false ], [ 2, false ], [ 3, false ] ] );
	entities.dispose();
});

test("the flip reaches the screen as one state event per junk drop", () => {
	const entities = droppedWorld();
	entities.ack( defined( entities.take() ).sequence );
	entities.hideJunkDrops( true );
	entities.hideJunkDrops( true );
	const flips = defined( entities.take() ).events.flatMap( event =>
		event.kind === "state" ? [ [ event.entity.gid, event.entity.groundItem?.hidden ] ] : []
	);
	assert.deepEqual( flips, [ [ 1, true ] ] );
	entities.dispose();
});

test("a drop named by a later reference is junk too, and a new catalogue forgets the name", () => {
	const entities = createEntities();
	const ref = { refObjId: LATER_REF, typeFlags: POTION_TYPE, name: "Potion" };
	const drop = () => {
		entities.receive( { opcode: SINGLE_SPAWN, payload: dropRow( LATER_REF, 1 ) }, 100 );
		return defined( defined( entities.groundItems()[0] ).groundItem ).hidden === true;
	};
	entities.bootstrap( worldBootstrap() );
	entities.hideJunkDrops( true );
	entities.references( [ { ...ref, codename: "ITEM_ETC_HP_POTION_04" } ] );
	assert.equal( drop(), true );
	entities.bootstrap( { ...worldBootstrap(), refObjSnapshot: null } );
	assert.equal( drop(), true, "a held catalogue keeps it" );
	entities.bootstrap( worldBootstrap() );
	entities.references( [ ref ] );
	assert.equal( drop(), false, "the new catalogue never named it" );
	entities.dispose();
});

test("a hidden drop has no name, no body and is not picked up", () => {
	const entities = droppedWorld();
	entities.hideJunkDrops( true );
	const drops = entities.groundItems(), potion = defined( drops[0] ), elixir = defined( drops[1] );
	const at = { regionId: REGION, x: 10, y: 0, z: 10, angle: 0 };
	const named = drops.filter( drop => groundItemNameVisible( drop, at, true, true ) );
	assert.deepEqual( named, [ elixir ] );
	const drawn = createCharacterSelection( 8 ).select( drops, at, undefined, undefined );
	assert.deepEqual( drawn, [ elixir ] );
	const local = { gid: 9, ...at };
	assert.equal( nearestPickable( drops, local, new Set() ), elixir );
	assert.equal( nearestPickable( [ potion ], local, new Set() ), undefined );
	assert.equal( nearestGroundItem( drops, at ), elixir.gid );
	assert.equal( nearestGroundItem( [ potion ], at ), 0 );
	entities.hideJunkDrops( false );
	assert.equal( nearestGroundItem( entities.groundItems(), at ), potion.gid, "off takes the first of two as near" );
	entities.dispose();
});

test("the row is off unless turned on, and reaches the simulation", () => {
	assert.equal( experimentalOptions().hideJunkDrops, false );
	assert.equal( experimentalOptions( { hideJunkDrops: 1 } ).hideJunkDrops, false );
	assert.equal( experimentalGameplay( experimentalOptions( { hideJunkDrops: true } ) ).hideJunkDrops, true );
});

test("a pickup of a drop the row has just hidden is dropped, and off sends it", () => {
	/** @type {{ opcode: number }[]} */
	const sent = [];
	const core = createWorldCore( frame => sent.push( frame ) );
	const pickups = () => sent.filter( frame => frame.opcode === ACTION_REQUEST ).length;
	/** @param {boolean} on */
	const junkRow = on => core.experimental( experimentalGameplay( experimentalOptions( { hideJunkDrops: on } ) ) );
	core.bootstrap( worldBootstrap() );
	core.receive( { opcode: LOCAL_GID, payload: Buffer.from( [ 7, 0, 0, 0, 0, 0, 0, 0 ] ) }, 0 );
	core.receive( { opcode: SINGLE_SPAWN, payload: dropRow( POTION_REF, 1 ) }, 0 );
	junkRow( true );
	core.command( { kind: "pickup", gid: 1 }, 1 );
	assert.equal( pickups(), 0 );
	junkRow( false );
	core.command( { kind: "pickup", gid: 1 }, 2 );
	assert.equal( pickups(), 1 );
	core.dispose();
});
