/*
===========================================================================

fortress-dungeon.test.mjs - the Cave of Discipline at the manager

The cave doors on the fortress wire (0x71E1 actions 0x1D query, 0x1E
create, 0x1F enter; 0xB1E1 answers), the window's state folding and
its buttons, against the server's shapes (apps/server siege and
fortress_dungeon: [action][1]... or [action][2][refusal low byte]).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const fortress = await import( sourceFileUrl( "src/engine/foundation/gameplay/fortress.ts" ).href );
const services = await import( sourceFileUrl( "src/engine/foundation/gameplay/fortress-services.ts" ).href );
const dungeonHud = await import( sourceFileUrl( "src/engine/runtime/ui/hud/fortress-dungeon-hud.ts" ).href );
const dungeonView = await import( sourceFileUrl( "src/engine/runtime/ui/hud/fortress-dungeon-view.ts" ).href );
const npcTalk = await import( sourceFileUrl( "src/engine/foundation/ui/npc-talk.ts" ).href );

/*
================
reply
================
*/
function reply( bytes ) {
	return services.fortressServiceReply( { opcode: 0xb1e1, payload: Uint8Array.from( bytes ) } );
}

test("the cave doors are 0x71E1 [npc][action][fortress]", () => {
	for (
		const [action, kind] of [
			[ fortress.FORTRESS_DUNGEON_QUERY, "query" ],
			[ fortress.FORTRESS_DUNGEON_CREATE, "create" ],
			[ fortress.FORTRESS_DUNGEON_ENTER, "enter" ]
		]
	) {
		const frame = services.fortressServiceRequest( { target: 0x01020304, action, fortress: 9 } );
		assert.equal( frame.opcode, 0x71e1, kind );
		assert.deepEqual( [ ...frame.payload ], [ 4, 3, 2, 1, action, 9, 0, 0, 0 ], kind );
	}
});

test("the query answer reads creations, the standing, the inside count and free re-entry", () => {
	assert.deepEqual( reply( [ 0x1d, 1, 2, 0, 0 ] ), {
		action: 0x1d,
		result: 1,
		creations: 2,
		dungeonOpen: false,
		freeAdmission: false
	} );
	assert.deepEqual( reply( [ 0x1d, 1, 3, 1, 7, 1 ] ), {
		action: 0x1d,
		result: 1,
		creations: 3,
		dungeonOpen: true,
		inside: 7,
		freeAdmission: true
	} );
	assert.throws( () => reply( [ 0x1d, 1, 3, 1, 7 ] ), /Truncated/ );
	assert.throws( () => reply( [ 0x1d, 1, 3, 0, 0, 9 ] ), /Trailing/ );
});

test("the doors the port does not speak (0x19..0x1C) neither compose nor parse", () => {
	for ( const action of [ 0x19, 0x1a, 0x1b, 0x1c ] ) {
		assert.throws( () => services.fortressServiceRequest( { target: 1, action, fortress: 9 } ), /Unsupported/ );
		assert.throws( () => reply( [ action, 1 ] ), /Unsupported/ );
	}
});

test("a creation answers created, an entry nothing past the result, refusals keep the low byte", () => {
	assert.deepEqual( reply( [ 0x1e, 1, 1 ] ), { action: 0x1e, result: 1, created: true } );
	assert.deepEqual( reply( [ 0x1f, 1 ] ), { action: 0x1f, result: 1 } );
	assert.deepEqual( reply( [ 0x1f, 2, 0x49 ] ), { action: 0x1f, result: 2, error: 0x49 } );
});

/*
================
fold

One window folding: request at sequence 0, then a service answer at
the given sequence.
================
*/
function fold( hud, service, sequence ) {
	hud.observe( { service, serviceSequence: sequence }, 77, true );
}

test("the window fills from the query, stands the cave on creation and closes on entry", () => {
	const hud = dungeonHud.createFortressDungeonHud();
	hud.request( 77, 9, 0 );
	assert.equal( hud.npc(), 77 );
	assert.equal( hud.context(), null );
	fold( hud, { action: 0x1d, result: 1, creations: 1, dungeonOpen: false, freeAdmission: false }, 1 );
	assert.deepEqual( hud.context(), { creations: 1, open: false, inside: 0, free: false } );
	fold( hud, { action: 0x1e, result: 1, created: true }, 2 );
	assert.deepEqual( hud.context(), { creations: 2, open: true, inside: 0, free: false } );
	fold( hud, { action: 0x1f, result: 1 }, 3 );
	assert.equal( hud.npc(), null );
});

test("a refusal changes nothing in the window and losing the manager closes it", () => {
	const hud = dungeonHud.createFortressDungeonHud();
	hud.request( 77, 9, 0 );
	fold( hud, { action: 0x1d, result: 2, error: 0x3d }, 1 );
	assert.equal( hud.context(), null );
	assert.equal( hud.npc(), 77 );
	hud.observe( undefined, 78, true );
	assert.equal( hud.npc(), null );
});

test("the manager conversation offers the cave row after the service row", () => {
	const layout = /** @type {any} */ ({
		GDR_NT_TALKBOX: { rect: [ 0, 0, 300, 400 ] },
		GDR_NPCTALK_SCROLL: { rect: [ 300, 0, 16, 400 ] }
	});
	const ids = extra =>
		npcTalk.npcTalkLayout( {
			state: /** @type {any} */ ({ phase: "menu", gid: 7 }),
			layout,
			origin: [ 0, 0 ],
			copy: key => key,
			measure: () => 8,
			draw: () => [],
			size: () => undefined,
			hover: null,
			pressed: null,
			top: 0,
			...extra
		} ).controls.map( control => control.id );
	const manager = ids( { canFortressManager: true } );
	assert.ok( manager.includes( "npc-fortress-tax" ) );
	assert.ok( manager.indexOf( "npc-fortress-dungeon" ) > manager.indexOf( "npc-fortress-schedule" ) );
	assert.ok( !ids( {} ).includes( "npc-fortress-dungeon" ) );
});

test("the buttons arm only while their door can fire", () => {
	const copy = key => key;
	const closed = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 0, open: false, inside: 0, free: false },
		canCreate: true,
		copy
	} );
	assert.deepEqual(
		closed.filter( op => op.kind === "button" ).map( op => op.id ),
		[ "fortress-dungeon-create" ]
	);
	const open = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 1, open: true, inside: 4, free: true },
		canCreate: true,
		copy
	} );
	assert.deepEqual(
		open.filter( op => op.kind === "button" ).map( op => op.id ),
		[ "fortress-dungeon-enter" ]
	);
	const noRole = dungeonView.fortressDungeonView( {
		origin: [ 0, 0 ],
		context: { creations: 0, open: false, inside: 0, free: false },
		canCreate: false,
		copy
	} );
	assert.equal( noRole.filter( op => op.kind === "button" ).length, 0 );
	const waiting = dungeonView.fortressDungeonView( { origin: [ 0, 0 ], context: null, canCreate: true, copy } );
	assert.ok( waiting.some( op => op.kind === "text" && op.value === "UIIT_PORT_FORTRESS_DUNGEON_WAITING" ) );
});
