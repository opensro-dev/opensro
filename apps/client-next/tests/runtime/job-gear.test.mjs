/*
===========================================================================

job-gear.test.mjs - the hunters' and thieves' gear in the client

Port-only (SRO_JOB_EQUIPMENT, #4575): which item goes in which slot, the two
moves between the bag and the worn pieces, the pages around the doll, and
what the item's tooltip and mark say.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { jobGearFits, jobGearLevel, jobGearPiece, jobGearSlot, standInType } = await import(
	"../../src/engine/foundation/gameplay/job-gear.ts"
);
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { createWornGear, isWearable, takeOff, takesWorn, wear } = await import(
	"../../src/engine/runtime/ui/hud/worn-gear.ts"
);
const { itemEquipmentOverlay } = await import( "../../src/engine/foundation/ui/item-equipment-overlay.ts" );
const { itemTooltip } = await import( "../../src/engine/foundation/ui/item-tooltip.ts" );
const { isAlchemyEquipment } = await import( "../../src/engine/foundation/ui/alchemy-selection.ts" );
const { inventorySortCategory, SORT_ACCESSORY, SORT_ARMOR, SORT_WEAPON } = await import(
	"../../src/engine/foundation/gameplay/inventory-sort.ts"
);

const MOVE_REQUEST = 0x706d, MOVE_ANSWER = 0xb06d;
const ON = 0x2f, OFF = 0x30;
const THIEF = 2, HUNTER = 3;
const HAT = 1, SHOULDER = 2, CHEST = 3, PANTS = 4, GLOVE = 5, SHOES = 6, WEAPON = 7, EARRING = 8, RING = 10;
const THIEF_KINDS = 10;
const HAT_REF = 1, RING_REF = 2, SWORD_REF = 3;

/*
================
type

The staged type word of a place's piece: 3/1/8 and the kind.
================
*/
const type = ( place, job = HUNTER ) => 0x42c | (job === THIEF ? place + THIEF_KINDS : place) << 11;
/** @type {(slot: number, typeFlags: number, more?: object) => any} */
const item = ( slot, typeFlags, more = {} ) => ({ slot, typeFlags, name: "Piece", variance: "0", magic: [], ...more });
const body = id => [ id, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 ];
const NO_GEAR = /** @type {any} */ ({});
const row = ( slot, refObjId ) => ({ slot, refObjId, body: body( refObjId ) });

/*
================
bag

An inventory of the worker with these entry rows, and what it sends.
================
*/
function bag( equipItems, jobGear, more = {} ) {
	const sent = [], owner = createInventory( frame => sent.push( [ frame.opcode, ...frame.payload ] ) );
	owner.bootstrap( {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [
			{ refObjId: HAT_REF, typeFlags: type( HAT ), name: "Hat" },
			{ refObjId: RING_REF, typeFlags: type( RING ), name: "Ring" },
			{ refObjId: SWORD_REF, typeFlags: 0x132c, name: "Sword" }
		],
		equipItems,
		avatarItems: [],
		...(jobGear ? { jobGear } : {}),
		...more
	} );
	const slots = () => ({
		bag: owner.state().inventory.map( i => [ i.slot, i.refObjId ] ),
		worn: owner.state().jobGear?.map( i => [ i.slot, i.refObjId ] )
	});
	return { owner, sent, slots };
}

test("each kind has its slot, a ring two, and other items none", () => {
	const slots = [ HAT, SHOULDER, CHEST, PANTS, GLOVE, SHOES, WEAPON, EARRING ].map( place =>
		jobGearSlot( type( place ), [] )
	);
	assert.deepEqual( slots, [ 0, 2, 1, 4, 3, 5, 6, 7 ] );
	assert.deepEqual( [ 8, 9, 10 ].map( slot => jobGearFits( type( RING ), slot ) ), [ false, true, true ] );
	const first = [ item( 9, type( RING ) ) ], both = [ ...first, item( 10, type( RING ) ) ];
	assert.deepEqual( [ [], first, both ].map( worn => jobGearSlot( type( RING ), worn ) ), [ 9, 10, 9 ] );
	assert.equal( jobGearSlot( type( RING ), first, 9 ), 9, "the slot asked for wins" );
	assert.equal( jobGearSlot( type( HAT ), [], 6 ), 0, "unless the piece does not fit it" );
	assert.deepEqual( jobGearPiece( type( WEAPON, THIEF ) ), { job: THIEF, place: WEAPON } );
	for ( const other of [ 0x3ac, 0x132c, 0x42c, 0x42c | 21 << 11, 0x46c | 1 << 11 ] ) {
		assert.equal( jobGearPiece( other ), null );
		assert.equal( jobGearSlot( other, [] ), null );
		assert.equal( standInType( other ), other );
	}
});

test("a piece goes on by its own move, and changes places with the one it replaces", () => {
	const { owner, sent, slots } = bag( [ row( 20, HAT_REF ), row( 21, HAT_REF ) ], [] );
	owner.jobGearMove( { on: true, source: 20, destination: 0 }, 0 );
	assert.deepEqual( sent, [ [ MOVE_REQUEST, ON, 20, 0 ] ] );
	assert.deepEqual( slots().worn, [], "nothing moves before the answer" );
	owner.receive( MOVE_ANSWER, Uint8Array.of( 1, ON, 20, 0, 1, 0, 0 ) );
	assert.deepEqual( slots(), { bag: [ [ 21, HAT_REF ] ], worn: [ [ 0, HAT_REF ] ] } );
	owner.jobGearMove( { on: true, source: 21, destination: 0 }, 0 );
	owner.receive( MOVE_ANSWER, Uint8Array.of( 1, ON, 21, 0, 1, 0, 0 ) );
	assert.deepEqual( slots(), { bag: [ [ 21, HAT_REF ] ], worn: [ [ 0, HAT_REF ] ] } );
});

test("a piece comes off into the slot the server names", () => {
	const { owner, sent, slots } = bag( [ row( 13, SWORD_REF ) ], [ row( 9, RING_REF ) ] );
	owner.jobGearMove( { on: false, source: 9, destination: 20 }, 0 );
	assert.deepEqual( sent, [ [ MOVE_REQUEST, OFF, 9, 20 ] ] );
	owner.receive( MOVE_ANSWER, Uint8Array.of( 1, OFF, 9, 14, 1, 0, 0 ) );
	assert.deepEqual( slots(), { bag: [ [ 13, SWORD_REF ], [ 14, RING_REF ] ], worn: [] } );
	owner.clear();
	assert.equal( owner.state().jobGear, undefined );
});

test("a wrong move is not sent, and a wrong answer changes nothing", () => {
	const { owner, sent, slots } = bag( [ row( 20, HAT_REF ), row( 21, SWORD_REF ) ], [] );
	for (
		const [source, destination] of [ [ 20, 1 ], [ 21, 6 ], [ 22, 0 ] ]
	) assert.throws( () => owner.jobGearMove( { on: true, source, destination }, 0 ), /Invalid job gear/ );
	assert.deepEqual( sent, [] );
	assert.throws( () => owner.receive( MOVE_ANSWER, Uint8Array.of( 1, ON, 20, 0, 1, 0, 0 ) ), /Unmatched/ );
	owner.jobGearMove( { on: true, source: 20, destination: 0 }, 0 );
	const before = slots();
	for (
		const answer of [
			[ 1, ON, 20, 1, 1, 0, 0 ],
			[ 1, ON, 21, 0, 1, 0, 0 ],
			[ 1, OFF, 20, 0, 1, 0, 0 ],
			[ 1, ON, 20, 0, 2, 0, 0 ],
			[ 1, ON, 20, 0, 1, 0 ]
		]
	) assert.throws( () => owner.receive( MOVE_ANSWER, Uint8Array.from( answer ) ), /Unmatched/ );
	assert.deepEqual( slots(), before );
});

test("the entry decides whether there is a job bag at all", () => {
	assert.equal( bag( [] ).slots().worn, undefined );
	assert.throws( () => bag( [] ).owner.jobGearMove( { on: true, source: 20, destination: 0 }, 0 ) );
	assert.deepEqual( bag( [], [] ).slots().worn, [] );
	assert.throws( () => bag( [], [ row( 3, HAT_REF ) ] ), /Invalid job gear/ );
	assert.throws( () => bag( [], [ row( 9, RING_REF ), row( 9, RING_REF ) ] ), /Duplicate/ );
});

test("with the switch off a piece only comes off, and the last one closes the bag", () => {
	const rows = [ row( 9, RING_REF ), row( 10, RING_REF ) ];
	const { owner, sent, slots } = bag( [ row( 20, HAT_REF ) ], rows, { jobGearOff: true } );
	assert.equal( owner.state().jobGearOff, true );
	assert.throws( () => owner.jobGearMove( { on: true, source: 20, destination: 0 }, 0 ), /Invalid job gear/ );
	assert.deepEqual( sent, [] );
	const takeOne = ( source, destination ) => {
		owner.jobGearMove( { on: false, source, destination }, 0 );
		owner.receive( MOVE_ANSWER, Uint8Array.of( 1, OFF, source, destination, 1, 0, 0 ) );
		return slots().worn;
	};
	assert.deepEqual( takeOne( 9, 21 ), [ [ 10, RING_REF ] ] );
	assert.equal( takeOne( 10, 22 ), undefined );
	assert.equal( owner.state().jobGearOff, undefined );
});

test("the page button goes round, and the job page closes with the gear", () => {
	const pages = createWornGear(), on = /** @type {any} */ ({ jobGear: [] });
	const turned = game => {
		pages.turn( game );
		return pages.page( game );
	};
	assert.deepEqual( [ turned( on ), turned( on ), turned( on ) ], [ "avatar", "job", "equipment" ] );
	assert.deepEqual( [ turned( NO_GEAR ), turned( NO_GEAR ) ], [ "avatar", "equipment" ] );
	turned( on );
	assert.equal( turned( on ), "job" );
	assert.deepEqual( [ pages.page( NO_GEAR ), pages.next( NO_GEAR ), pages.page( on ) ], [
		"equipment",
		"avatar",
		"job"
	] );
});

test("a gesture on a piece asks for the move it means", () => {
	const hat = item( 20, type( HAT ) ), dress = item( 21, 0x16ac );
	const game = /** @type {any} */ ({
		inventory: [ hat, dress, item( 13, 0x132c ) ],
		jobGear: [ item( 9, type( RING ) ) ],
		inventorySlotCount: 45
	});
	const command = action => /** @type {any} */ (defined( action )).command;
	assert.deepEqual( command( wear( 20, game ) ), { kind: "job-gear-move", on: true, source: 20, destination: 0 } );
	assert.deepEqual( command( wear( 20, game, "equipment-drop-zone" ) ).destination, 0 );
	assert.deepEqual( command( wear( 20, game, "avatar:1" ) ).destination, 0, "its own place, from any slot" );
	const dressed = { kind: "avatar-move", equip: true, source: 21, destination: 0 };
	for ( const on of [ "avatar:0", "job-gear:1", "equipment-drop-zone", "slot:6" ] ) {
		assert.deepEqual( command( wear( 21, game, on ) ), dressed, on );
	}
	assert.equal( wear( 13, game, "job-gear:6" ), null );
	assert.equal( wear( 20, { ...game, inventoryPending: true } ), null );
	const refused = { kind: "refuse", text: "UIIT_PORT_JOB_GEAR_OFF" };
	assert.deepEqual( wear( 20, { ...game, jobGear: undefined } ), refused );
	assert.deepEqual( wear( 20, { ...game, jobGearOff: true } ), refused );
	assert.deepEqual( [ hat, dress, item( 13, 0x132c ) ].map( isWearable ), [ true, true, false ] );
	// The original's equipment window takes a drop anywhere on it (594980).
	const sword = item( 13, 0x132c ), panel = [ "equipment-drop-zone", "slot:6", "avatar:1", "job-gear:1" ];
	for ( const piece of [ hat, dress ] ) assert.ok( panel.every( id => takesWorn( id, piece ) ), piece.name );
	assert.ok( !takesWorn( "slot:13", dress ), "a bag slot is a move" );
	assert.ok( !panel.some( id => takesWorn( id, sword ) ), "ordinary equipment has its own rule" );
	const off = { kind: "job-gear-move", on: false, source: 9, destination: 14 };
	assert.deepEqual( command( takeOff( "job-gear:9", game ) ), off );
	assert.deepEqual( command( takeOff( "job-gear:9", game, 20 ) ), off, "a taken slot is no refusal" );
	assert.equal( takeOff( "job-gear:10", game ), null );
	assert.equal( takeOff( "job-gear:9", { ...game, inventorySlotCount: 14 } ), null, "a full bag" );
});

test("the requirement is the job and its level", () => {
	const levels = [ 20, 50, 80, 100, 120 ].map( requiredLevel =>
		jobGearLevel( item( 20, type( HAT ), { tooltip: { fields: { reqLevelType1: 4, requiredLevel } } } ) )
	);
	assert.deepEqual( levels, [ 2, 3, 5, 6, 7 ] );
	const hat = item( 20, type( HAT ), {
		durability: 0,
		tooltip: {
			fields: { reqLevelType1: 4, requiredLevel: 80, itemClass: 3, varianceIntMin1c0: 0, varianceIntMax1c4: 0 }
		}
	} );
	const marked = job => itemEquipmentOverlay( hat, { masteries: [] }, { job }, [] ) === "icon_disable";
	assert.deepEqual(
		[ { type: HUNTER, grade: 5 }, { type: HUNTER, grade: 4 }, { type: THIEF, grade: 7 }, undefined ].map( marked ),
		[ false, true, true, true ]
	);
});

test("a piece shows the rows of the equipment it stands in for", () => {
	const stats = new Proxy( { reqLevelType1: 3, requiredLevel: 120, itemClass: 5 }, {
		get: ( own, key ) => own[key] ?? (typeof key === "string" && key.startsWith( "variance" ) ? 40 : 0)
	} );
	const rows = place =>
		itemTooltip(
			item( 20, type( place, THIEF ), { durability: 0, plus: 0, tooltip: { fields: stats } } ),
			{ masteries: [] },
			key => key,
			{ job: { type: THIEF, grade: 6 } }
		).map( ( { value } ) => value );
	const has = ( place, key ) => rows( place ).some( value => value.startsWith( key ) );
	assert.deepEqual( [ WEAPON, HAT, RING ].map( place => has( place, "PARAM_PA " ) ), [ true, false, false ] );
	assert.deepEqual( [ WEAPON, HAT, RING ].map( place => has( place, "PARAM_PD " ) ), [ false, true, false ] );
	assert.deepEqual( [ WEAPON, HAT, RING ].map( place => has( place, "PARAM_PR " ) ), [ false, false, true ] );
	assert.ok( rows( HAT ).includes( "UIIT_STT_THIEF_LEVEL 7" ) );
	assert.ok( rows( HAT ).includes( "UIIT_STT_ARMOR_POSITION: UIIT_STT_ARMOR_POSITION_HEAD" ) );
	assert.ok( !has( HAT, "UIIT_STT_ARMOR_TYPE" ), "its armour has no material" );
	assert.deepEqual( [ WEAPON, SHOES, EARRING ].map( place => inventorySortCategory( item( 20, type( place ) ) ) ), [
		SORT_WEAPON,
		SORT_ARMOR,
		SORT_ACCESSORY
	] );
	assert.equal( isAlchemyEquipment( type( WEAPON ) ), false );
});
