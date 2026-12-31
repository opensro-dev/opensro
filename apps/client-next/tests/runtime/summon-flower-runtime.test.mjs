/*
===========================================================================

summon-flower-runtime.test.mjs - the runtime's placement ports, driven

The worker owns the summon-flower arm and double-click protection; the
runtime decides what a world click, Escape and the secondary button do with
it. This test drives the real runtime through the synthetic owner boundary
(runtime-boundary.mjs): armed ground clicks forward without a main-thread
latch (while browser dblclick is ignored), an entity click never selects,
Escape cancels alone, and a dead player keeps the corpse click.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { frameOwners, startRuntime } from "../helpers/runtime-boundary.mjs";
const { worldMousedownActions } = await import( "../../src/engine/foundation/ui/mouse-modes.ts" );

const LOCAL_GID = 7, ENTITY_GID = 8;
const PLACEMENT = { slot: 13, refObjId: 41182 };
const PLACEMENT_B = { slot: 14, refObjId: 41183 };
const GROUND = {
	originRegion: 0x8006,
	ray: { start: [ 0, 100, 0 ], delta: [ 1000, 0, 0 ] },
	terrainDepth: 0.5
};
// The fixture's step failure (tests/helpers/runtime-boundary.mjs).
const INJECTED_FAILURE = "injected presentation failure";

/*
================
injectedCrash

True for the runtime_failed report the fixture's step failure files.
================
*/
function injectedCrash( command ) {
	return command.kind === "client-report" && command.code === "runtime_failed" &&
		String( command.message ).includes( INJECTED_FAILURE );
}

/*
================
drivenRuntime

One started runtime whose ports the test can call: the platform factory
receives uiEvent, worldClick and the placement predicate, and the spies
record what the runtime sends.
================
*/
async function drivenRuntime( t ) {
	const keys = [ "__runtimeOwners", "__runtimeCalls", "requestAnimationFrame", "cancelAnimationFrame", "location" ];
	const previous = new Map( keys.map( key => [ key, Object.getOwnPropertyDescriptor( globalThis, key ) ] ) );
	t.after( () => {
		for ( const [key, value] of previous ) {
			if ( value ) Object.defineProperty( globalThis, key, value );
			else delete globalThis[key];
		}
	} );
	const sent = [], uiEvents = [], dialogActions = [], closed = [], reports = [], sounds = [];
	/** @type {{ localGid: number, pose: { regionId: number, x: number, y: number, z: number, angle: number }, summonFlowerPlacement?: { slot: number, refObjId: number } | null, siegeGroundPlacement?: { slot: number, refObjId: number } | null, inventoryPending?: boolean, targetPending?: number }} */
	const state = { localGid: LOCAL_GID, pose: { regionId: 0x8006, x: 100, y: 0, z: 100, angle: 0 } };
	let local = { gid: LOCAL_GID, kind: "player", appearanceState: [ 1 ] };
	let pickedGid = ENTITY_GID;
	/** @type {any} */
	let picked;
	// Input dispatch runs before characters.step, so each frame ends at the
	// fixture's injected presentation failure, which files its own
	// runtime_failed incident. That one report is kept out of `sent`; any
	// other crash still lands there and fails the test.
	const owners = frameOwners( "characters", closed, reports, sounds );
	Object.assign( owners.presentation, {
		gameplay: () => state,
		read: gid => gid === LOCAL_GID ? local : gid === ENTITY_GID ? picked : undefined
	} );
	Object.assign( owners.frontend, {
		snapshot: () => ({ phase: "world" }),
		isRace: () => false,
		isDock: () => false,
		dialogAction: action => dialogActions.push( action )
	} );
	/** @type {typeof GROUND | null} */
	let ground = GROUND;
	Object.assign( owners.renderer, {
		pickGround: () => ground,
		pickEntity: () => pickedGid
	} );
	Object.assign( owners.ui, {
		event: event => uiEvents.push( event ),
		cursor: () => null,
		blocks: () => false
	} );
	Object.assign( owners.input, {
		blindHeld: () => false,
		altHeld: () => false,
		orbiting: () => false
	} );
	Object.assign( owners.simulation, {
		session: command => injectedCrash( command ) || sent.push( command ),
		pollSession: () => ({ phase: "world", divisionId: "test" })
	} );
	globalThis.location = /** @type {any} */ ({ search: "", origin: "http://localhost" });
	globalThis.__runtimeOwners = owners;
	globalThis.__runtimeCalls = [];
	/** @type {((time: number) => void) | null} */
	let frame = null;
	globalThis.requestAnimationFrame = fn => {
		frame = fn;
		return 1;
	};
	globalThis.cancelAnimationFrame = () => {};
	const runtime = startRuntime( {}, {} );
	// The boot offers the tab's entered-character mark before any title
	// command (#5496): pin it here, then the placement tests read only
	// the commands their clicks send.
	assert.deepEqual( sent, [ { kind: "tab-character", name: undefined } ] );
	sent.length = 0;
	// One frame publishes the world session the ports gate on.
	assert.ok( frame, "no frame was scheduled" );
	/** @type {(time: number) => void} */ (frame)( 1_000_000 );
	await Promise.resolve();
	const platform = globalThis.__runtimeCalls.find( call => call.owner === "platform" );
	assert.ok( platform, "the platform factory was not called" );
	return {
		runtime,
		state,
		sent,
		uiEvents,
		dialogActions,
		uiEvent: platform.args[5],
		worldClick: platform.args[7],
		placementArmed: platform.args[9],
		sky: () => {
			ground = null;
		},
		structure: structureState => {
			picked = { gid: ENTITY_GID, kind: "structure", regionId: 0x8006, x: 110, y: 0, z: 110, structureState };
		},
		dead: () => {
			local = { gid: LOCAL_GID, kind: "player", appearanceState: [ 2 ] };
			pickedGid = LOCAL_GID;
		}
	};
}

test("an armed world click forwards ground-move (no latch) while dblclick is ignored", async t => {
	const d = await drivenRuntime( t );
	try {
		d.state.summonFlowerPlacement = PLACEMENT;
		assert.equal( d.placementArmed(), true );
		d.worldClick( 0.5, 0.5 );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "ground-move", query: GROUND } } ] );
		// Browser dblclick while armed is still ignored; subsequent single clicks
		// forward while armed (the worker owns double-click protection and retry).
		d.worldClick( 0.5, 0.5, { double: true } );
		assert.equal( d.sent.length, 1, "a browser double click sent another command" );
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 2, "a follow-up single click while still armed was wedged by a latch" );
		// Once the worker publishes the clear, the next click is a normal walk.
		d.state.summonFlowerPlacement = null;
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 3 );
		assert.deepEqual( d.sent[2], { kind: "gameplay", command: { kind: "ground-move", query: GROUND } } );
	} finally {
		d.runtime.dispose();
	}
});

test("an entity click while armed places at the ground point and never selects", async t => {
	const d = await drivenRuntime( t );
	try {
		d.state.summonFlowerPlacement = PLACEMENT;
		d.worldClick( 0.5, 0.5, { shift: true } );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "ground-move", query: GROUND } } ] );
		assert.deepEqual( d.uiEvents, [], "the entity click also selected" );
	} finally {
		d.runtime.dispose();
	}
});

test("Escape while armed cancels alone and returns before the UI", async t => {
	const d = await drivenRuntime( t );
	try {
		d.state.summonFlowerPlacement = PLACEMENT;
		d.uiEvent( { kind: "key", code: "Escape" } );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "summon-flower-cancel" } } ] );
		assert.deepEqual( d.uiEvents, [], "the key event also reached the UI" );
		assert.deepEqual( d.dialogActions, [], "the key event also ran the frontend dialog" );
	} finally {
		d.runtime.dispose();
	}
});

test("mouse-mode-1 right-click cancels when armed and fires quickslot 0 when unarmed", async t => {
	const d = await drivenRuntime( t );
	try {
		const dispatchMousedown = ( button, armed ) => {
			const actions = worldMousedownActions( 1, button, false, armed );
			if ( actions.cancel ) d.uiEvent( { kind: "activate", id: "summon-flower-cancel" } );
			if ( actions.shortcut ) d.uiEvent( { kind: "activate", id: "hotbar:0" } );
			return actions;
		};
		d.state.summonFlowerPlacement = PLACEMENT;
		assert.deepEqual( dispatchMousedown( 2, d.placementArmed() ), { cancel: true, shortcut: false } );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "summon-flower-cancel" } } ] );
		assert.deepEqual( d.uiEvents, [] );

		d.sent.length = 0;
		d.state.summonFlowerPlacement = null;
		assert.deepEqual( dispatchMousedown( 2, d.placementArmed() ), { cancel: false, shortcut: true } );
		assert.deepEqual( d.sent, [] );
		assert.deepEqual( d.uiEvents, [ { kind: "activate", id: "hotbar:0" } ] );
	} finally {
		d.runtime.dispose();
	}
});

test("coalesced same-slot re-arm, switching flowers, and stale inventoryPending do not wedge placement clicks", async t => {
	const d = await drivenRuntime( t );
	try {
		// 1. Coalesced same-slot re-arm (main thread never sees null between arms).
		d.state.summonFlowerPlacement = PLACEMENT;
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 1 );
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 2, "coalesced same-slot re-arm was wedged" );

		// 2. Switch directly from A to B without an intervening unarmed clear.
		d.state.summonFlowerPlacement = PLACEMENT_B;
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 3, "switching to another flower was wedged" );

		// 3. Clicking while inventoryPending is true (or stale false while worker kept arm)
		// does not lock out a follow-up click once settled.
		d.state.summonFlowerPlacement = { slot: 15, refObjId: 41184 };
		d.state.inventoryPending = false;
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 4 );
		d.state.inventoryPending = true;
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 5 );
		d.state.inventoryPending = false;
		d.worldClick( 0.5, 0.5 );
		assert.equal( d.sent.length, 6, "busy retry click was locked out" );
	} finally {
		d.runtime.dispose();
	}
});

test("the secondary button's cancel activate sends the cancel only while armed", async t => {
	const d = await drivenRuntime( t );
	try {
		d.state.summonFlowerPlacement = null;
		d.uiEvent( { kind: "activate", id: "summon-flower-cancel" } );
		assert.deepEqual( d.sent, [] );
		d.state.summonFlowerPlacement = PLACEMENT;
		d.uiEvent( { kind: "activate", id: "summon-flower-cancel" } );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "summon-flower-cancel" } } ] );
		assert.deepEqual( d.uiEvents, [] );
	} finally {
		d.runtime.dispose();
	}
});

test("a dead player's click is the corpse selection, never a placement", async t => {
	const d = await drivenRuntime( t );
	try {
		d.state.summonFlowerPlacement = PLACEMENT;
		d.dead();
		d.worldClick( 0.5, 0.5 );
		assert.deepEqual( d.sent, [], "a dead player sent a command" );
		assert.deepEqual( d.uiEvents, [ { kind: "world-select", gid: LOCAL_GID } ] );
	} finally {
		d.runtime.dispose();
	}
});

test("an armed fortress guard scroll takes the click as its ground point, never a walk or a select", async t => {
	const d = await drivenRuntime( t );
	try {
		// 560B13 / 560B1F: the scroll's use arms ground targeting, so the
		// next click is the placement whatever stands under the cursor.
		d.state.siegeGroundPlacement = PLACEMENT;
		assert.equal( d.placementArmed(), true );
		d.worldClick( 0.5, 0.5 );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "ground-move", query: GROUND } } ] );
		assert.deepEqual( d.uiEvents, [], "the placement click also selected" );
		// Escape cancels the arm alone.
		d.sent.length = 0;
		d.uiEvent( { kind: "key", code: "Escape" } );
		assert.deepEqual( d.sent, [ { kind: "gameplay", command: { kind: "summon-flower-cancel" } } ] );
	} finally {
		d.runtime.dispose();
	}
});

test("an armed fortress ground item keeps its arm on a click that hits no ground", async t => {
	const d = await drivenRuntime( t );
	try {
		// 51A150 refuses a click with no ground under it and the arm stands.
		d.state.siegeGroundPlacement = PLACEMENT;
		d.sky();
		d.worldClick( 0.5, 0.5 );
		assert.deepEqual( d.sent, [], "a sky click cancelled or walked" );
	} finally {
		d.runtime.dispose();
	}
});

test("a click on a destroyed or opened fortress structure walks where it points, a standing one selects", async t => {
	const d = await drivenRuntime( t );
	try {
		// 698962: a CICATStruct whose state word (+0x764) has bit 1
		// (destroyed) or bit 2 (opened) is no pick; the click is a ground click.
		for ( const state of [ 1, 2 ] ) {
			d.structure( state );
			d.sent.length = 0;
			d.worldClick( 0.5, 0.5 );
			assert.deepEqual(
				d.sent,
				[ { kind: "gameplay", command: { kind: "ground-move", query: GROUND } } ],
				`state ${state}`
			);
		}
		d.structure( 0 );
		d.sent.length = 0;
		d.worldClick( 0.5, 0.5 );
		// 698740 calls 693E50 (the structure's attack decision, 6989B5) on
		// every picked entity before its select.
		assert.deepEqual( d.sent, [
			{ kind: "gameplay", command: { kind: "siege-interact", gid: ENTITY_GID, ctrl: false } },
			{ kind: "gameplay", command: { kind: "select", gid: ENTITY_GID, world: true } }
		] );
	} finally {
		d.runtime.dispose();
	}
});

test("a world click during a pending target request still reaches the worker, with no approach predicted", async t => {
	const d = await drivenRuntime( t );
	try {
		// The worker holds the select (one target request in flight) but
		// takes an armed siege manual's previews down (698A05).
		d.state.targetPending = 99;
		d.structure( 0 );
		d.worldClick( 0.5, 0.5 );
		// 698740 calls 693E50 (the structure's attack decision, 6989B5) on
		// every picked entity before its select.
		assert.deepEqual( d.sent, [
			{ kind: "gameplay", command: { kind: "siege-interact", gid: ENTITY_GID, ctrl: false } },
			{ kind: "gameplay", command: { kind: "select", gid: ENTITY_GID, world: true } }
		] );
	} finally {
		d.runtime.dispose();
	}
});
