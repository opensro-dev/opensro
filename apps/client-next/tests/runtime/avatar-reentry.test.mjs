/*
===========================================================================

avatar-reentry.test.mjs - the local player's drawn avatar set at entry

Drives the real world session (socket -> world -> presentation) with two
avatar pieces worn, then runs a town re-entry, asserting the presented
actor's avatar set and the gameplay avatar inventory agree. The worn set
is seeded from the blob's avatar item rows - the same rows the gameplay
map is parsed from - so an entry whose projection rows
(character.avatarInventory) come back empty while the item rows keep the
pieces must still dress the player (#5164: the world model and the
equipment doll read the seeded set, the inventory read the item rows,
and the two disagreed until relog).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createWorldSession } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/world.ts"
);
const { createPresentation } = await import( "../../src/engine/runtime/presentation/presentation.ts" );

// Fixture ref ids and their type words: 0xeac is TID 3.1.13.1 (avatar
// hat), 0x1eac is TID 3.1.13.3 (avatar attachment).
const HAT = 9001, ATTACH = 9002;
const HAT_FLAGS = 0xeac, ATTACH_FLAGS = 0x1eac;
// The local player's server gid, carried by the latch frame (0x32a6).
const LOCAL_GID = 7;

/*
================
itemBody

One native avatar item body: refObjId, plus 2, variance 123, the layout
gameplay's avatar parse reads (inventory-retail.test.mjs).
================
*/
function itemBody( refObjId ) {
	return [ refObjId & 255, (refObjId >>> 8) & 255, 0, 0, 2, 123, 0, 0, 0, 0, 0, 0, 0, 30, 0, 0, 0, 0 ];
}

/*
================
avatarBootstrap

The entry blob with both pieces worn. withProjectionRows=false is the
#5164 shape: the item rows keep the pieces, the projection view of the
same rows is empty.
================
*/
function avatarBootstrap( withProjectionRows ) {
	return {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [],
		refItemSnapshot: [
			{ refObjId: HAT, typeFlags: HAT_FLAGS, name: "Hat" },
			{ refObjId: ATTACH, typeFlags: ATTACH_FLAGS, name: "Attach" }
		],
		refSkillSnapshot: [],
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		equipItems: [],
		avatarItems: [
			{ slot: 1, refObjId: ATTACH, body: itemBody( ATTACH ) },
			{ slot: 2, refObjId: HAT, body: itemBody( HAT ) }
		],
		character: {
			name: "Fixture",
			hp: 339,
			mp: 244,
			maxHp: 339,
			maxMp: 244,
			avatarInventory: {
				capacity: 4,
				rows: withProjectionRows ?
					[
						{ slot: 1, refObjId: ATTACH, plus: 0 },
						{ slot: 2, refObjId: HAT, plus: 0 }
					] :
					[]
			}
		},
		localPlayerEntry: { modelRef: 1933, startProfile: { regionId: 25256, x: 1, y: 2, z: 3, angle: 0 } }
	};
}

/*
================
socketHarness

A fake WebSocket class the world session connects through; receive()
feeds one server frame (little-endian opcode prefix plus payload).
================
*/
function socketHarness( t ) {
	const sockets = [];
	class Socket {
		static OPEN = 1;
		readyState = 1;
		bufferedAmount = 0;
		sent = [];
		/** @type {(( event: { data: ArrayBuffer; } ) => void) | undefined} */
		onmessage;
		constructor( url ) {
			this.url = url;
			sockets.push( this );
		}
		send( bytes ) {
			this.sent.push( bytes.slice() );
		}
		close() {}
		receive( op, payload ) {
			const bytes = new Uint8Array( payload.length + 2 );
			new DataView( bytes.buffer ).setUint16( 0, op, true );
			bytes.set( payload, 2 );
			this.onmessage?.( { data: bytes.buffer } );
		}
	}
	const original = Object.getOwnPropertyDescriptor( globalThis, "WebSocket" );
	Object.defineProperty( globalThis, "WebSocket", { value: Socket, configurable: true } );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, "WebSocket", original );
		else Reflect.deleteProperty( globalThis, "WebSocket" );
	} );
	return sockets;
}

const settle = () => new Promise( r => setImmediate( r ) );
const ignoreIncident = () => {};
// The drive enters through v1 blobs, which carry their own references;
// the v2 reference loader must never be consulted.
const loadNoReferences = async () => {
	throw new Error( "the v1 entry blob carries its own references" );
};

/*
================
welcome

The gateway welcome frame the session answers before entry.
================
*/
function welcome() {
	const p = new Uint8Array( 27 );
	p[0] = 2;
	p[10] = 16;
	p.fill( 7, 11 );
	return p;
}

/*
================
entered

The entered answer carrying one v1 entry blob.
================
*/
function entered( value ) {
	const blob = Buffer.from( JSON.stringify( { v: 1, bootstrap: value } ) ), p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	return p;
}

// The gid latch frame (0x32a6) naming the local player.
const latch = Buffer.alloc( 8 );
latch.writeUInt32LE( LOCAL_GID );

/*
================
finish

The entry finish: gid latch, object-list start and entry done.
================
*/
function finish( socket ) {
	socket.receive( 0x32a6, latch );
	socket.receive( 0x30cb, Uint8Array.of( 1, 0, 0 ) );
	socket.receive( 0x330a, new Uint8Array() );
}

function wornIds( view ) {
	const actor = view.read( LOCAL_GID );
	return (actor?.avatars ?? []).map( a => a.refObjId ).sort( ( a, b ) => a - b );
}

function storedIds( view ) {
	return (view.gameplay()?.avatarInventory ?? []).map( a => a.refObjId ).sort( ( a, b ) => a - b );
}

/*
================
driveEntry

One full entry (optionally a town re-entry after the 0x3369 reset) on a
fresh session, asserting both avatar copies agree at each entry.
================
*/
async function driveEntry( t, withProjectionRows ) {
	const sockets = socketHarness( t ),
		world = createWorldSession( async () => "ticket", loadNoReferences, ignoreIncident ),
		view = createPresentation();
	const accept = () => {
		let batch;
		while ( batch = world.take() ) {
			view.apply( batch );
			world.ack( batch.sequence );
		}
	};
	try {
		world.enter( "fixture", "shard", "http://localhost:9000" );
		await settle();
		world.step( 1 );
		const socket = sockets[0];
		socket.onopen();
		socket.receive( 2, welcome() );
		world.step( 2 );
		await settle();
		world.step( 3 );
		socket.receive( 7, entered( avatarBootstrap( withProjectionRows ) ) );
		finish( socket );
		world.step( 4 );
		accept();
		world.step( 5 );
		accept();
		world.ready();
		assert.equal( world.status().phase, "world" );
		assert.deepEqual( storedIds( view ), [ HAT, ATTACH ], "gameplay stored after entry" );
		assert.deepEqual( wornIds( view ), [ HAT, ATTACH ], "actor worn after entry" );

		// Town re-entry: reset first, acknowledged before the delayed blob.
		socket.receive( 0x3369, Uint8Array.of( 0x4f, 0x6b ) );
		world.step( 6 );
		accept();
		socket.receive( 7, entered( avatarBootstrap( withProjectionRows ) ) );
		finish( socket );
		world.step( 7 );
		accept();
		world.step( 8 );
		accept();
		world.ready();
		assert.equal( world.status().phase, "world" );
		assert.deepEqual( storedIds( view ), [ HAT, ATTACH ], "gameplay stored after re-entry" );
		assert.deepEqual( wornIds( view ), [ HAT, ATTACH ], "actor worn after re-entry" );
	} finally {
		world.dispose();
		view.dispose();
	}
}

test("avatar pieces stay worn across a town re-entry", async t => {
	await driveEntry( t, true );
});

test("the drawn avatar set follows the avatar item rows when the projection rows are empty", async t => {
	await driveEntry( t, false );
});
