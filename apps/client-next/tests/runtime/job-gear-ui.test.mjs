/*
===========================================================================

job-gear-ui.test.mjs - the job page in the inventory window

Port-only (SRO_JOB_EQUIPMENT, #4575): the page opens from the button under the
doll, and a piece goes on and comes off by the gestures the avatar pieces
take: a drag, a double click and a right click.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { uiFixture } from "../helpers/ui-fixture.mjs";

const HAT = 0x42c | 1 << 11, RING = 0x42c | 10 << 11;
const HAT_SLOT = 20, FREE_SLOT = 13;
const SENT = [ "job-gear-move", "item-use", "inventory-move" ];

/*
================
page

The inventory open on its job page, with a hat in the bag and a ring worn.
sent holds the moves and uses it asks for.
drop( from, to ) drags one control's item onto another.
================
*/
function page(
	t,
	jobGear = /** @type {object[] | null} */ ([ { slot: 9, refObjId: 2, typeFlags: RING, quantity: 1, name: "Ring" } ]),
	jobGearOff = false
) {
	const sent = [],
		f = uiFixture( ( { command } ) => {
			if ( SENT.includes( command.kind ) ) sent.push( command );
		} );
	t.after( () => f.dispose() );
	f.state.gameplay = {
		...f.state.gameplay,
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		inventory: /** @type {any[]} */ ([ { slot: HAT_SLOT, refObjId: 1, typeFlags: HAT, quantity: 1, name: "Hat" } ]),
		avatarInventory: [],
		...(jobGear ? { jobGear: /** @type {any[]} */ (jobGear), jobGearOff } : {})
	};
	let now = 0, controls = /** @type {readonly any[]} */ ([]);
	const step = () => controls = f.ui.step( f.state, now += 100 )?.controls ?? controls;
	while ( now < 1200 ) step();
	const act = event => {
		f.ui.event( event );
		return step();
	};
	act( { kind: "key", code: "KeyI" } );
	act( { kind: "activate", id: "equipment-view" } );
	act( { kind: "activate", id: "equipment-view" } );
	const drop = ( from, to ) => {
		const [x, y] = defined( controls.find( c => c.id === to ) ).rect;
		act( { kind: "drag", id: from, dx: 36, dy: 0 } );
		act( { kind: "drag-end", id: from, x: x + 16, y: y + 16 } );
		return sent.splice( 0 );
	};
	const gesture = event => {
		act( event );
		return sent.splice( 0 );
	};
	return { controls: () => controls, drop, gesture };
}

const on = destination => [ { kind: "job-gear-move", on: true, source: HAT_SLOT, destination } ];
const off = destination => [ { kind: "job-gear-move", on: false, source: 9, destination } ];

test("a piece goes on by a drop on its slot or the doll, a double click or a right click", t => {
	const ui = page( t ), bag = "slot:" + HAT_SLOT;
	assert.deepEqual( ui.drop( bag, "job-gear:0" ), on( 0 ) );
	assert.deepEqual( ui.drop( bag, "job-gear:6" ), on( 0 ), "a wrong slot sends it to its own" );
	assert.deepEqual( ui.gesture( { kind: "double-activate", id: bag } ), on( 0 ) );
	assert.deepEqual( ui.gesture( { kind: "right-activate", id: bag } ), on( 0 ) );
});

test("a piece comes off into the bag by the same gestures", t => {
	const ui = page( t );
	assert.deepEqual( ui.drop( "job-gear:9", "slot:25" ), off( FREE_SLOT ), "the server picks the slot" );
	assert.deepEqual( ui.gesture( { kind: "double-activate", id: "job-gear:9" } ), off( FREE_SLOT ) );
	assert.deepEqual( ui.gesture( { kind: "right-activate", id: "job-gear:9" } ), off( FREE_SLOT ) );
});

test("without job gear on the server the button only switches the avatar page", t => {
	const { controls } = page( t, null );
	assert.equal( controls().some( c => c.id.startsWith( "job-gear:" ) ), false );
	assert.ok( controls().some( c => c.id === "slot:6" ), "two presses are back at the equipment" );
});

test("with the switch off a piece is neither worn nor used, but moves in the bag and comes off", t => {
	const ring = [ { slot: 9, refObjId: 2, typeFlags: RING, quantity: 1, name: "Ring" } ];
	const bag = "slot:" + HAT_SLOT;
	for ( const worn of [ null, ring ] ) {
		const ui = page( t, worn, true );
		assert.deepEqual( ui.gesture( { kind: "right-activate", id: bag } ), [] );
		assert.deepEqual( ui.gesture( { kind: "double-activate", id: bag } ), [] );
		ui.gesture( { kind: "activate", id: bag } );
		assert.deepEqual( ui.gesture( { kind: "activate", id: "use" } ), [], "nor by the way a quickslot takes" );
		assert.deepEqual( ui.drop( bag, worn ? "job-gear:0" : "slot:0" ), [] );
		assert.deepEqual( ui.drop( bag, "slot:25" ).map( c => [ c.kind, c.source, c.destination ] ), [
			[ "inventory-move", HAT_SLOT, 25 ]
		] );
		if ( worn ) assert.deepEqual( ui.gesture( { kind: "right-activate", id: "job-gear:9" } ), off( FREE_SLOT ) );
	}
});
