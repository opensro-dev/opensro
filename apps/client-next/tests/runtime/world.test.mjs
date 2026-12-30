/*
===========================================================================

world.test.mjs - tests for the client modules it imports

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "../../tools/project.mjs";
import { defined } from "../helpers/defined.mjs";
import { createShownGameplay } from "../helpers/shown-gameplay.mjs";

/*
================
ignoreIncident

The incident reporter for sessions whose test is not about incidents.
================
*/
function ignoreIncident() {}
/*
================
load
================
*/
async function load( file ) {
	return import( sourceFileUrl( path.join( root, file ) ).href );
}
const { createEntities } = await load( "src/engine/runtime/simulation/worker/session/world/entities/entities.ts" );
const { createWorldSession } = await load( "src/engine/runtime/simulation/worker/session/world/world.ts" );
const { outOfMemoryFailure } = await load( "src/engine/runtime/simulation/worker/network/network.ts" );
const { createSessionHttp } = await load( "src/engine/runtime/simulation/worker/session/http/http.ts" );
const { equipmentBand } = await load( "src/engine/foundation/gameplay/peer-appearance.ts" );
const { createPresentation } = await load( "src/engine/runtime/presentation/presentation.ts" );
const { createSimulationInput } = await load( "src/engine/runtime/simulation/worker/input/input.ts" );

test("journal admits the expanded startup catalogue and compacts excessive queued bytes into a resync", () => {
	const owner = createEntities();
	const state = {
		localGid: 1,
		skillCatalog: [ { id: 1, name: "x".repeat( 10 << 20 ) } ],
		error: "z".repeat( 10 << 20 )
	};
	owner.publish( { kind: "gameplay", state } );
	// A queued gameplay snapshot is superseded rather than added
	// (world-journal-gameplay.test.mjs); a bootstrap is never merged. Past
	// the byte budget the queue compacts instead of throwing: the take
	// republishes the world whole on a new epoch, and the events queued
	// behind the drop ride after it.
	owner.publish( { kind: "bootstrap", value: { name: "y".repeat( 7 << 20 ) } } );
	assert.equal( owner.resyncs(), 1 );
	const batch = owner.take();
	assert.deepEqual( batch.events.map( event => event.kind ), [ "reset", "synchronized", "bootstrap" ] );
	owner.ack( batch.sequence );
	assert.equal( owner.synchronized(), true );
	owner.publish( { kind: "gameplay", state: { localGid: 1 } } );
	assert.equal( owner.take().events.length, 1 );
});
test("world reset clears old projection and preserves subsequent events atomically", () => {
	const p = createPresentation();
	p.apply( {
		sequence: 1,
		events: [ { kind: "bootstrap", value: { old: true } }, { kind: "gameplay", state: { localGid: 1 } }, {
			kind: "native",
			opcode: 256,
			payload: new Uint8Array( [ 1 ] )
		} ]
	} );
	assert.equal( p.apply( { sequence: 2, events: [ { kind: "reset", epoch: 1 } ] } ), true );
	assert.equal( p.bootstrap(), null );
	assert.equal( p.gameplay(), null );
	assert.deepEqual( p.takeNative(), [] );
	assert.throws( () =>
		p.apply( { sequence: 3, events: [ { kind: "reset", epoch: 2 }, { kind: "synchronized", epoch: 1 } ] } )
	);
	assert.equal(
		p.apply( {
			sequence: 3,
			events: [ { kind: "reset", epoch: 2 }, { kind: "bootstrap", value: { next: true } } ]
		} ),
		true
	);
	assert.deepEqual( p.bootstrap(), { next: true } );
	p.dispose();
	assert.equal( p.gameplay(), null );
});
const fixture = JSON.parse(
	fs.readFileSync(
		path.resolve( root, "../server/internal/game/enterworld/testdata/monster_spawn_fixture.json" ),
		"utf8"
	)
);
const bootstrap = {
	protocolVersion: 3,
	nativeResult: 1,
	refObjSnapshot: fixture.refObjSnapshot,
	localPlayerEntry: { modelRef: 1933, startProfile: { regionId: 25256, x: 1, y: 2, z: 3, angle: 0 } }
};
const rows = fixture.packets.map( p => ({ opcode: p.opcode, payload: Buffer.from( p.payloadHex, "hex" ) }) );
/*
================
flush
================
*/
function flush( owner ) {
	const batch = owner.take();
	if ( batch ) owner.ack( batch.sequence );
	return batch;
}

test("body state follows the reliable entity journal without changing life or membership", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	for ( const row of rows ) owner.receive( row );
	const spawn = flush( owner ).events.find( e => e.kind === "spawn" ).entity;
	const packet = value => {
		const payload = Buffer.alloc( 6 );
		payload.writeUInt32LE( spawn.gid );
		payload[4] = 4;
		payload[5] = value;
		return { opcode: 0x3122, payload };
	};
	owner.receive( packet( 4 ) );
	const invisible = owner.take(), state = invisible.events.find( e => e.kind === "state" ).entity;
	assert.equal( state.appearanceState[2], 4 );
	assert.equal( state.appearanceState[0], spawn.appearanceState[0] );
	assert.equal( owner.count(), 1 );
	owner.receive( packet( 4 ) );
	owner.ack( invisible.sequence );
	assert.equal( owner.take(), null, "repeated setter has no side effects" );
	owner.receive( packet( 0 ) );
	assert.equal( flush( owner ).events.find( e => e.kind === "state" ).entity.appearanceState[2], 0 );
	assert.equal( state.appearanceState[2], 4, "older detached journal remains unchanged" );
	owner.dispose();
});

test("stalled presentation retains one sampled pose per mover without dropping lifecycle changes", () => {
	const owner = createEntities();
	owner.bootstrap( { ...bootstrap, refObjSnapshot: [ { refObjId: 1, kind: "npc" } ] } );
	flush( owner );
	for ( let gid = 1; gid <= 140; gid++ ) {
		const p = Buffer.alloc( 49 );
		p.writeUInt32LE( 1 );
		p.writeUInt32LE( gid, 4 );
		p.writeUInt16LE( 257, 8 );
		p[25] = 3;
		p.writeFloatLE( 8, 32 );
		p.writeFloatLE( 22, 36 );
		p.writeFloatLE( 100, 40 );
		p[45] = 1;
		owner.receive( { opcode: 0x30d7, payload: p }, 0 );
		const move = Buffer.alloc( 14 );
		move.writeUInt32LE( gid );
		move[4] = 1;
		move.writeUInt16LE( 257, 5 );
		move.writeInt16LE( 10000, 7 );
		owner.receive( { opcode: 0xb738, payload: move }, 0 );
	}
	const inflight = owner.take(), before = JSON.stringify( inflight );
	for ( let tick = 1; tick <= 600; tick++ ) owner.step( tick * 16 );
	assert.equal( JSON.stringify( inflight ), before, "offered batches are immutable" );
	assert.equal( owner.take(), null );
	owner.die( 1 );
	owner.step( 9616 );
	owner.ack( inflight.sequence );
	const next = owner.take();
	assert.equal( next.events.length, 140, "84,000 sampled poses and the death collapse to one row per mover" );
	const states = next.events.filter( e => e.kind === "state" && e.entity.gid === 1 );
	// The death is the mover's newest row (#2868): it replaces the queued
	// pose and is never lost behind it.
	assert.equal( states.length, 1 );
	assert.equal( states[0].entity.appearanceState[0], 2 );
	assert.equal( next.events.find( e => e.entity?.gid === 2 ).entity.x, owner.read( 2 ).x );
	owner.ack( next.sequence );
	owner.step( 9632 );
	const after = flush( owner );
	assert.equal( after.events.length, 139 );
	owner.dispose();
});

test("a stalled consumer coalesces one entity's states into one row and never compacts (#2868)", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	for ( const row of rows ) owner.receive( row );
	const spawn = flush( owner ).events.find( e => e.kind === "spawn" ).entity;
	const packet = value => {
		const payload = Buffer.alloc( 6 );
		payload.writeUInt32LE( spawn.gid );
		payload[4] = 4;
		payload[5] = value;
		return { opcode: 0x3122, payload };
	};
	// The live failure: about 1000 states queued behind a batch the main
	// thread did not acknowledge for 4.5 s filled the 32 MiB bound and
	// compacted ("state":1017 of 1105 dropped). Before the fix every
	// state queued on its own and this flood compacted.
	owner.publish( { kind: "native", opcode: 0x7777, payload: Uint8Array.of( 1 ) } );
	const inflight = owner.take();
	for ( let i = 0; i < 200000; i++ ) owner.receive( packet( i % 2 ? 4 : 0 ) );
	owner.receive( packet( 4 ) );
	assert.equal( owner.resyncs(), 0, "no compaction: the queue holds one row per entity" );
	assert.deepEqual( owner.takeDegradations().filter( d => d.code === "world-journal-resync" ), [] );
	owner.ack( inflight.sequence );
	const next = owner.take();
	const states = next.events.filter( e => e.kind === "state" && e.entity.gid === spawn.gid );
	assert.equal( states.length, 1 );
	assert.equal( states[0].entity.appearanceState[2], 4, "the newest row wins" );
	owner.dispose();
});

test("a stalled consumer's backlog compacts into a resync instead of killing the session", () => {
	const owner = createEntities();
	const p = createPresentation();
	owner.bootstrap( bootstrap );
	p.apply( flush( owner ) );
	for ( const row of rows ) owner.receive( row );
	const entered = flush( owner );
	p.apply( entered );
	const spawn = entered.events.find( e => e.kind === "spawn" ).entity;
	assert.equal( owner.synchronized(), true );
	assert.ok( p.read( spawn.gid ) );
	// The consumer stalls: one batch is taken and not acknowledged while
	// the wire keeps producing lifecycle changes behind it - a hidden or
	// frozen tab, the 2026-10-24 backlog deaths. The queue used to throw
	// at 32 MiB.
	owner.publish( { kind: "native", opcode: 0x7777, payload: Uint8Array.of( 1 ) } );
	const inflight = owner.take();
	const packet = value => {
		const payload = Buffer.alloc( 6 );
		payload.writeUInt32LE( spawn.gid );
		payload[4] = 4;
		payload[5] = value;
		return { opcode: 0x3122, payload };
	};
	// States of one entity coalesce into its one queued row (#2868), so
	// the flood that passes the bound carries events a row cannot replace:
	// a cue before each state, which the rebuilt snapshot supersedes.
	for ( let i = 0; owner.resyncs() === 0 && i < 200000; i++ ) {
		owner.publish( { kind: "ui-sound", handle: "SND_COS_SUMMON", at: i } );
		owner.receive( packet( i % 2 ? 4 : 0 ) );
	}
	assert.equal( owner.resyncs(), 1, "the flood compacts instead of throwing" );
	// On its return the consumer applies the stalled batch as offered,
	// acks it, and the next take is the rebuilt world on a new epoch.
	p.apply( inflight );
	owner.ack( inflight.sequence );
	const resync = owner.take();
	// The cue whose append tripped the bound queues behind the drop.
	assert.ok( resync.events.filter( e => e.kind === "ui-sound" ).length <= 1 );
	assert.deepEqual(
		resync.events.map( e => e.kind ).filter( kind => kind !== "ui-sound" ),
		[ "reset", "bootstrap", "spawn", "synchronized" ]
	);
	assert.equal( resync.events[2].entity.gid, spawn.gid );
	// #1481: the rebuilt batch is marked as a journal resync, so the
	// presentation updates held characters in place instead of fading
	// them in again; an entry publication stays unmarked.
	assert.equal( resync.events[0].resync, true );
	assert.equal( resync.events[2].resync, true );
	assert.equal( owner.synchronized(), false );
	assert.equal( p.apply( resync ), true );
	assert.ok( p.read( spawn.gid ), "the rebuilt world holds the entity" );
	owner.ack( resync.sequence );
	assert.equal( owner.synchronized(), true );
	// Normal journaling resumes behind the resync.
	owner.receive( packet( 4 ) );
	owner.receive( packet( 0 ) );
	assert.equal( flush( owner ).events.at( -1 ).entity.appearanceState[2], 0 );
	owner.dispose();
	p.dispose();
});

test("one-shot natives queued before a compaction ride the resync in order", () => {
	const owner = createEntities();
	const p = createPresentation();
	owner.bootstrap( bootstrap );
	p.apply( flush( owner ) );
	for ( const row of rows ) owner.receive( row );
	const entered = flush( owner );
	p.apply( entered );
	const spawn = entered.events.find( e => e.kind === "spawn" ).entity;
	const notice = marker => ({ kind: "native", opcode: 0x300c, payload: Uint8Array.of( marker ) });
	// The consumer stalls on an unacknowledged batch (which carries one
	// native of its own) while two more one-shots queue behind it; a
	// lifecycle flood then compacts the queue (#1482). The rebuilt snapshot
	// supersedes the flood, never the one-shots.
	owner.publish( notice( 0 ) );
	const inflight = owner.take();
	owner.publish( notice( 1 ) );
	owner.publish( notice( 2 ) );
	const packet = value => {
		const payload = Buffer.alloc( 6 );
		payload.writeUInt32LE( spawn.gid );
		payload[4] = 4;
		payload[5] = value;
		return { opcode: 0x3122, payload };
	};
	// States of one entity coalesce into its one queued row (#2868), so
	// the flood that passes the bound carries events a row cannot replace:
	// a cue before each state, which the rebuilt snapshot supersedes.
	for ( let i = 0; owner.resyncs() === 0 && i < 200000; i++ ) {
		owner.publish( { kind: "ui-sound", handle: "SND_COS_SUMMON", at: i } );
		owner.receive( packet( i % 2 ? 4 : 0 ) );
	}
	assert.equal( owner.resyncs(), 1, "the flood compacts instead of throwing" );
	// A native queued behind the drop is newer than the kept ones.
	owner.publish( notice( 3 ) );
	p.apply( inflight );
	owner.ack( inflight.sequence );
	const resync = owner.take();
	// The cue whose append tripped the bound queues behind the drop.
	assert.ok( resync.events.filter( e => e.kind === "ui-sound" ).length <= 1 );
	assert.deepEqual(
		resync.events.map( e => e.kind ).filter( kind => kind !== "ui-sound" ),
		[ "reset", "bootstrap", "spawn", "synchronized", "native", "native", "native" ]
	);
	assert.equal( p.apply( resync ), true );
	assert.deepEqual(
		p.takeNative().map( e => e.payload[0] ),
		[ 1, 2, 3 ],
		"the kept one-shots arrive oldest first, ahead of the post-drop native"
	);
	owner.ack( resync.sequence );
	owner.dispose();
	p.dispose();
});

test("compaction keeps only the newest one-shot natives past the retention bound", () => {
	const owner = createEntities();
	const indexed = index => {
		const payload = new Uint8Array( 4 );
		new DataView( payload.buffer ).setUint32( 0, index, true );
		return { kind: "native", opcode: 0x300c, payload };
	};
	for ( let i = 0; i < 1100; i++ ) owner.publish( indexed( i ) );
	assert.equal( owner.resyncs(), 0 );
	// One oversized snapshot publish trips the byte budget and compacts.
	owner.publish( { kind: "gameplay", state: { localGid: 1, error: "z".repeat( 20 << 20 ) } } );
	assert.equal( owner.resyncs(), 1 );
	const resync = owner.take();
	const natives = resync.events.filter( e => e.kind === "native" );
	assert.equal( natives.length, 1024, "the retention bound caps the kept one-shots" );
	const indexOf = event =>
		new DataView( event.payload.buffer, event.payload.byteOffset, event.payload.byteLength ).getUint32( 0, true );
	assert.equal( indexOf( natives[0] ), 1100 - 1024, "the oldest one-shots are shed first" );
	assert.equal( indexOf( natives.at( -1 ) ), 1099, "the newest one-shot is kept" );
	owner.ack( resync.sequence );
	owner.dispose();
});

test("an oversized one-shot is shed without shielding the smaller ones around it", () => {
	const owner = createEntities();
	const small = marker => ({ kind: "native", opcode: 0x300c, payload: Uint8Array.of( marker ) });
	owner.publish( small( 1 ) );
	owner.publish( { kind: "native", opcode: 0x300c, payload: new Uint8Array( (1 << 20) + 1 ) } );
	owner.publish( small( 2 ) );
	owner.publish( { kind: "gameplay", state: { localGid: 1, error: "z".repeat( 20 << 20 ) } } );
	assert.equal( owner.resyncs(), 1 );
	const resync = owner.take();
	assert.deepEqual(
		resync.events.filter( e => e.kind === "native" ).map( e => e.payload[0] ),
		[ 1, 2 ],
		"the native past the byte bound is shed; its neighbours are kept in order"
	);
	owner.ack( resync.sequence );
	owner.dispose();
});

test("reliable journal compacts past 8192 events and teardown never publishes a reset", () => {
	const owner = createEntities();
	for ( let i = 0; i < 8192; i++ ) {
		owner.publish( { kind: "native", opcode: 0x7777, payload: Uint8Array.of( i & 255 ) } );
	}
	assert.equal( owner.resyncs(), 0 );
	owner.publish( { kind: "native", opcode: 0x7777, payload: new Uint8Array() } );
	assert.equal( owner.resyncs(), 1, "the 8193rd event compacts the queue instead of throwing" );
	assert.doesNotThrow( () => owner.dispose() );
	assert.equal( owner.take(), null );
});
test("native grouped region removals commit at finalize across packed and split chunks", () => {
	for ( const split of [ 1, 3, 4, 7, 8 ] ) {
		const owner = createEntities();
		owner.bootstrap( bootstrap );
		flush( owner );
		for ( const row of rows ) owner.receive( row );
		flush( owner );
		const gid = fixture.expect.gid;
		const ids = Buffer.alloc( 8 );
		ids.writeUInt32LE( gid );
		ids.writeUInt32LE( 0xfefefefe, 4 );
		owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 2, 2, 0 ) } );
		owner.receive( { opcode: 0x3417, payload: ids.subarray( 0, split ) } );
		owner.receive( { opcode: 0x3417, payload: ids.subarray( split ) } );
		assert.equal( owner.count(), 1 );
		assert.equal( owner.take(), null );
		owner.receive( { opcode: 0x330a, payload: new Uint8Array() } );
		assert.equal( owner.count(), 0 );
		assert.deepEqual( flush( owner ).events.map( e => e.kind ), [ "despawn", "despawn", "synchronized" ] );
		for ( const row of rows ) owner.receive( row );
		assert.equal( owner.count(), 1, "the returning region can respawn its identities" );
		owner.dispose();
	}
});
test("grouped removal count, incomplete data and operation bounds remain enforced", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	assert.throws(
		() => owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 3, 0, 0 ) } ),
		/Invalid object-list/
	);
	owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 2, 1, 0 ) } );
	assert.throws( () => owner.receive( { opcode: 0x3417, payload: new Uint8Array( 5 ) } ), /declared count/ );
	owner.receive( { opcode: 0x3417, payload: Uint8Array.of( 1, 0, 0 ) } );
	assert.throws( () => owner.receive( { opcode: 0x330a, payload: new Uint8Array() } ), /Incomplete/ );
	owner.receive( { opcode: 0x3417, payload: Uint8Array.of( 0 ) } );
	owner.receive( { opcode: 0x330a, payload: new Uint8Array() } );
	flush( owner );
	owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 2, 0, 0 ) } );
	owner.receive( { opcode: 0x3417, payload: new Uint8Array() } );
	owner.receive( { opcode: 0x330a, payload: new Uint8Array() } );
	owner.dispose();
});
test("object-list chunks without an open bracket are dropped instead of killing the session", () => {
	// #2882: this exact 27-byte chunk arrived with no bracket open (the
	// bracket was split away before it, or it is a replayed tail after the
	// finalize) and "Unexpected object-list chunk" killed the session.
	// Native 0x77BDC0 appends into the persistent key-0 buffer that the
	// next start (0x77BD30) rewinds, so stray bytes are never consumed.
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	const stray = Uint8Array.from(
		Buffer.from( "b8050000008e6905006f5d05c08a439e3374454d6833448a590000", "hex" )
	);
	assert.doesNotThrow( () => owner.receive( { opcode: 0x3417, payload: stray } ) );
	assert.equal( owner.count(), 0 );
	assert.equal( owner.take(), null );
	for ( const row of rows ) owner.receive( row );
	flush( owner );
	assert.equal( owner.count(), 1, "the next well-formed bracket still commits" );
	assert.doesNotThrow(
		() => owner.receive( rows[1] ),
		"a replayed copy of the committed chunk after finalize is dropped too"
	);
	assert.equal( owner.count(), 1 );
	assert.equal( owner.take(), null );
	owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 1, 1, 0 ) } );
	owner.receive( rows[1] );
	assert.throws(
		() => owner.receive( rows[1] ),
		/Unexpected object-list chunk/,
		"a chunk past the declared count of an open bracket still throws"
	);
	owner.dispose();
});
test("server-pinned monster rows commit atomically and synchronize only after acknowledgement", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	owner.receive( rows[0] );
	owner.receive( rows[1] );
	assert.equal( owner.count(), 0 );
	assert.equal( owner.take(), null );
	owner.receive( rows[2] );
	assert.equal( owner.count(), 1 );
	assert.equal( owner.synchronized(), false );
	const batch = owner.take();
	assert.equal( owner.take(), null );
	const entity = batch.events.find( e => e.kind === "spawn" ).entity;
	for ( const key of [ "gid", "refObjId", "regionId", "x", "y", "z", "name" ] ) {
		assert.equal( entity[key], fixture.expect[key] );
	}
	assert.throws( () => owner.ack( batch.sequence + 1 ) );
	owner.ack( batch.sequence );
	assert.equal( owner.synchronized(), true );
});
test("truncated groups and duplicate spawn identities never publish a partial list", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	owner.receive( rows[0] );
	assert.throws( () => owner.receive( rows[2] ), /Incomplete/ );
	assert.equal( owner.count(), 0 );
	assert.equal( owner.take(), null );
	const other = createEntities();
	other.bootstrap( bootstrap );
	flush( other );
	other.receive( { opcode: 0x30cb, payload: Uint8Array.of( 1, 2, 0 ) } );
	other.receive( rows[1] );
	other.receive( rows[1] );
	assert.throws( () => other.receive( rows[2] ), /Duplicate/ );
	assert.equal( other.count(), 0 );
});
test("lifecycle remains ordered across backpressure and presentation applies before ack", () => {
	const owner = createEntities(), view = createPresentation();
	owner.bootstrap( bootstrap );
	const first = owner.take();
	for ( const row of rows ) owner.receive( row );
	assert.equal( owner.take(), null );
	view.apply( first );
	owner.ack( first.sequence );
	const next = owner.take();
	view.apply( next );
	owner.ack( next.sequence );
	assert.equal( view.count(), 1 );
	const payload = Buffer.alloc( 4 );
	payload.writeUInt32LE( fixture.expect.gid );
	owner.receive( { opcode: 0x36ab, payload } );
	const removal = owner.take();
	view.apply( removal );
	owner.ack( removal.sequence );
	assert.equal( view.count(), 0 );
	assert.throws( () => view.apply( removal ), /gap/ );
});
test("unknown native families remain byte-exact in the acknowledged journal", () => {
	const owner = createEntities();
	const payload = Uint8Array.of( 8, 9, 10 );
	owner.receive( { opcode: 0x7777, payload } );
	payload[0] = 0;
	assert.deepEqual( [ ...owner.take().events[0].payload ], [ 8, 9, 10 ] );
});
test("object-list staging rejects oversized chunks before copying and releases its reservation", () => {
	const owner = createEntities();
	owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 1, 10, 0 ) } );
	const payload = new Uint8Array( (1 << 20) - 2 );
	for ( let i = 0; i < 7; i++ ) owner.receive( { opcode: 0x3417, payload } );
	let copied = false;
	payload.slice = () => {
		copied = true;
		throw new Error( "must not copy" );
	};
	assert.throws( () => owner.receive( { opcode: 0x3417, payload } ), /staging capacity/ );
	assert.equal( copied, false );
	assert.equal( owner.take(), null );
	owner.clear();
	flush( owner );
	owner.receive( { opcode: 0x30cb, payload: Uint8Array.of( 1, 0, 0 ) } );
	owner.receive( { opcode: 0x330a, payload: new Uint8Array() } );
	const batch = owner.take();
	owner.ack( batch.sequence );
	assert.equal( owner.synchronized(), true );
});
/*
================
socketHarness
================
*/
function socketHarness( t ) {
	const sockets = [];
	/*
================
Socket
================
	*/
	class Socket {
		static OPEN = 1;
		readyState = 1;
		bufferedAmount = 0;
		sent = [];
		constructor( url ) {
			this.url = url;
			sockets.push( this );
		}
		/*
================
send
================
		*/
		send( bytes ) {
			this.sent.push( bytes.slice() );
		}
		/*
================
close
================
		*/
		close() {}
		/*
================
receive
================
		*/
		receive( op, payload ) {
			const bytes = new Uint8Array( payload.length + 2 );
			new DataView( bytes.buffer ).setUint16( 0, op, true );
			bytes.set( payload, 2 );
			this.onmessage?.( { data: bytes.buffer } );
		}
	}
	const original = Object.getOwnPropertyDescriptor( globalThis, "WebSocket" );
	Object.defineProperty( globalThis, "WebSocket", { value: Socket, configurable: true } );
	t.after( () => Object.defineProperty( globalThis, "WebSocket", original ) );
	return sockets;
}
const settle = () => new Promise( r => setImmediate( r ) );
// Wall-clock bound for asynchronous admission work (digests, decoding).
const WORLD_ADMISSION_BUDGET_MS = 10000;
/*
================
welcome
================
*/
function welcome( resumed = false ) {
	const p = new Uint8Array( 27 );
	p[0] = 2;
	p[1] = +resumed;
	p[10] = 16;
	p.fill( 7, 11 );
	return p;
}
/*
================
entered
================
*/
function entered( value = bootstrap ) {
	const blob = Buffer.from( JSON.stringify( { v: 1, bootstrap: value } ) ), p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	return p;
}

test("restart completion survives an immediate transport BYE and retires the admitted world once", async t => {
	const sockets = socketHarness( t ), world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	world.depart( 2 );
	assert.deepEqual( [ ...socket.sent.at( -1 ) ], [ 0xb7, 0x70, 2 ] );
	assert.equal( world.status().phase, "world" );
	socket.receive( 0xb0b7, Uint8Array.of( 1, 5, 2 ) );
	world.step( 100 );
	flush( world );
	world.step( 5100 );
	assert.equal( world.status().phase, "world" );
	assert.equal( world.takeDeparture(), 0 );
	flush( world );
	socket.receive( 0x315a, new Uint8Array() );
	socket.receive( 5, Uint8Array.of( 0 ) );
	world.step( 5200 );
	assert.equal( world.status().phase, "disconnected" );
	assert.equal( world.status().admitted, false );
	assert.equal( world.status().error, undefined );
	assert.equal( world.takeDeparture(), 2 );
	assert.equal( world.takeDeparture(), 0 );
	world.step( 9000 );
	assert.equal( sockets.length, 1 );
	world.dispose();
});
test("fresh admission on reconnect; WELCOME cannot reuse an old bootstrap barrier", async t => {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			return `ticket-${mints.length}`;
		},
		undefined,
		ignoreIncident
	);
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	assert.equal( first.url.toString(), "ws://localhost:9000/transport/ws" );
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	assert.equal( first.sent.at( -1 )[0], 6 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	assert.equal( world.status().phase, "entering-world" );
	const batch = world.take();
	world.ack( batch.sequence );
	world.step( 5 );
	assert.equal( world.status().phase, "world" );
	first.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 5 );
	flush( world );
	world.ready();
	first.bufferedAmount = 1 << 20;
	assert.throws( () => world.command( { kind: "select", gid: fixture.expect.gid } ), /outbound backlog/ );
	first.bufferedAmount = 0;
	const sent = first.sent.length;
	world.command( { kind: "select", gid: fixture.expect.gid } );
	assert.equal( first.sent.length, sent + 1 );
	const input = createSimulationInput();
	input.receive( {
		first: 1,
		last: 1,
		commands: [ { kind: "key", code: "Escape", down: true, timeMs: 5, sequence: 1 } ]
	} );
	const beforeEscape = first.sent.length;
	input.commit();
	// Escape is UI-only (69F450): no action cancel reaches the wire.
	assert.equal( first.sent.length, beforeEscape );
	assert.equal( input.lastAccepted(), 1 );
	world.disconnect();
	world.reconnect();
	await settle();
	world.step( 6 );
	const second = sockets[1];
	second.onopen();
	second.receive( 2, welcome( true ) );
	world.step( 7 );
	assert.equal( world.status().phase, "entering-world" );
	// Resumed server traffic may precede its fresh EnterWorld response.
	second.receive( 0x7777, Uint8Array.of( 1 ) );
	world.step( 8 );
	assert.equal( world.status().phase, "entering-world" );
	await settle();
	world.step( 9 );
	second.receive( 7, entered() );
	for ( const row of rows ) second.receive( row.opcode, row.payload );
	world.step( 10 );
	assert.equal( world.status().phase, "entering-world" );
	let pending;
	while ( (pending = world.take()) ) world.ack( pending.sequence );
	world.step( 11 );
	assert.equal( world.status().phase, "world" );
	assert.deepEqual( mints, [ "transport", "enterworld", "transport", "enterworld" ] );
	world.dispose();
});
/*
================
partyFrames

The 0xB0D5 seed and a two-member 0x35D6 roster, then one 0x3E58 type-6
member delta, as the party lane sends them.
================
*/
function partyFrames( selfId, peerId ) {
	const word = n => {
		const b = Buffer.alloc( 4 );
		b.writeUInt32LE( n );
		return [ ...b ];
	};
	const name = s => [ Buffer.byteLength( s ), 0, ...Buffer.from( s ) ];
	const row = ( id, who ) => [
		0x37,
		...word( id ),
		...name( who ),
		...word( 1907 ),
		20,
		0x9a,
		1,
		1,
		10,
		0,
		0,
		0,
		20,
		0,
		...word( 0 )
	];
	return {
		seed: Uint8Array.from( [ 1, ...word( selfId ) ] ),
		roster: Uint8Array.from( [
			3,
			...word( selfId ),
			0,
			2,
			...row( selfId, "fixture" ),
			...row( peerId, "Other" )
		] ),
		delta: level =>
			Uint8Array.from( [ 6, ...word( peerId ), 0x26, level, 0x9a, 1, 1, 11, 0, 0, 0, 20, 0, ...word( 0 ) ] )
	};
}
test("a resumed session keeps the party, so the next member delta applies after loading completed", async t => {
	const sockets = socketHarness( t ), world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	const presentation = createPresentation(), party = partyFrames( 11, 22 );
	const drain = () => {
		let batch;
		while ( (batch = world.take()) ) {
			world.ack( batch.sequence );
			presentation.apply( batch );
		}
	};
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	drain();
	world.step( 5 );
	// Loading completes: travelReady retires the login's reset latch.
	world.ready();
	first.receive( 0xb0d5, party.seed );
	first.receive( 0x35d6, party.roster );
	world.step( 6 );
	const arrival = world.take();
	if ( !arrival ) throw Error( "No batch after the ready" );
	assert.ok(
		arrival.events.filter( e => e.kind === "ui-sound" && e.handle === "SND_WARP" ).length === 1,
		"One portal cue after login"
	);
	world.ack( arrival.sequence );
	presentation.apply( arrival );
	drain();
	assert.equal( defined( presentation.gameplay() ).social.members.length, 2 );
	world.disconnect();
	world.reconnect();
	await settle();
	world.step( 7 );
	const second = sockets[1];
	second.onopen();
	second.receive( 2, welcome( true ) );
	world.step( 8 );
	await settle();
	world.step( 9 );
	// The resumed EnterWorld result precedes its own reset (login order).
	second.receive( 7, entered() );
	for ( const row of rows ) second.receive( row.opcode, row.payload );
	world.step( 10 );
	drain();
	world.step( 11 );
	world.ready();
	second.receive( 0x3e58, party.delta( 21 ) );
	world.step( 12 );
	const resumedArrival = world.take();
	if ( resumedArrival ) {
		assert.ok(
			resumedArrival.events.filter( e => e.kind === "ui-sound" && e.handle === "SND_WARP" ).length === 1,
			"One portal cue after a resumed login"
		);
		world.ack( resumedArrival.sequence );
		presentation.apply( resumedArrival );
	}
	drain();
	assert.equal( world.status().phase, "world" );
	assert.equal( world.status().error, undefined );
	const social = defined( presentation.gameplay() ).social;
	assert.deepEqual( social.members.map( m => m.id ), [ 11, 22 ] );
	assert.equal( social.members[1].level, 21 );
	world.dispose();
	presentation.dispose();
});
test("logout/disposal rejects a late token and opens no socket", async t => {
	const sockets = socketHarness( t );
	let resolve;
	const world = createWorldSession( () => new Promise( r => resolve = r ), undefined, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	world.dispose();
	defined( resolve )( "late" );
	await settle();
	world.step( 1 );
	assert.equal( sockets.length, 0 );
});
test("unexpected close retries with a new ticket and rejects a lost resume", async t => {
	const sockets = socketHarness( t ), mints = [], incidents = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			return "ticket";
		},
		undefined,
		incident => incidents.push( incident )
	);
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	assert.equal( world.status().phase, "world" );
	first.onclose( { code: 1006, reason: "", wasClean: false } );
	world.step( 6 );
	assert.equal( world.status().phase, "reconnecting" );
	world.step( 255 );
	assert.equal( sockets.length, 1 );
	world.step( 256 );
	await settle();
	world.step( 257 );
	assert.equal( sockets.length, 2 );
	assert.deepEqual( mints, [ "transport", "enterworld", "transport" ] );
	sockets[1].onopen();
	sockets[1].receive( 2, welcome( false ) );
	world.step( 258 );
	assert.equal( world.status().phase, "disconnected" );
	assert.match( world.status().error, /could not resume/ );
	// An expired resume is an expected end: the player is told to log in
	// again, and no game-error incident is filed (only the close itself).
	assert.match( world.status().disconnectMessage, /log in again/ );
	// The close incident carries why the socket closed (GH #1428).
	assert.equal( incidents.length, 1 );
	assert.match( incidents[0].message, /^Transport connection closed \(WebSocket 1006, not clean, / );
	world.dispose();
});

test("a dropped session keeps retrying through the resume grace, then gives up", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	assert.equal( world.status().phase, "world" );
	first.onclose( { code: 1006, reason: "", wasClean: false } );
	world.step( 6 );
	assert.equal( world.status().phase, "reconnecting" );
	// Every attempt fails at once, as while the network is down.
	let clock = 7, failures = 0;
	while ( clock < 40000 && world.status().phase === "reconnecting" ) {
		world.step( clock );
		await settle();
		world.step( clock );
		const latest = sockets[sockets.length - 1];
		if ( sockets.length - 1 > failures ) {
			failures++;
			latest.onclose( { code: 1006, reason: "", wasClean: false } );
			world.step( clock );
		}
		clock += 50;
	}
	assert.ok( failures > 3, `retried ${failures} times, more than the old fixed three` );
	assert.equal( world.status().phase, "disconnected" );
	assert.ok( clock >= 30000 && clock < 40000, `gave up at ${clock} ms, after the 30 s resume grace` );
	world.dispose();
});

test("a maintenance refusal is definitive and explains itself", async t => {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			throw new Error( "MAINTENANCE" );
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	assert.equal( world.status().phase, "disconnected" );
	assert.equal(
		world.status().error,
		"The server is under maintenance. Please try again later."
	);
	// Well past the retry backoff and the whole resume grace the refusal
	// still stands: no transport ever opened, no mint was ever retried.
	world.step( 60000 );
	await settle();
	world.step( 60001 );
	assert.equal( world.status().phase, "disconnected" );
	assert.deepEqual( mints, [ "transport" ] );
	assert.equal( sockets.length, 0 );
});

test("a coded entry refusal is generic and is not retried", async t => {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			throw new Error( "SHARD_OFFLINE" );
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	// The Agent answered with a refusal code that names nothing the
	// player can act on: the text stays the generic admission failure.
	assert.equal( world.status().phase, "disconnected" );
	assert.equal( world.status().error, "Admission request failed" );
	world.step( 60000 );
	await settle();
	world.step( 60001 );
	assert.deepEqual( mints, [ "transport" ] );
	assert.equal( sockets.length, 0 );
});

test("a maintenance refusal of a resume mint ends the session with its text", async t => {
	const sockets = socketHarness( t ), mints = [];
	let inWorld = false;
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			if ( inWorld ) throw new Error( "MAINTENANCE" );
			return "ticket";
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	assert.equal( world.status().phase, "world" );
	inWorld = true;
	first.onclose( { code: 1006, reason: "", wasClean: false } );
	world.step( 6 );
	assert.equal( world.status().phase, "reconnecting" );
	world.step( 256 );
	await settle();
	world.step( 257 );
	// The Agent answered the resume mint with the maintenance refusal:
	// definitive, with the maintenance text, deep inside the resume
	// grace where an answerless failure would still be retrying.
	assert.equal( world.status().phase, "disconnected" );
	assert.equal(
		world.status().error,
		"The server is under maintenance. Please try again later."
	);
	assert.deepEqual( mints, [ "transport", "enterworld", "transport" ] );
	world.step( 60000 );
	await settle();
	world.step( 60001 );
	assert.deepEqual( mints, [ "transport", "enterworld", "transport" ] );
	assert.equal( sockets.length, 1 );
});

// INTERNAL is a passing server failure, so it retries like no answer at all.
for ( const failed of [ "Admission rejected", "INTERNAL" ] ) {
	test(`a resume mint failing with ${failed} keeps the resume retry`, async t => {
		const sockets = socketHarness( t ), mints = [];
		let inWorld = false, failOnce = true;
		const world = createWorldSession(
			async kind => {
				mints.push( kind );
				if ( inWorld && failOnce && kind === "transport" ) {
					failOnce = false;
					throw new Error( failed );
				}
				return "ticket";
			},
			undefined,
			ignoreIncident
		);
		t.after( () => world.dispose() );
		world.enter( "fixture", "shard", "http://localhost:9000" );
		await settle();
		world.step( 1 );
		const first = sockets[0];
		first.onopen();
		first.receive( 2, welcome() );
		world.step( 2 );
		await settle();
		world.step( 3 );
		first.receive( 7, entered() );
		for ( const row of rows ) first.receive( row.opcode, row.payload );
		world.step( 4 );
		flush( world );
		world.step( 5 );
		assert.equal( world.status().phase, "world" );
		inWorld = true;
		first.onclose( { code: 1006, reason: "", wasClean: false } );
		world.step( 6 );
		assert.equal( world.status().phase, "reconnecting" );
		// The first resume mint gets no usable answer: the session stays in
		// the retry instead of ending, exactly as before coded refusals
		// became definitive.
		world.step( 256 );
		await settle();
		world.step( 257 );
		assert.equal( world.status().phase, "reconnecting" );
		assert.equal( world.status().error, "Admission request failed" );
		// The next attempt mints again and the session resumes.
		world.step( 757 );
		await settle();
		world.step( 758 );
		assert.equal( sockets.length, 2 );
		const second = sockets[1];
		second.onopen();
		second.receive( 2, welcome( true ) );
		world.step( 759 );
		await settle();
		world.step( 760 );
		second.receive( 7, entered() );
		for ( const row of rows ) second.receive( row.opcode, row.payload );
		world.step( 761 );
		flush( world );
		world.step( 762 );
		assert.equal( world.status().phase, "world" );
		assert.deepEqual( mints, [ "transport", "enterworld", "transport", "transport", "enterworld" ] );
	});
}

test("a fresh entry retries a stalled admission and enters", async t => {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			return "ticket";
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	assert.deepEqual( mints, [ "transport", "enterworld" ] );
	// The EnterWorld answer never comes: a full answer window of
	// silence fails the attempt, but the entry itself retries instead
	// of rejecting back to character select (#1416).
	world.step( 60004 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( world.status().error, "World connection timed out" );
	world.step( 60254 );
	await settle();
	world.step( 60255 );
	assert.equal( sockets.length, 2 );
	const second = sockets[1];
	second.onopen();
	second.receive( 2, welcome() );
	world.step( 60256 );
	await settle();
	world.step( 60257 );
	second.receive( 7, entered() );
	for ( const row of rows ) second.receive( row.opcode, row.payload );
	world.step( 60258 );
	flush( world );
	world.step( 60259 );
	assert.deepEqual( mints, [ "transport", "enterworld", "transport", "enterworld" ] );
	assert.equal( world.status().phase, "world" );
	assert.equal( world.status().error, undefined );
});

/*
================
a slow EnterWorld answer outlives the old admission window (#2867)

The EnterWorld answer is one multi-megabyte record. On the
WebTransport path its chunks prove the link as they land, but on the
socket a WebSocket message is atomic: no byte of the answer is
visible until the whole record lands, and the server's loading pings
queue behind it on the same ordered stream. A slow socket therefore
showed total silence well past the ten-second admission window, the
entry tore down a healthy answer mid-flight, retried into the same
download and gave up to character select with "World connection
timed out" - the world_entry_rejected reports of #2867, whose server
log shows each socket closing exactly one admission window after
the entry was presented. The answer wait now runs to the transport's
own idle bound, so an answer still streaming at half a minute lands.
================
*/
test("a slow EnterWorld answer outlives the old admission window", async t => {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			return "ticket";
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	assert.deepEqual( mints, [ "transport", "enterworld" ] );
	// Thirty seconds without one visible byte: the old admission
	// window failed this attempt at ten. The entry is still waiting.
	world.step( 30003 );
	assert.equal( world.status().phase, "entering-world" );
	assert.equal( world.status().error, undefined );
	// The answer lands whole, as a socket message does, and the entry
	// binds on the same attempt: no retry, no rejection.
	socket.receive( 7, entered() );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 30004 );
	flush( world );
	world.step( 30005 );
	assert.deepEqual( mints, [ "transport", "enterworld" ] );
	assert.equal( world.status().phase, "world" );
	assert.equal( world.status().error, undefined );
});

test("a fresh entry gives up after the entry retry grace", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	sockets[0].onclose( { code: 1006, reason: "", wasClean: false } );
	world.step( 2 );
	assert.equal( world.status().phase, "reconnecting" );
	// Every later socket dies before the welcome, as while the network
	// is down: the entry retries inside its grace, then rejects.
	let clock = 3, failures = 1;
	while ( clock < 40000 && world.status().phase !== "disconnected" ) {
		world.step( clock );
		await settle();
		world.step( clock );
		const latest = sockets[sockets.length - 1];
		if ( sockets.length - 1 >= failures ) {
			failures++;
			latest.onclose( { code: 1006, reason: "", wasClean: false } );
			world.step( clock );
		}
		clock += 50;
	}
	assert.ok( failures > 3, `retried ${failures} times, more than one attempt` );
	assert.equal( world.status().phase, "disconnected" );
	assert.equal( world.status().error, "Transport connection closed" );
	assert.ok( clock >= 30000 && clock < 40000, `gave up at ${clock} ms, after the 30 s entry grace` );
});

// EncodeCosSpawnBand2 and EncodeCosRideState are the server-owned wire authority.
test("COS spawn, ride state and mount despawn preserve reliable rider lifecycle", () => {
	const owner = createEntities();
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: 2023, kind: "npc" }, { refObjId: 2183, kind: "cos", tidWord: 0x11c6 } ]
	} );
	flush( owner );
	/*
================
spawn
================
	*/
	function spawn( ref, gid, cos = false ) {
		const p = Buffer.alloc( cos ? 57 : 49 );
		p.writeUInt32LE( ref );
		p.writeUInt32LE( gid, 4 );
		p.writeUInt16LE( 257, 8 );
		p[25] = 1;
		p.writeFloatLE( 10, 32 );
		p.writeFloatLE( 20, 36 );
		p.writeFloatLE( 1, 40 );
		p[45] = 1;
		return { opcode: 0x30d7, payload: p };
	}
	owner.receive( spawn( 2023, 1 ) );
	const cosSpawn = spawn( 2183, 2, true );
	cosSpawn.payload[31] = 4;
	owner.receive( cosSpawn );
	const initial = flush( owner ).events.find( event => event.kind === "spawn" && event.entity.gid === 2 );
	assert.equal(
		initial.entity.appearanceState[2],
		4,
		"COS spawn initializes the body setter before a late-viewer ride"
	);
	const ride = Buffer.alloc( 10 );
	ride[0] = 1;
	ride.writeUInt32LE( 1, 1 );
	ride[5] = 1;
	ride.writeUInt32LE( 2, 6 );
	owner.receive( { opcode: 0xb4b5, payload: ride } );
	assert.equal( flush( owner ).events[0].entity.mountedOn, 2 );
	owner.receive( { opcode: 0xb4b5, payload: Uint8Array.of( 2, 4 ) } );
	assert.equal( owner.read( 1 ).mountedOn, 2, "a refused dismount preserves the ride binding" );
	for ( const payload of [ Uint8Array.of( 2 ), Uint8Array.of( 2, 4, 0 ), Uint8Array.of( 3, 4 ) ] ) {
		assert.throws( () => owner.receive( { opcode: 0xb4b5, payload } ), /ride state/ );
	}
	const invalid = Buffer.from( ride );
	invalid.writeUInt32LE( 1, 6 );
	assert.throws( () => owner.receive( { opcode: 0xb4b5, payload: invalid } ), /references absent/ );
	const despawn = Buffer.alloc( 4 );
	despawn.writeUInt32LE( 2 );
	owner.receive( { opcode: 0x36ab, payload: despawn } );
	const events = flush( owner ).events;
	assert.equal( events.find( event => event.kind === "state" ).entity.mountedOn, undefined );
	assert.equal( events.at( -1 ).kind, "despawn" );
	// 777F60 stores the mount gid unresolved: a ride ahead of its vehicle's
	// spawn binds the rider instead of failing the viewer's world session.
	owner.receive( { opcode: 0xb4b5, payload: ride } );
	assert.equal( owner.read( 1 ).mountedOn, 2, "a ride may precede its vehicle" );
	owner.receive( cosSpawn );
	assert.equal( owner.read( 1 ).mountedOn, 2 );
	owner.dispose();
});

test("a freshly summoned combat pet plays its summon sound and SYSTEM_PET_APPEAR", () => {
	const owner = createEntities();
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: 2190, kind: "cos", tidWord: 0x19c6 }, {
			refObjId: 2183,
			kind: "cos",
			tidWord: 0x11c6
		} ]
	} );
	flush( owner );
	const spawn = ( ref, gid, fresh, band3 = true ) => {
		const p = Buffer.alloc( 57 );
		p.writeUInt32LE( ref );
		p.writeUInt32LE( gid, 4 );
		p.writeUInt16LE( 257, 8 );
		p[25] = 1;
		p.writeFloatLE( 10, 32 );
		p.writeFloatLE( 20, 36 );
		p.writeFloatLE( 1, 40 );
		p[45] = 1;
		p[56] = fresh ? 1 : 0;
		// Band 3/4 read the pet's own name before the owner tail (owner name,
		// hold, PvP, owner gid, sub-state: nine bytes).
		const payload = band3 ? Buffer.concat( [ p.subarray( 0, 48 ), Buffer.alloc( 2 ), p.subarray( 48 ) ] ) : p;
		return { opcode: 0x30d7, payload };
	};
	owner.receive( spawn( 2190, 5, true ), 0 );
	let events = flush( owner ).events;
	// 854CD0: sub-state 1 on a band 3/4 pet.
	assert.ok( events.some( e => e.kind === "ui-sound" && e.handle === "SND_COS_SUMMON" ) );
	assert.ok( events.some( e => e.kind === "system-effect" && e.gid === 5 && e.effect === 0x80000021 ) );
	owner.receive( spawn( 2183, 6, true, false ), 0 );
	events = flush( owner ).events;
	assert.ok( !events.some( e => e.kind === "system-effect" ), "a riding horse is no combat or fellowship pet" );
	owner.receive( spawn( 2190, 7, false ), 0 );
	assert.ok( !flush( owner ).events.some( e => e.kind === "system-effect" ), "a pet already out spawns quietly" );
	owner.dispose();
});

/*
================
capture mark

7786E0 puts SYSTEM_CAPTURE_MARK on the selected character when a capture
result says caught; a gid that names no character is left alone.
================
*/
test("a caught capture result marks the selected character", () => {
	const owner = createEntities();
	owner.bootstrap( { ...bootstrap, refObjSnapshot: [ { refObjId: 2183, kind: "cos", tidWord: 0x11c6 } ] } );
	flush( owner );
	const p = Buffer.alloc( 57 );
	p.writeUInt32LE( 2183 );
	p.writeUInt32LE( 6, 4 );
	p.writeUInt16LE( 257, 8 );
	p[25] = 1;
	p.writeFloatLE( 10, 32 );
	p.writeFloatLE( 20, 36 );
	p.writeFloatLE( 1, 40 );
	p[45] = 1;
	owner.receive( { opcode: 0x30d7, payload: p }, 0 );
	flush( owner );
	owner.markCaptured( 6 );
	owner.markCaptured( 404 );
	assert.equal( owner.read( 6 ).captureMark, true );
	assert.equal( owner.read( 404 ), undefined );
	owner.dispose();
});

test("a rider's walk/run switches the vehicle that carries the path", () => {
	const owner = createEntities( undefined, undefined, undefined, ( _from, to ) => to );
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: 2023, kind: "npc" }, { refObjId: 2183, kind: "cos", tidWord: 0x11c6 } ]
	} );
	flush( owner );
	const spawn = ( ref, gid, cos = false ) => {
		const p = Buffer.alloc( cos ? 57 : 49 );
		p.writeUInt32LE( ref );
		p.writeUInt32LE( gid, 4 );
		p.writeUInt16LE( 257, 8 );
		p[25] = 1;
		p.writeFloatLE( 10, 32 );
		p.writeFloatLE( 20, 36 );
		p.writeFloatLE( 1, 40 );
		p[45] = 1;
		return { opcode: 0x30d7, payload: p };
	};
	owner.receive( spawn( 2023, 1 ), 0 );
	owner.receive( spawn( 2183, 2, true ), 0 );
	const ride = Buffer.alloc( 10 );
	ride[0] = 1;
	ride.writeUInt32LE( 1, 1 );
	ride[5] = 1;
	ride.writeUInt32LE( 2, 6 );
	owner.receive( { opcode: 0xb4b5, payload: ride }, 0 );
	// The rider's move moves its vehicle (85E000): 100 units at run 20/s.
	const move = Buffer.alloc( 14 );
	move.writeUInt32LE( 1 );
	move[4] = 1;
	move.writeUInt16LE( 257, 5 );
	move.writeInt16LE( 100, 7 );
	owner.receive( { opcode: 0xb738, payload: move }, 0 );
	flush( owner );
	const x = owner.read( 2 ).x;
	owner.receive( { opcode: 0x3122, payload: Uint8Array.of( 1, 0, 0, 0, 1, 2 ) }, 1000 );
	assert.equal( owner.read( 1 ).movementMode, 2, "the rider keeps its gait for the action icon" );
	assert.equal( owner.read( 2 ).movementMode, 2, "777B60 applies it to the active mover" );
	assert.ok( owner.read( 2 ).x > x, "the vehicle was re-timed from its live point" );
	owner.dispose();
});

test("a walker who sits down and stands up again still walks (858450)", () => {
	const owner = createEntities( undefined, undefined, undefined, ( _from, to ) => to );
	owner.bootstrap( { ...bootstrap, refObjSnapshot: [ { refObjId: 1, kind: "npc" } ] } );
	flush( owner );
	const spawned = Buffer.alloc( 49 );
	spawned.writeUInt32LE( 1 );
	spawned.writeUInt32LE( 7, 4 );
	spawned.writeUInt16LE( 257, 8 );
	spawned[25] = 3;
	spawned.writeFloatLE( 8, 32 );
	spawned.writeFloatLE( 22, 36 );
	spawned.writeFloatLE( 100, 40 );
	spawned[45] = 1;
	owner.receive( { opcode: 0x30d7, payload: spawned }, 0 );
	/*
================
state
================
	*/
	function state( mode ) {
		owner.receive( { opcode: 0x3122, payload: Uint8Array.of( 7, 0, 0, 0, 1, mode ) }, 0 );
		return owner.read( 7 ).movementMode;
	}
	assert.equal( state( 4 ), 4 );
	assert.equal( state( 0 ), 0, "a runner stands up as before" );
	assert.equal( state( 2 ), 2 );
	assert.equal( state( 4 ), 4 );
	assert.equal( state( 4 ), 4, "a repeated sit keeps the gait" );
	assert.equal( state( 0 ), 2, "the walk/run icon and gait stay on walk" );
	const move = Buffer.alloc( 14 );
	move.writeUInt32LE( 7 );
	move[4] = 1;
	move.writeUInt16LE( 257, 5 );
	move.writeInt16LE( 100, 7 );
	owner.receive( { opcode: 0xb738, payload: move }, 0 );
	owner.step( 500 );
	assert.ok( Math.abs( owner.read( 7 ).x - 4 ) < 1e-8, "8 units a second, not 22" );
	assert.equal( state( 4 ), 4 );
	assert.equal( state( 3 ), 3, "a run order ends the kept walk" );
	assert.equal( state( 0 ), 0 );
	owner.dispose();
});

test("motion preserves authoritative gait and mount metadata across ticks and stops", () => {
	const owner = createEntities( undefined, undefined, undefined, ( _from, to ) => to );
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: 1, kind: "npc" }, { refObjId: 2, kind: "cos", tidWord: 0x11c6 } ]
	} );
	flush( owner );
	/*
================
spawn
================
	*/
	function spawn( ref, gid, cos = false ) {
		const p = Buffer.alloc( cos ? 57 : 49 );
		p.writeUInt32LE( ref );
		p.writeUInt32LE( gid, 4 );
		p.writeUInt16LE( 257, 8 );
		p[25] = 3;
		p.writeFloatLE( 8, 32 );
		p.writeFloatLE( 22, 36 );
		p.writeFloatLE( 100, 40 );
		p[45] = 1;
		owner.receive( { opcode: 0x30d7, payload: p }, 0 );
	}
	spawn( 1, 7 );
	spawn( 2, 8, true );
	const move = Buffer.alloc( 14 );
	move.writeUInt32LE( 7 );
	move[4] = 1;
	move.writeUInt16LE( 257, 5 );
	move.writeInt16LE( 100, 7 );
	owner.receive( { opcode: 0xb738, payload: move }, 0 );
	owner.step( 100 );
	owner.receive( { opcode: 0x3122, payload: Uint8Array.of( 7, 0, 0, 0, 1, 2 ) }, 100 );
	owner.step( 200 );
	assert.equal( owner.read( 7 ).movementMode, 2 );
	assert.ok( Math.abs( owner.read( 7 ).x - 3 ) < 1e-8, "22 units/sec for 100ms, then 8 units/sec for 100ms" );
	const ride = Buffer.alloc( 10 );
	ride[0] = 1;
	ride.writeUInt32LE( 7, 1 );
	ride[5] = 1;
	ride.writeUInt32LE( 8, 6 );
	owner.receive( { opcode: 0xb4b5, payload: ride }, 200 );
	owner.step( 250 );
	assert.equal( owner.read( 7 ).mountedOn, 8 );
	owner.receive( { opcode: 0x3122, payload: Uint8Array.of( 7, 0, 0, 0, 1, 0 ) }, 300 );
	const stopped = owner.read( 7 );
	const halfTick = Math.fround( 8 * Math.fround( .05 ) );
	assert.equal( stopped.x, Math.fround( Math.fround( 3 + halfTick ) + halfTick ) );
	owner.step( 5000 );
	assert.deepEqual( owner.read( 7 ), stopped );
	const despawn = Buffer.alloc( 4 );
	despawn.writeUInt32LE( 7 );
	owner.receive( { opcode: 0x36ab, payload: despawn }, 5000 );
	owner.step( 6000 );
	assert.equal( owner.read( 7 ), undefined );
	owner.dispose();
});

const peerFixture = JSON.parse(
	fs.readFileSync(
		path.join( root, "../../apps/server/internal/game/world/simulation/testdata/peer_spawn_row_fixture.json" ),
		"utf8"
	)
);
for ( const row of peerFixture.scenarios ) {
	test(`native peer fixture ${row.name}`, () => {
		const owner = createEntities();
		owner.bootstrap( {
			...bootstrap,
			refObjSnapshot: [ { refObjId: row.modelRefObjId, kind: "player" } ],
			refItemSnapshot: row.equipment ?? []
		} );
		flush( owner );
		const payload = Uint8Array.from( Buffer.from( row.payloadHex, "hex" ) );
		owner.receive( { opcode: 0x30d7, payload } );
		const entity = owner.read( row.gid );
		assert.equal( entity.name, row.characterName );
		assert.equal( entity.x, row.x );
		assert.equal( entity.heading, row.heading );
		assert.equal( entity.bodyShape, row.bodyShapeByte );
		assert.deepEqual(
			entity.equipment.map( item => item.refObjId ),
			(row.equipment ?? []).map( item => item.refObjId )
		);
		for ( let length = 0; length < payload.length; length++ ) {
			const bad = createEntities();
			bad.bootstrap( {
				...bootstrap,
				refObjSnapshot: [ { refObjId: row.modelRefObjId, kind: "player" } ],
				refItemSnapshot: row.equipment ?? []
			} );
			assert.throws( () => bad.receive( { opcode: 0x30d7, payload: payload.slice( 0, length ) } ) );
			assert.equal( bad.count(), 0 );
		}
		owner.receive( {
			opcode: 0x36ab,
			payload: Uint8Array.of( row.gid & 255, (row.gid >>> 8) & 255, (row.gid >>> 16) & 255, row.gid >>> 24 )
		} );
		assert.equal( owner.count(), 0 );
	});
}
test("player churn keeps the world registries flat (#2299)", () => {
	const row = peerFixture.scenarios[0];
	const owner = createEntities();
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: row.modelRefObjId, kind: "player" } ],
		refItemSnapshot: row.equipment ?? []
	} );
	flush( owner );
	const POPULATION = 60, CYCLES = 20000;
	/*
	================
	playerSpawnFrame

	A peer spawn (0x30D7) encoded field for field the way
	decodePeerAppearance reads it, wearing the fixture's first items so
	every arrival carries real equipment state.
	================
	*/
	function playerSpawnFrame( gid ) {
		const bytes = [];
		const u8 = ( n ) => bytes.push( n & 255 );
		const u16 = ( n ) => {
			const b = Buffer.alloc( 2 );
			b.writeUInt16LE( n );
			bytes.push( ...b );
		};
		const u32 = ( n ) => {
			const b = Buffer.alloc( 4 );
			b.writeUInt32LE( n >>> 0 );
			bytes.push( ...b );
		};
		const f32 = ( n ) => {
			const b = Buffer.alloc( 4 );
			b.writeFloatLE( n );
			bytes.push( ...b );
		};
		const str = ( s ) => {
			u16( s.length );
			for ( const c of s ) bytes.push( c.charCodeAt( 0 ) );
		};
		u32( row.modelRefObjId );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		const worn = (row.equipment ?? []).slice( 0, 3 );
		u8( worn.length );
		for ( const item of worn ) {
			u32( item.refObjId );
			if ( equipmentBand( item.typeFlags ) ) u8( 1 );
		}
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u32( gid );
		u16( 25256 );
		f32( 10 );
		f32( 20 );
		f32( 1 );
		u16( 0 );
		u8( 0 );
		u8( 1 );
		u8( 0 );
		u16( 0 );
		u8( 1 );
		u8( 0 );
		u8( 0 );
		f32( 5 );
		f32( 16 );
		f32( 1 );
		u8( 0 );
		str( "P" + gid );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		str( "" );
		u32( 0 );
		str( "" );
		u32( 0 );
		u32( 0 );
		u32( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		u8( 0 );
		return { opcode: 0x30d7, payload: Uint8Array.from( bytes ) };
	}
	/*
	================
	gidFrame

	A one-gid frame: a despawn (0x36AB) or a speed update (0x376F), the
	two packets a busy area applies to other players all session long.
	================
	*/
	function gidFrame( opcode, gid ) {
		const payload = new Uint8Array( opcode === 0x376f ? 12 : 4 ),
			v = new DataView( payload.buffer );
		v.setUint32( 0, gid, true );
		if ( opcode === 0x376f ) {
			v.setFloat32( 4, 6.5, true );
			v.setFloat32( 8, 17.5, true );
		}
		return { opcode, payload };
	}
	let nextGid = 1000, firstRetired = 0;
	const alive = [];
	/*
	================
	spawnOne / retireOne

	One arrival and one departure, so the visible population holds at
	POPULATION while identities churn under it.
	================
	*/
	function spawnOne() {
		const gid = nextGid++;
		owner.receive( playerSpawnFrame( gid ) );
		alive.push( gid );
	}
	function retireOne() {
		const gid = alive.shift();
		if ( !firstRetired ) firstRetired = gid;
		owner.receive( gidFrame( 0x36ab, gid ) );
	}
	for ( let i = 0; i < POPULATION; i++ ) spawnOne();
	flush( owner );
	assert.equal( owner.count(), POPULATION );
	// Retention is judged on the registries themselves: every structure
	// that can hold a player past its despawn roots in the entity table
	// or the journal, and both are observable here. (A heap reading
	// cannot separate retention from uncollected churn garbage in this
	// harness; the GC-forced probe behind this test read a flat
	// 17.6 MB across 40,000 of these cycles.)
	for ( let cycle = 0; cycle < CYCLES; cycle++ ) {
		retireOne();
		spawnOne();
		owner.receive( gidFrame( 0x376f, alive[cycle % POPULATION] ) );
		if ( cycle % 50 === 49 ) flush( owner );
		if ( cycle % 5000 === 4999 ) assert.equal( owner.count(), POPULATION );
	}
	flush( owner );
	assert.equal( owner.count(), POPULATION, "population holds while identities churn" );
	assert.equal( owner.read( firstRetired ), undefined, "a retired player leaves no entity behind" );
	while ( alive.length ) retireOne();
	flush( owner );
	assert.equal( owner.count(), 0, "every registry entry leaves with its player" );
	assert.equal( owner.take(), null, "the journal holds nothing back after the last departure" );
	owner.dispose();
});

test("retail ordered equipment replacement and clear-by-slot accept zero and absent references", () => {
	const row = peerFixture.scenarios[1], owner = createEntities();
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: row.modelRefObjId, kind: "player" } ],
		refItemSnapshot: [ ...row.equipment, { refObjId: 999, typeFlags: row.equipment[3].typeFlags } ]
	} );
	flush( owner );
	owner.receive( { opcode: 0x30d7, payload: Uint8Array.from( Buffer.from( row.payloadHex, "hex" ) ) } );
	const visual = ( opcode, ref, slot = 0 ) => {
		const p = new Uint8Array( opcode === 0x3314 ? 10 : 9 ), v = new DataView( p.buffer );
		v.setUint32( 0, row.gid, true );
		p[4] = slot;
		v.setUint32( 5, ref, true );
		owner.receive( { opcode, payload: p } );
	};
	for ( const ref of [ 0, 107, 999, 123456 ] ) {
		visual( 0x3314, 999 );
		assert.equal( owner.read( row.gid ).equipment.find( i => i.slot === 6 ).refObjId, 999 );
		visual( 0x377c, ref, 6 );
		assert.equal( owner.read( row.gid ).equipment.some( i => i.slot === 6 ), false );
	}
	assert.throws( () => visual( 0x3314, 123456 ), /Unknown peer equipment/ );
	assert.throws( () => visual( 0x377c, 0, 255 ), /slot/ );
	owner.clear();
	assert.equal( owner.count(), 0 );
});

test("a Spirit's equip and unequip visuals play its transitions, and its spawn plays none", () => {
	const row = peerFixture.scenarios[1], owner = createEntities();
	// The Devil's Spirit's type word: TID 3/1/14/1.
	const SPIRIT = 24405, SPIRIT_TYPE = 3 << 2 | 1 << 5 | 14 << 7 | 1 << 11;
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: row.modelRefObjId, kind: "player" } ],
		refItemSnapshot: [ ...row.equipment, { refObjId: SPIRIT, typeFlags: SPIRIT_TYPE } ]
	} );
	flush( owner );
	owner.receive( { opcode: 0x30d7, payload: Uint8Array.from( Buffer.from( row.payloadHex, "hex" ) ) } );
	const spawned = flush( owner );
	assert.equal( spawned.events.some( e => e.kind === "spirit-effect" ), false );
	const visual = ( opcode, slot = 0 ) => {
		const p = new Uint8Array( opcode === 0x3314 ? 10 : 9 ), v = new DataView( p.buffer );
		v.setUint32( 0, row.gid, true );
		p[4] = slot;
		v.setUint32( 5, SPIRIT, true );
		owner.receive( { opcode, payload: p } );
		return flush( owner ).events.filter( e => e.kind === "spirit-effect" );
	};
	const expected = transition => [ {
		kind: "spirit-effect",
		gid: row.gid,
		item: SPIRIT,
		typeFlags: SPIRIT_TYPE,
		transition
	} ];
	assert.deepEqual( visual( 0x3314 ), expected( "equip" ) );
	assert.deepEqual( visual( 0x377c, 4 ), expected( "unequip" ) );
	// A quick re-equip is its own transition again, never merged or dropped.
	assert.deepEqual( visual( 0x3314 ), expected( "equip" ) );
	owner.dispose();
});

test("jewelry equip notifications leave the visual model unchanged without refusing valid packets", () => {
	const row = peerFixture.scenarios[1], owner = createEntities();
	const jewelry = [ 5, 12 ].flatMap( group =>
		[ 1, 2, 3 ].map( sub => ({ refObjId: 10000 + group * 10 + sub, typeFlags: 0x2c | (group << 7) | (sub << 11) }) )
	);
	owner.bootstrap( {
		...bootstrap,
		refObjSnapshot: [ { refObjId: row.modelRefObjId, kind: "player" } ],
		refItemSnapshot: [ ...row.equipment, ...jewelry ]
	} );
	flush( owner );
	owner.receive( { opcode: 0x30d7, payload: Uint8Array.from( Buffer.from( row.payloadHex, "hex" ) ) } );
	flush( owner );
	const before = owner.read( row.gid );
	for ( const item of jewelry ) {
		const payload = Buffer.alloc( 10 );
		payload.writeUInt32LE( row.gid );
		payload.writeUInt32LE( item.refObjId, 5 );
		payload[9] = 3;
		assert.doesNotThrow( () => owner.receive( { opcode: 0x3314, payload } ) );
		assert.deepEqual( owner.read( row.gid ), before );
		assert.throws(
			() => owner.receive( { opcode: 0x3314, payload: payload.subarray( 0, 9 ) } ),
			/Invalid equipment visual/
		);
		payload[4] = 11;
		assert.throws( () => owner.receive( { opcode: 0x3314, payload } ), /Invalid equipment visual/ );
	}
	owner.dispose();
});

test("versioned shop controls cross the admitted world boundary only after EnterWorld", async t => {
	const sockets = socketHarness( t ), world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	assert.equal( world.status().phase, "world" );
	assert.throws( () => world.command( { kind: "select", gid: 17 } ), /not ready/ );
	assert.doesNotThrow( () =>
		world.command( {
			kind: "navigation",
			regionId: 25256,
			bundle: { navmesh: { regionSize: 1920, tileSize: 20, tilesPerAxis: 96, regions: [] } }
		} )
	);
	assert.equal( world.status().ready, false );
	socket.receive( 11, Buffer.from( JSON.stringify( { version: 1, npc: 17, name: "Merchant", offers: [] } ) ) );
	world.step( 6 );
	assert.equal( world.status().phase, "world" );
	world.dispose();
});

test("a resumed transport admits a world control queued before its EnterWorld result", async t => {
	const sockets = socketHarness( t ), world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.disconnect();
	world.reconnect();
	await settle();
	world.step( 6 );
	const second = sockets[1];
	second.onopen();
	// WELCOME resumed=1 is followed by the frames queued while detached
	// (transport/doc.go): here a purchase's item reference delta.
	second.receive( 2, welcome( true ) );
	second.receive( 14, Buffer.from( JSON.stringify( { version: 1, items: [] } ) ) );
	world.step( 7 );
	await settle();
	world.step( 8 );
	assert.equal( world.status().error, undefined );
	second.receive( 7, entered() );
	for ( const row of rows ) second.receive( row.opcode, row.payload );
	world.step( 9 );
	flush( world );
	world.step( 10 );
	assert.equal( world.status().phase, "world" );
	assert.equal( world.status().error, undefined );
	world.dispose();
});

test("bootstrap reference tables remain worker-owned and cannot exhaust presentation journal", () => {
	const owner = createEntities();
	owner.bootstrap( { ...bootstrap, workerOnlyTable: "x".repeat( 5 << 20 ) } );
	const batch = flush( owner ), value = batch.events.find( e => e.kind === "bootstrap" ).value;
	assert.equal( value.workerOnlyTable, undefined );
	assert.equal( value.refObjSnapshot, undefined );
	assert.deepEqual( value.localPlayerEntry, bootstrap.localPlayerEntry );
	for ( const row of rows ) owner.receive( row );
	assert.equal( owner.count(), 1 );
});
test("commerce references precede a newly bought peer equipment visual", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	owner.receive( { opcode: 0x32a6, payload: Uint8Array.of( 7, 0, 0, 0, 0, 0, 0, 0 ) } );
	flush( owner );
	owner.references( [ { refObjId: 12345, typeFlags: 4908, name: "Purchased sword" } ] );
	const p = Buffer.alloc( 10 );
	p.writeUInt32LE( 7 );
	p.writeUInt32LE( 12345, 5 );
	p[9] = 5;
	owner.receive( { opcode: 0x3314, payload: p } );
	const changed = flush( owner ).events.find( e => e.kind === "state" );
	assert.equal( changed.entity.equipment[0].refObjId, 12345 );
	assert.equal( changed.entity.equipment[0].plus, 5 );
	assert.throws( () => owner.references( [ { refObjId: 12345, typeFlags: 0x6c, name: "Conflict" } ] ) );
});

test("presentation retains omitted shop projection but honors an explicit close", () => {
	const p = createPresentation(), shop = { npc: 17, name: "Merchant", offers: [] };
	p.apply( { sequence: 1, events: [ { kind: "gameplay", state: { localGid: 1, shop } } ] } );
	p.apply( { sequence: 2, events: [ { kind: "gameplay", state: { localGid: 1, inventoryPending: false } } ] } );
	assert.equal( p.gameplay().shop, shop );
	p.apply( { sequence: 3, events: [ { kind: "gameplay", state: { localGid: 1, shop: undefined } } ] } );
	assert.equal( p.gameplay().shop, undefined );
});

test("reset acknowledgement and readiness are per travel generation for both native reset opcodes", async t => {
	const sockets = socketHarness( t ), world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	const count = opcode => socket.sent.filter( p => (p[0] | p[1] << 8) === opcode ).length;
	for ( const opcode of [ 0x3369, 0x366a ] ) {
		const acks = count( 0x36dd ), ready = count( 0x3012 );
		socket.receive( opcode, Uint8Array.of( 0x4f, 0x69 ) );
		world.step( 6 );
		assert.equal( world.status().ready, false );
		world.ready( 0 );
		assert.equal( world.status().ready, false, "stale ready cannot release reset" );
		assert.equal( world.status().phase, "entering-world" );
		assert.equal( count( 0x36dd ), acks + (opcode === 0x3369 ? 1 : 0) );
		assert.throws( () => world.command( { kind: "select", gid: 1 } ), /not ready/ );
		socket.receive( 7, entered() );
		for ( const row of rows ) socket.receive( row.opcode, row.payload );
		world.step( 7 );
		let batch;
		while ( (batch = world.take()) ) world.ack( batch.sequence );
		world.step( 8 );
		assert.equal( world.status().phase, "world" );
		world.ready();
		world.ready();
		assert.equal( count( 0x3012 ), ready + 1 );
		world.step( 9 );
		let warps = 0;
		while ( (batch = world.take()) ) {
			warps += batch.events.filter( e => e.kind === "ui-sound" && e.handle === "SND_WARP" ).length;
			world.ack( batch.sequence );
		}
		assert.equal( warps, 1, "one portal-out cue per completed teleport" );
	}
	world.dispose();
});

test("native life channel publishes death and revival without waiting for HP packets", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	for ( const row of rows ) owner.receive( row );
	flush( owner );
	const gid = fixture.expect.gid, original = owner.read( gid ).appearanceState;
	for ( const life of [ 2, 1 ] ) {
		const payload = Buffer.alloc( 6 );
		payload.writeUInt32LE( gid );
		payload[5] = life;
		owner.receive( { opcode: 0x3122, payload } );
		const next = flush( owner ).events.find( e => e.kind === "state" ).entity;
		assert.equal( next.appearanceState[0], life );
		assert.deepEqual( next.appearanceState.slice( 1 ), original.slice( 1 ) );
	}
});

test("native status channel updates berserk independently of LIFE and movement", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	for ( const row of rows ) owner.receive( row );
	flush( owner );
	const gid = fixture.expect.gid, original = owner.read( gid ).appearanceState;
	for ( const status of [ 1, 4, 0 ] ) {
		const payload = Buffer.alloc( 6 );
		payload.writeUInt32LE( gid );
		payload[4] = 4;
		payload[5] = status;
		owner.receive( { opcode: 0x3122, payload } );
		const next = flush( owner ).events.find( e => e.kind === "state" ).entity;
		assert.equal( next.appearanceState[2], status );
		assert.deepEqual( next.appearanceState.slice( 0, 2 ), original.slice( 0, 2 ) );
	}
});

test("emote broadcasts publish ordered identity and reject truncated packets atomically", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	for ( const row of rows ) owner.receive( row );
	flush( owner );
	const gid = fixture.expect.gid, p = Buffer.alloc( 5 );
	p.writeUInt32LE( gid );
	p[4] = 6;
	for ( let length = 0; length < 5; length++ ) {
		assert.throws( () => owner.receive( { opcode: 0x324b, payload: p.subarray( 0, length ) }, 100 ) );
	}
	assert.equal( owner.take(), null );
	for ( const revision of [ 1, 2 ] ) {
		owner.receive( { opcode: 0x324b, payload: p }, 100 * revision );
		assert.deepEqual( flush( owner ).events[0].entity.emote, { action: 6, revision, atMs: 100 * revision } );
	}
});
test("7641D0: 0x323A skins a known entity, each application a new revision, and skin 0 clears it", () => {
	const owner = createEntities();
	owner.bootstrap( bootstrap );
	flush( owner );
	for ( const row of rows ) owner.receive( row );
	flush( owner );
	const gid = fixture.expect.gid, p = Buffer.alloc( 8 );
	p.writeUInt32LE( gid );
	p.writeUInt32LE( 1933, 4 );
	for ( let length = 0; length < 8; length++ ) {
		assert.throws( () => owner.receive( { opcode: 0x323a, payload: p.subarray( 0, length ) }, 100 ) );
	}
	for ( const revision of [ 1, 2 ] ) {
		owner.receive( { opcode: 0x323a, payload: p }, 100 );
		assert.deepEqual( flush( owner ).events[0].entity.transformSkin, {
			refObjId: 1933,
			player: false,
			equipment: [],
			revision
		} );
	}
	p.writeUInt32LE( 0, 4 );
	owner.receive( { opcode: 0x323a, payload: p }, 100 );
	assert.equal( flush( owner ).events[0].entity.transformSkin, undefined );
	p.writeUInt32LE( gid + 999, 0 );
	owner.receive( { opcode: 0x323a, payload: p }, 100 );
	assert.equal( owner.take(), null, "an unknown gid changes nothing" );
});
test("fatal cast queues a pending result; only native LIFE changes durable life and revival clears pending death", async () => {
	const { createWorldCore } = await load( "src/engine/runtime/simulation/worker/session/world/core.ts" );
	const core = createWorldCore( () => {} );
	core.bootstrap( bootstrap );
	flush( core );
	for ( const row of rows ) core.receive( row, 0 );
	flush( core );
	const gid = fixture.expect.gid, p = Buffer.alloc( 34 );
	p[0] = 1;
	p.writeUInt32LE( 7, 2 );
	p.writeUInt32LE( gid, 6 );
	p.writeUInt32LE( 99, 10 );
	p.writeUInt32LE( gid, 14 );
	p[18] = 1;
	p[19] = 1;
	p[20] = 1;
	p.writeUInt32LE( gid, 21 );
	p[25] = 128;
	p.writeUInt32LE( 54 << 8, 26 );
	core.receive( { opcode: 0xb245, payload: p }, 1 );
	const pending = flush( core ).events;
	assert.equal( pending.some( e => e.kind === "state" ), false );
	assert.equal( pending.find( e => e.kind === "hp-result" ).fatal, true );
	core.receive( { opcode: 0xb245, payload: p }, 2 );
	assert.equal( core.take(), null, "duplicate cast cannot repeat death" );
	const revive = Buffer.alloc( 6 );
	revive.writeUInt32LE( gid );
	revive[5] = 2;
	core.receive( { opcode: 0x3122, payload: revive }, 2 );
	assert.equal( flush( core ).events.find( e => e.kind === "state" ).entity.appearanceState[0], 2 );
	revive[5] = 1;
	core.receive( { opcode: 0x3122, payload: revive }, 3 );
	assert.equal( flush( core ).events.find( e => e.kind === "state" ).entity.appearanceState[0], 1 );
	core.dispose();
});

test("movement activity clears on death, revival, teleport and explicit stop", () => {
	const owner = createEntities();
	owner.bootstrap( { ...bootstrap, refObjSnapshot: [ { refObjId: 1, kind: "npc" } ] } );
	flush( owner );
	const spawn = Buffer.alloc( 49 );
	spawn.writeUInt32LE( 1 );
	spawn.writeUInt32LE( 7, 4 );
	spawn.writeUInt16LE( 257, 8 );
	spawn[25] = 3;
	spawn.writeFloatLE( 8, 32 );
	spawn.writeFloatLE( 22, 36 );
	spawn.writeFloatLE( 100, 40 );
	spawn[45] = 1;
	owner.receive( { opcode: 0x30d7, payload: spawn }, 0 );
	flush( owner );
	const move = Buffer.alloc( 14 );
	move.writeUInt32LE( 7 );
	move[4] = 1;
	move.writeUInt16LE( 257, 5 );
	move.writeInt16LE( 1000, 7 );
	const start = now => {
		owner.receive( { opcode: 0xb738, payload: move }, now );
		owner.step( now + 16 );
		assert.equal( owner.read( 7 ).moving, true );
		flush( owner );
	};
	start( 0 );
	owner.die( 7 );
	assert.equal( owner.read( 7 ).moving, false );
	const life = Buffer.from( [ 7, 0, 0, 0, 0, 1 ] );
	owner.receive( { opcode: 0x3122, payload: life }, 32 );
	owner.step( 48 );
	assert.equal( owner.read( 7 ).moving, false, "revival cannot resurrect a cancelled run" );
	flush( owner );
	start( 100 );
	life[5] = 2;
	owner.receive( { opcode: 0x3122, payload: life }, 132 );
	assert.equal( owner.read( 7 ).moving, false );
	life[5] = 1;
	owner.receive( { opcode: 0x3122, payload: life }, 148 );
	flush( owner );
	start( 200 );
	const position = Buffer.alloc( 20 );
	position.writeUInt32LE( 7 );
	position.writeUInt16LE( 257, 4 );
	position.writeFloatLE( 10, 6 );
	owner.receive( { opcode: 0xb2f5, payload: position }, 232 );
	assert.equal( owner.read( 7 ).moving, false );
	flush( owner );
	start( 300 );
	owner.receive( { opcode: 0x3122, payload: Buffer.from( [ 7, 0, 0, 0, 1, 0 ] ) }, 332 );
	assert.equal( owner.read( 7 ).moving, false );
	owner.dispose();
});

/*
================
a world step refuses memory before it blames the simulation

#2299 follow-up: both step catches in world.ts consult the network
owner's refusal classifier, so a step that only met the heap's limit
reports out_of_memory with the reload remedy instead of
simulation_failed. This pins the mapping the catches consult - the two
refusal shapes name memory, and a plain step error is not a refusal, so
it keeps the simulation classification. The lost-answer precedence sits
ahead of the consult and is unchanged.
================
*/
test("the step failure classifier names memory only for an engine refusal", () => {
	for ( const refusal of [ "out of memory", RangeError( "Array buffer allocation failed" ) ] ) {
		const reason = outOfMemoryFailure( refusal );
		assert.equal( reason.code, "out_of_memory" );
		assert.match( reason.message, /ran out of memory/ );
	}
	assert.equal( outOfMemoryFailure( new Error( "step broke" ) ), null );
	assert.equal( outOfMemoryFailure( RangeError( "Maximum call stack size exceeded" ) ), null );
});

test("transport loss retains the admitted inventory and entities until explicit logout", async t => {
	const sockets = socketHarness( t ),
		incidents = [],
		world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) ),
		presentation = createPresentation();
	const accept = () => {
		let batch;
		while ( (batch = world.take()) ) {
			presentation.apply( batch );
			world.ack( batch.sequence );
		}
	};
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive(
		7,
		entered( {
			...bootstrap,
			inventorySlotCount: 45,
			equipmentSlotCount: 13,
			refItemSnapshot: [ { refObjId: 1, typeFlags: 0x6c, icon: "item/etc/hp_potion_01.ddj" } ],
			equipItems: [ { slot: 13, refObjId: 1, body: [ 1, 0, 0, 0, 3, 0 ] } ]
		} )
	);
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 4 );
	accept();
	world.step( 5 );
	accept();
	const prior = structuredClone( presentation.gameplay() ), count = presentation.count();
	assert.equal( prior.inventory.length, 1 );
	socket.receive( 5, new Uint8Array() );
	world.step( 6 );
	accept();
	world.step( 10000 );
	accept();
	assert.equal( world.status().phase, "disconnected" );
	assert.deepEqual( presentation.gameplay(), prior );
	// The loss reaches the Agent as one incident from the world phase.
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].phase, "world" );
	assert.equal( presentation.count(), count );
	assert.throws(
		() => world.command( { kind: "inventory-move", source: 13, destination: 14, quantity: 3 } ),
		/not ready/
	);
	assert.equal( sockets.length, 1 );
	world.disconnect( true );
	world.step( 10001 );
	accept();
	assert.equal( presentation.count(), 0 );
	assert.equal( presentation.gameplay()?.inventory.length ?? 0, 0 );
	world.dispose();
	presentation.dispose();
});

/*
================
chatLineBody

A named 0x3667 body: [u8 channel][u16 sender][sender][u16 chars][utf16 text].
================
*/
function chatLineBody( channel, name, text ) {
	const sender = Buffer.from( name, "utf8" ), message = Buffer.from( text, "utf16le" );
	const body = Buffer.alloc( 5 + sender.length + message.length );
	body[0] = channel;
	body.writeUInt16LE( sender.length, 1 );
	sender.copy( body, 3 );
	body.writeUInt16LE( text.length, 3 + sender.length );
	message.copy( body, 5 + sender.length );
	return body;
}

test("a forgetting disconnect keeps the chat for the same character's next entry (#4513)", async t => {
	const sockets = socketHarness( t ),
		world = createWorldSession( async () => "ticket", undefined, ignoreIncident ),
		presentation = createPresentation();
	const accept = () => {
		let batch;
		while ( (batch = world.take()) ) {
			presentation.apply( batch );
			world.ack( batch.sequence );
		}
	};
	/*
================
begin

One fresh entry of a named character on the shared shard.
================
	*/
	const begin = async ( name, at ) => {
		world.enter( name, "shard", "http://localhost:9000" );
		await settle();
		world.step( at );
		const socket = sockets.at( -1 );
		socket.onopen();
		socket.receive( 2, welcome() );
		world.step( at + 1 );
		await settle();
		world.step( at + 2 );
		socket.receive( 7, entered( { ...bootstrap, character: { name } } ) );
		for ( const row of rows ) socket.receive( row.opcode, row.payload );
		world.step( at + 3 );
		accept();
		return socket;
	};
	const texts = () => presentation.gameplay()?.chat?.lines.map( line => line.text ) ?? [];
	let socket = await begin( "fixture", 1 );
	socket.receive( 0x3667, chatLineBody( 6, "Peer", "selling blades" ) );
	socket.receive( 0x3667, chatLineBody( 2, "Friend", "are you there?" ) );
	world.step( 5 );
	accept();
	assert.deepEqual( texts(), [ "selling blades", "are you there?" ] );
	// A sign-in after a lost session (session reset) forgets the world
	// before the same character enters again; the world retires whole,
	// but the conversation is the next entry's to judge (#3435).
	world.disconnect( true );
	world.step( 6 );
	accept();
	assert.equal( presentation.count(), 0, "the forget still retires the world" );
	socket = await begin( "fixture", 10 );
	assert.deepEqual(
		texts(),
		[ "selling blades", "are you there?" ],
		"the same character keeps its lines across the forget"
	);
	world.disconnect( true );
	await begin( "Other", 20 );
	assert.deepEqual( texts(), [], "another character starts from nothing" );
	world.dispose();
	presentation.dispose();
});

test("reference admission holds native packets until verified data, and cancellation retires the fetch", async t => {
	const sockets = socketHarness( t );
	let release, signal;
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [],
			refItemSnapshot: [],
			refObjSnapshot: []
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	t.mock.method( globalThis, "fetch", async ( url, options ) => {
		assert.equal( options.cache, "force-cache" );
		assert.equal( new URL( url ).pathname, `/transport/references/${digest}.json` );
		signal = options.signal;
		return new Promise( r => release = r );
	} );
	const http = createSessionHttp();
	let referenceCompletion = Promise.resolve();
	const world = createWorldSession( async () => "ticket", ( ...args ) => {
		const request = http.references( ...args );
		referenceCompletion = request.then( () => {}, () => {} );
		return request;
	}, ignoreIncident );
	/*
================
begin
================
	*/
	async function begin() {
		world.enter( "fixture", "shard", "http://localhost:9000" );
		await settle();
		world.step( 1 );
		const socket = sockets.at( -1 );
		socket.onopen();
		socket.receive( 2, welcome() );
		world.step( 2 );
		await settle();
		world.step( 3 );
		const blob = Buffer.from(
				JSON.stringify( {
					v: 2,
					bootstrap,
					references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
				} )
			),
			p = Buffer.alloc( 9 + blob.length );
		p[0] = 1;
		p.writeUInt32LE( blob.length, 5 );
		blob.copy( p, 9 );
		socket.receive( 7, p );
		for ( const row of rows ) socket.receive( row.opcode, row.payload );
		world.step( 4 );
		return socket;
	}
	await begin();
	assert.equal( world.status().phase, "entering-world" );
	let batch = world.take();
	if ( batch ) {
		assert.ok( !batch.events.some( e => e.kind === "spawn" ) );
		world.ack( batch.sequence );
	}
	defined( release )( new Response( data ) );
	// Await the real digest/read operation before advancing the synthetic clock.
	// A fixed number of event-loop turns cannot bound a native crypto worker.
	await referenceCompletion;
	for ( let tick = 5; tick < 55 && world.status().phase !== "world"; tick++ ) {
		await settle();
		world.step( tick );
		flush( world );
	}
	assert.equal( world.status().phase, "world" );
	world.disconnect( true );
	await begin();
	const late = release;
	world.disconnect( true );
	assert.equal( defined( signal ).aborted, true );
	defined( late )( new Response( data ) );
	await settle();
	world.step( 60 );
	assert.equal( world.status().phase, "disconnected" );
	world.dispose();
});

test("published static item and monster rows join the login's own rows before the world is admitted", async t => {
	const sockets = socketHarness( t ), presentation = createPresentation();
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [],
			refItemSnapshot: [ { refObjId: 1, typeFlags: 0x6c, icon: "item/etc/hp_potion_01.ddj" } ],
			// A creatable monster no nest populates (#369): the login does not repeat it.
			refObjSnapshot: [ {
				refObjId: 9001,
				tidWord: 0xc6,
				codename: "MOB_PUBLISHED",
				nameStrId: "SN_MOB_PUBLISHED",
				name: "Published",
				kind: "monster"
			} ]
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	t.mock.method( globalThis, "fetch", async () => new Response( data ) );
	const http = createSessionHttp();
	let referenceCompletion = Promise.resolve();
	const world = createWorldSession( async () => "ticket", ( ...args ) => {
		const request = http.references( ...args );
		referenceCompletion = request.then( () => {}, () => {} );
		return request;
	}, ignoreIncident );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets.at( -1 );
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	const blob = Buffer.from(
			JSON.stringify( {
				v: 2,
				bootstrap: {
					...bootstrap,
					inventorySlotCount: 45,
					equipmentSlotCount: 13,
					refItemSnapshot: [ { refObjId: 2, typeFlags: 0x6c, icon: "item/etc/mp_potion_01.ddj" } ],
					equipItems: [ { slot: 13, refObjId: 1, body: [ 1, 0, 0, 0, 3, 0 ] }, {
						slot: 14,
						refObjId: 2,
						body: [ 2, 0, 0, 0, 3, 0 ]
					} ]
				},
				references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
			} )
		),
		p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	socket.receive( 7, p );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	await referenceCompletion;
	// The references digest runs on the crypto thread pool, so admission
	// waits on its completion, not on a count of event-loop turns: a loaded
	// machine needs more turns. Simulated time stays within the old range.
	const deadline = Date.now() + WORLD_ADMISSION_BUDGET_MS;
	for ( let tick = 4; world.status().phase !== "world" && Date.now() < deadline; tick = Math.min( tick + 1, 54 ) ) {
		await settle();
		world.step( tick );
		let batch;
		while ( (batch = world.take()) ) {
			presentation.apply( batch );
			world.ack( batch.sequence );
		}
	}
	assert.equal( world.status().phase, "world" );
	assert.deepEqual( presentation.gameplay()?.inventory.map( item => item.refObjId ).sort(), [ 1, 2 ] );
	world.dispose();
	presentation.dispose();
});

test("a digest-held re-entry keeps the published skills and item kinds", async t => {
	const sockets = socketHarness( t ), presentation = createPresentation();
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [ {
				id: 7,
				group: 1,
				level: 1,
				token: true,
				status: true,
				effectRider: true,
				effectDurationMs: 5000
			} ],
			refItemSnapshot: [ { refObjId: 1, typeFlags: 0x6c, icon: "item/etc/hp_potion_01.ddj" } ],
			refObjSnapshot: []
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	let fetches = 0;
	t.mock.method( globalThis, "fetch", async () => {
		fetches++;
		return new Response( data );
	} );
	const http = createSessionHttp();
	let referenceCompletion = Promise.resolve();
	const world = createWorldSession( async () => "ticket", ( ...args ) => {
		const request = http.references( ...args );
		referenceCompletion = request.then( () => {}, () => {} );
		return request;
	}, ignoreIncident );
	// A buffed character holding a published item: both need the
	// published tables on every entry answer.
	const entry = {
		...bootstrap,
		sessionConstants: "c0ffee",
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		equipItems: [ { slot: 13, refObjId: 1, body: [ 1, 0, 0, 0, 3, 0 ] } ],
		localPlayerEntry: {
			...bootstrap.localPlayerEntry,
			spawnSkills: [ { id: 7, token: 99, remaining: 4000, status: 1 } ]
		}
	};
	/*
================
answer
================
	*/
	function answer( value ) {
		const blob = Buffer.from(
				JSON.stringify( {
					v: 2,
					bootstrap: value,
					references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
				} )
			),
			p = Buffer.alloc( 9 + blob.length );
		p[0] = 1;
		p.writeUInt32LE( blob.length, 5 );
		blob.copy( p, 9 );
		return p;
	}
	/*
================
admit
================
	*/
	async function admit( socket, value, from ) {
		socket.receive( 7, answer( value ) );
		for ( const row of rows ) socket.receive( row.opcode, row.payload );
		await referenceCompletion;
		const deadline = Date.now() + WORLD_ADMISSION_BUDGET_MS;
		for (
			let tick = from;
			world.status().phase !== "world" && !world.status().error && Date.now() < deadline;
			tick = Math.min( tick + 1, from + 50 )
		) {
			await settle();
			world.step( tick );
			let batch;
			while ( (batch = world.take()) ) {
				presentation.apply( batch );
				world.ack( batch.sequence );
			}
		}
	}
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets.at( -1 );
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	await admit( first, entry, 4 );
	assert.equal( world.status().phase, "world" );
	assert.equal( fetches, 1 );
	world.ready();
	world.disconnect();
	world.reconnect();
	await settle();
	world.step( 100 );
	const second = sockets.at( -1 );
	assert.notEqual( second, first );
	second.onopen();
	second.receive( 2, welcome( true ) );
	world.step( 101 );
	await settle();
	world.step( 102 );
	// The re-entry stated the digest, so the server nulls the constant
	// snapshot; the answer still names the buff and the item.
	await admit( second, { ...entry, refObjSnapshot: null }, 103 );
	assert.equal( world.status().error ?? null, null );
	assert.equal( world.status().phase, "world" );
	assert.equal( fetches, 1, "a held answer loads no references" );
	assert.deepEqual( presentation.gameplay()?.inventory.map( item => item.refObjId ), [ 1 ] );
	world.dispose();
	presentation.dispose();
});

test("an edge-routed transport base carries its route to the socket and the reference fetch", async t => {
	const sockets = socketHarness( t ), requested = [];
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [],
			refItemSnapshot: [],
			refObjSnapshot: []
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	t.mock.method( globalThis, "fetch", async url => {
		requested.push( String( url ) );
		return new Response( data );
	} );
	const world = createWorldSession( async () => "ticket", createSessionHttp().references, ignoreIncident );
	world.enter( "fixture", "shard", "https://edge.invalid/shards/a" );
	await settle();
	world.step( 1 );
	const socket = sockets.at( -1 );
	assert.equal( socket.url.toString(), "wss://edge.invalid/shards/a/transport/ws" );
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	const blob = Buffer.from(
			JSON.stringify( {
				v: 2,
				bootstrap,
				references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
			} )
		),
		p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	socket.receive( 7, p );
	world.step( 4 );
	assert.deepEqual( requested, [ `https://edge.invalid/shards/a/transport/references/${digest}.json` ] );
	world.dispose();
});

test("an advertised transport base that already names the socket is used as-is", async t => {
	const sockets = socketHarness( t );
	for ( const base of [ "https://edge.invalid/transport/ws", "https://edge.invalid/transport/ws/" ] ) {
		const world = createWorldSession( async () => "ticket", createSessionHttp().references, ignoreIncident );
		world.enter( "fixture", "shard", base );
		await settle();
		world.step( 1 );
		assert.equal( sockets.at( -1 ).url.toString(), "wss://edge.invalid/transport/ws" );
		world.dispose();
	}
});

test("an advertised socket-form base fetches references beside the socket, not under it", async t => {
	const sockets = socketHarness( t ), requested = [];
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [],
			refItemSnapshot: [],
			refObjSnapshot: []
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	t.mock.method( globalThis, "fetch", async url => {
		requested.push( String( url ) );
		return new Response( data );
	} );
	const world = createWorldSession( async () => "ticket", createSessionHttp().references, ignoreIncident );
	world.enter( "fixture", "shard", "https://edge.invalid/transport/ws" );
	await settle();
	world.step( 1 );
	const socket = sockets.at( -1 );
	assert.equal( socket.url.toString(), "wss://edge.invalid/transport/ws" );
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	const blob = Buffer.from(
			JSON.stringify( {
				v: 2,
				bootstrap,
				references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
			} )
		),
		p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	socket.receive( 7, p );
	world.step( 4 );
	assert.deepEqual( requested, [ `https://edge.invalid/transport/references/${digest}.json` ] );
	world.dispose();
});

test("local entry preserves authoritative movement channels", () => {
	const owner = createEntities();
	owner.bootstrap( {
		...bootstrap,
		localPlayerEntry: { ...bootstrap.localPlayerEntry, walkSpeed: 40, runSpeed: 100 }
	} );
	flush( owner );
	owner.receive( { opcode: 0x32a6, payload: Uint8Array.of( 7, 0, 0, 0, 0, 0, 0, 0 ) } );
	const local = flush( owner ).events.find( e => e.kind === "spawn" ).entity;
	assert.equal( local.walkSpeed, 40 );
	assert.equal( local.runSpeed, 100 );
	owner.dispose();
});

test("town re-entry replaces corpse vitals and login coordinates before the local latch", async t => {
	const sockets = socketHarness( t ),
		world = createWorldSession( async () => "ticket", undefined, ignoreIncident ),
		view = createPresentation();
	let resets = 0;
	const accept = () => {
		let batch;
		while ( batch = world.take() ) {
			resets += batch.events.filter( e => e.kind === "reset" ).length;
			view.apply( batch );
			world.ack( batch.sequence );
		}
	};
	const latch = Buffer.alloc( 8 );
	latch.writeUInt32LE( 7 );
	const finish = socket => {
		socket.receive( 0x32a6, latch );
		socket.receive( 0x30cb, Uint8Array.of( 1, 0, 0 ) );
		socket.receive( 0x330a, new Uint8Array() );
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
		socket.receive( 7, entered( { ...bootstrap, character: { hp: 0, mp: 0, maxHp: 339, maxMp: 244 } } ) );
		finish( socket );
		world.step( 4 );
		accept();
		world.step( 5 );
		accept();
		world.ready();
		assert.equal( view.gameplay().vitals.find( v => v.gid === 7 ).hp, 0 );
		const destination = { regionId: 27471, x: 1205, y: 80, z: 396, angle: 0 };
		const beforeReset = resets;
		socket.receive( 0x3369, Uint8Array.of( 0x4f, 0x6b ) );
		// Deliver and acknowledge reset before the delayed bootstrap, as a real
		// reference fetch does. Completion must not restart renderer admission.
		world.step( 6 );
		accept();
		assert.equal( resets, beforeReset + 1 );
		assert.equal( world.status().phase, "entering-world" );
		socket.receive(
			7,
			entered( {
				...bootstrap,
				character: { hp: 339, mp: 244, maxHp: 339, maxMp: 244 },
				localPlayerEntry: { ...bootstrap.localPlayerEntry, startProfile: destination }
			} )
		);
		finish( socket );
		socket.receive( 0x3122, Uint8Array.of( 7, 0, 0, 0, 0, 1 ) );
		world.step( 6 );
		accept();
		world.step( 7 );
		accept();
		assert.equal( world.status().phase, "world" );
		assert.equal( resets, beforeReset + 1, "one reset for the entire town re-entry" );
		const actor = view.read( 7 ), game = view.gameplay();
		for ( const key of [ "regionId", "x", "y", "z" ] ) assert.equal( actor[key], destination[key], key );
		assert.equal( game.vitals.find( v => v.gid === 7 ).hp, 339 );
		assert.equal( game.vitals.find( v => v.gid === 7 ).mp, 244 );
		assert.notEqual( actor.appearanceState?.[0], 2 );
	} finally {
		world.dispose();
		view.dispose();
	}
});

test("local entity preserves the authoritative native country for item cooldown timing", () => {
	for ( const countryByte9c of [ 0, 1 ] ) {
		const owner = createEntities();
		owner.bootstrap( { ...bootstrap, localPlayerEntry: { ...bootstrap.localPlayerEntry, countryByte9c } } );
		flush( owner );
		owner.receive( { opcode: 0x32a6, payload: Uint8Array.of( 7, 0, 0, 0, 0, 0, 0, 0 ) } );
		assert.equal( flush( owner ).events.find( e => e.kind === "spawn" ).entity.countryByte9c, countryByte9c );
		owner.dispose();
	}
	for ( const countryByte9c of [ -1, 2, "0", null ] ) {
		assert.throws( () =>
			createEntities().bootstrap( {
				...bootstrap,
				localPlayerEntry: { ...bootstrap.localPlayerEntry, countryByte9c }
			} ), /country/ );
	}
});

test("production core LIFE stops a nonlocal monster and rejects late advisory travel without premature fatal-receipt death", async () => {
	const { createWorldCore } = await load( "src/engine/runtime/simulation/worker/session/world/core.ts" );
	const core = createWorldCore( () => {} );
	core.bootstrap( bootstrap );
	flush( core );
	for ( const row of rows ) core.receive( row, 0 );
	flush( core );
	const gid = fixture.expect.gid, move = Buffer.alloc( 14 );
	move.writeUInt32LE( gid );
	move[4] = 1;
	move.writeUInt16LE( 25256, 5 );
	move.writeInt16LE( 1000, 7 );
	move.writeInt16LE( 1000, 11 );
	core.receive( { opcode: 0xb738, payload: move }, 1 );
	core.step( 16 );
	assert.ok( flush( core ).events.some( e => e.kind === "state" && e.entity.gid === gid && e.entity.moving ) );
	const life = Buffer.alloc( 6 );
	life.writeUInt32LE( gid );
	life[5] = 2;
	core.receive( { opcode: 0x3122, payload: life }, 20 );
	const dead = flush( core ).events.find( e => e.kind === "state" && e.entity.gid === gid ).entity;
	assert.equal( dead.moving, false );
	assert.equal( dead.appearanceState[0], 2 );
	for ( const now of [ 21, 100, 1000 ] ) {
		core.receive( { opcode: 0xb738, payload: move }, now );
		core.step( now );
		const events = flush( core )?.events ?? [];
		assert.equal(
			events.some( e => e.kind === "state" && e.entity.gid === gid ),
			false,
			"late movement restarted dead mob"
		);
	}
	life[5] = 1;
	core.receive( { opcode: 0x3122, payload: life }, 1001 );
	flush( core );
	core.receive( { opcode: 0xb738, payload: move }, 1002 );
	core.step( 1018 );
	assert.ok( flush( core ).events.some( e => e.kind === "state" && e.entity.gid === gid && e.entity.moving ) );
	core.dispose();
});

test("a fatal deferred tick labels the mover, and the LIFE frame behind it kills and stops it in the same commit", async () => {
	const { createWorldCore } = await load( "src/engine/runtime/simulation/worker/session/world/core.ts" );
	const core = createWorldCore( () => {} );
	core.bootstrap( bootstrap );
	flush( core );
	for ( const row of rows ) core.receive( row, 0 );
	flush( core );
	const gid = fixture.expect.gid, move = Buffer.alloc( 14 );
	move.writeUInt32LE( gid );
	move[4] = 1;
	move.writeUInt16LE( 25256, 5 );
	move.writeInt16LE( 1000, 7 );
	move.writeInt16LE( 1000, 11 );
	core.receive( { opcode: 0xb738, payload: move }, 1 );
	core.step( 16 );
	assert.ok( flush( core ).events.some( e => e.kind === "state" && e.entity.gid === gid && e.entity.moving ) );
	// The server's fatal-share broadcast (server action/linkeddamage.go):
	// the deferred tick with its death byte first, the life frames behind
	// it. Native enters the death state and stops the mover inside the
	// tick handler (client 0x775790); here the tick only labels, and the
	// LIFE frame in the same broadcast owns the death and the stop, so
	// both land at the same presented instant.
	const tick = Buffer.alloc( 11 );
	tick[0] = 1;
	tick.writeUInt32LE( 9001, 1 );
	tick[5] = 0x80;
	tick.writeUInt32LE( gid, 6 );
	tick[10] = 1;
	const tickFrame = Buffer.concat( [ tick, Buffer.from( [ 25, 0, 0 ] ) ] );
	core.receive( { opcode: 0xb3c6, payload: tickFrame }, 20 );
	core.step( 24 );
	const labelled = flush( core );
	assert.ok(
		labelled.events.some( e =>
			e.kind === "gameplay" && e.state.environmentalDamage?.some( d => d.gid === gid && d.damage === 25 )
		),
		"the fatal tick published its damage label"
	);
	const alive = labelled.events.filter( e => e.kind === "state" && e.entity.gid === gid ).at( -1 )?.entity;
	assert.equal( alive?.moving, true, "the tick alone stopped the mover" );
	assert.notEqual( alive?.appearanceState[0], 2, "the tick alone killed the mover" );
	const life = Buffer.alloc( 6 );
	life.writeUInt32LE( gid );
	life[5] = 2;
	core.receive( { opcode: 0x3122, payload: life }, 24 );
	const dead = flush( core ).events.find( e => e.kind === "state" && e.entity.gid === gid ).entity;
	assert.equal( dead.appearanceState[0], 2 );
	assert.equal( dead.moving, false );
	core.dispose();
});

test("monster LIFE preserves native impact displacement but stops cast-owned rush", () => {
	for ( const kind of [ 4, 5, 8 ] ) {
		const owner = createEntities();
		owner.bootstrap( bootstrap );
		flush( owner );
		for ( const row of rows ) owner.receive( row, 0 );
		flush( owner );
		const gid = fixture.expect.gid,
			e = owner.read( gid ),
			from = { regionId: e.regionId, x: e.x, y: e.y, z: e.z, angle: e.heading };
		owner.displace( { gid, token: 19, kind, destination: { ...from, x: from.x + 100 }, source: from }, 0 );
		owner.step( 16 );
		flush( owner );
		const life = Buffer.alloc( 6 );
		life.writeUInt32LE( gid );
		life[5] = 2;
		owner.receive( { opcode: 0x3122, payload: life }, 20 );
		const dead = owner.read( gid );
		assert.equal( dead.moving, kind !== 8 );
		owner.step( 40 );
		if ( kind === 8 ) assert.equal( owner.read( gid ).x, dead.x );
		else assert.ok( owner.read( gid ).x > dead.x, "native displacement exception was frozen" );
		owner.dispose();
	}
});

test("a dead monster's own drops name it; drops after any other frame do not", () => {
	// Independent gold golden from server item/wire/grounditemrow_test.go; the
	// gid lives at bytes 8..12.
	const golden = Buffer.from( "e20e000060220000e19304004f6b00a096440000a0420000c6430000000001", "hex" );
	const gold = gid => {
		const row = Buffer.from( golden );
		row.writeUInt32LE( gid, 8 );
		return { opcode: 0x30d7, payload: row };
	};
	const owner = createEntities();
	owner.bootstrap( { ...bootstrap, refItemSnapshot: [ { refObjId: 3810, typeFlags: 0x2ec, codename: "Gold" } ] } );
	flush( owner );
	for ( const row of rows ) owner.receive( row, 0 );
	flush( owner );
	const gid = fixture.expect.gid, life = Buffer.alloc( 6 );
	life.writeUInt32LE( gid );
	life[5] = 2;
	owner.receive( { opcode: 0x3122, payload: life }, 20 );
	owner.receive( gold( 901 ), 20 );
	owner.receive( gold( 902 ), 20 );
	flush( owner );
	assert.equal( owner.read( 901 ).groundItem.dropperGid, gid );
	assert.equal( owner.read( 902 ).groundItem.dropperGid, gid );
	// 901's ownership expiry: any frame between ends the victim's drops.
	owner.receive( { opcode: 0x36ab, payload: gold( 901 ).payload.subarray( 8, 12 ) }, 21 );
	owner.receive( gold( 903 ), 21 );
	flush( owner );
	assert.equal( owner.read( 903 ).groundItem.dropperGid, undefined );
	owner.dispose();
});

/*
================
admitWaitingWorld

Keep the presentation acknowledgement pending after the complete native
object bracket arrives. Network progress and rendering progress are distinct.
================
*/
async function admitWaitingWorld( t, complete = true, entry = bootstrap ) {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			return "ticket";
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered( entry ) );
	for ( const row of complete ? rows : rows.slice( 0, -1 ) ) socket.receive( row.opcode, row.payload );
	world.step( 4 );
	return { world, sockets, socket, mints };
}

test("complete entry waits for slow presentation without reconnecting or republishing bootstrap", async t => {
	const { world, sockets, mints } = await admitWaitingWorld( t );
	const pending = world.take(), original = JSON.stringify( pending );
	for ( const time of [ 10005, 30005, 60005 ] ) {
		world.step( time );
		await settle();
		assert.equal( world.status().phase, "entering-world" );
		assert.equal( world.status().error, undefined );
		assert.equal( world.take(), null );
	}
	assert.equal( sockets.length, 1 );
	assert.deepEqual( mints, [ "transport", "enterworld" ] );
	assert.equal( JSON.stringify( pending ), original );
	world.ack( pending.sequence );
	world.step( 60006 );
	assert.equal( world.status().phase, "world" );
	world.ready();
	assert.equal( world.status().ready, true );
});

test("between-tick commands use arrival time and overdue steps cannot rewind it", async t => {
	const { world, socket } = await admitWaitingWorld( t, true, { ...bootstrap, simulationProtocolVersion: 1 } );
	const { mergeGameplaySnapshots } = await import( "../../src/engine/foundation/gameplay/gameplay-snapshot.ts" );
	// A publication names only what changed, so an unmoved poseAtMs is
	// read from the state shown after the batch, not from the last event.
	const shown = createShownGameplay( mergeGameplaySnapshots );
	const present = () => shown( flush( world )?.events );
	present();
	socket.receive( 0x32a6, Uint8Array.of( 7, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 5 );
	world.ready();
	present();
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 100 } }, 12 );
	world.step( 8 );
	assert.equal( present().poseAtMs, 12, "a command must not be backdated to the previous fixed tick" );
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 120 } }, 9 );
	world.step( 10 );
	assert.equal( present().poseAtMs, 12, "a stale command and overdue tick cannot move time backward" );
	world.step( 20 );
	present();
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 140 } }, 24 );
	world.step( 25 );
	assert.equal( present().poseAtMs, 24, "later commands resume advancing normally" );
});

test("incomplete native entry still times out while presentation is pending", async t => {
	const { world } = await admitWaitingWorld( t, false );
	world.take();
	world.step( 10005 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( world.status().error, "World connection timed out" );
});

/*
================
a delivering link is never timed out (#1010)

The admission windows are stall windows: an entry frame inside each ten
seconds keeps the attempt admitted far past ten seconds overall, and a
full window of silence still fails it.
================
*/
test("admission survives socket progress past ten seconds and times out after silence", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	let time = 3;
	for ( const row of rows.slice( 0, -1 ) ) {
		socket.receive( row.opcode, row.payload );
		time += 9000;
		world.step( time );
		assert.equal( world.status().phase, "entering-world" );
		assert.equal( world.status().error, undefined );
	}
	world.step( time + 10001 );
	assert.equal( world.status().error, "World connection timed out" );
});

/*
================
keepalive pings slide the admission window (#1417)

A slow world entry is silent by design (publication gate, bootstrap
build), so the server proves the wire with transport pings the network
owner answers invisibly. Those pings are progress for the stall window;
only true silence fails the attempt.
================
*/
test("admission survives keepalive-only progress and times out after true silence", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	let time = 3;
	for ( let round = 0; round < 4; round++ ) {
		socket.receive( 3, Uint8Array.of( 1, 2, 3, 4 ) );
		time += 9000;
		world.step( time );
		assert.equal( world.status().phase, "entering-world" );
		assert.equal( world.status().error, undefined );
	}
	world.step( time + 10001 );
	assert.equal( world.status().error, "World connection timed out" );
});

/*
================
keepalive-only progress is bounded (#1471 review)

A wire that only proves itself with keepalive pings can still be a
wedged entry (the server builds nothing while its loading cadence
pings). Progress slides the window only up to a bounded ceiling from
the arm, so a wedged attempt still fails into the timeout path.
================
*/
test("keepalive-only progress past the admission ceiling still times out", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	// The deadline arms when the EnterWorld result drains (the first
	// step below, t=9003) and may slide on progress for eighteen windows
	// (180 s, to t=189003); pings every nine seconds stay admitted that long.
	let time = 3;
	for ( let round = 0; round < 20; round++ ) {
		socket.receive( 3, Uint8Array.of( 1, 2, 3, 4 ) );
		time += 9000;
		world.step( time );
		assert.equal( world.status().phase, "entering-world" );
		assert.equal( world.status().error, undefined );
	}
	// One more ping lands past the ceiling: progress no longer slides,
	// and the attempt fails on this step instead of waiting forever.
	socket.receive( 3, Uint8Array.of( 1, 2, 3, 4 ) );
	time += 9000;
	world.step( time );
	assert.equal( world.status().error, "World connection timed out" );
});

/*
================
reference bytes slide their stall window (#1010)

The cold-cache multi-megabyte reference body of a slow link takes longer
than thirty seconds end to end; only thirty seconds without a chunk fail.
================
*/
test("reference byte progress extends the thirty-second window past a slow body", async t => {
	const sockets = socketHarness( t );
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [],
			refItemSnapshot: [],
			refObjSnapshot: []
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	let feed;
	t.mock.method( globalThis, "fetch", async ( url, options ) => {
		assert.equal( options.cache, "force-cache" );
		assert.equal( new URL( url ).pathname, `/transport/references/${digest}.json` );
		return {
			ok: true,
			status: 200,
			body: new ReadableStream( {
				start( controller ) {
					feed = controller;
				}
			} )
		};
	} );
	const http = createSessionHttp();
	let referenceCompletion = Promise.resolve();
	const world = createWorldSession( async () => "ticket", ( ...args ) => {
		const request = http.references( ...args );
		referenceCompletion = request.then( () => {}, () => {} );
		return request;
	}, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets.at( -1 );
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	const blob = Buffer.from(
			JSON.stringify( {
				v: 2,
				bootstrap,
				references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
			} )
		),
		p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	socket.receive( 7, p );
	world.step( 4 );
	// The first chunk lands at 20 s; the rest is still on the wire at
	// 35 s. A fixed thirty-second deadline fails the second step; the
	// stall window slides on the chunk and admits it. Stepping to 35 s
	// while the body is still loading pins the byte-progress plumbing
	// itself, not the re-arm that follows a completed load.
	world.step( 20004 );
	feed.enqueue( bytes.subarray( 0, 20 ) );
	await settle();
	world.step( 35004 );
	assert.equal( world.status().phase, "entering-world" );
	assert.equal( world.status().error, undefined );
	feed.enqueue( bytes.subarray( 20 ) );
	feed.close();
	await referenceCompletion;
	world.step( 35005 );
	assert.equal( world.status().error, undefined );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	for ( let tick = 35005; tick < 35060 && world.status().phase !== "world"; tick++ ) {
		await settle();
		world.step( tick );
		flush( world );
	}
	assert.equal( world.status().phase, "world" );
	world.ready();
	assert.equal( world.status().ready, true );
});

test("a stalled reference body times out after thirty seconds of silence", async t => {
	const sockets = socketHarness( t );
	const data = JSON.stringify( {
			referencesVersion: 4,
			skillLifecycleVersion: 1,
			refSkillSnapshot: [],
			refItemSnapshot: [],
			refObjSnapshot: []
		} ),
		bytes = new TextEncoder().encode( data ),
		digest = Buffer.from( await crypto.subtle.digest( "SHA-256", bytes ) ).toString( "hex" );
	t.mock.method( globalThis, "fetch", async ( url, options ) => {
		assert.equal( new URL( url ).pathname, `/transport/references/${digest}.json` );
		return {
			ok: true,
			status: 200,
			body: new ReadableStream( {
				start( controller ) {
					controller.enqueue( bytes.subarray( 0, 20 ) );
				}
			} )
		};
	} );
	const world = createWorldSession( async () => "ticket", createSessionHttp().references, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets.at( -1 );
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	const blob = Buffer.from(
			JSON.stringify( {
				v: 2,
				bootstrap,
				references: { path: `/transport/references/${digest}.json`, sha256: digest, bytes: bytes.length }
			} )
		),
		p = Buffer.alloc( 9 + blob.length );
	p[0] = 1;
	p.writeUInt32LE( blob.length, 5 );
	blob.copy( p, 9 );
	socket.receive( 7, p );
	// As on a real entry, the native bracket follows immediately and
	// queues behind the reference load. Its head frame is re-presented
	// on every step; it must not slide the deadline, or a stalled body
	// would never time out.
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 4 );
	await settle();
	world.step( 30005 );
	assert.equal( world.status().error, "World connection timed out" );
});

test("travel waits for presentation but a later incomplete travel gets a fresh network deadline", async t => {
	const { world, socket, sockets } = await admitWaitingWorld( t );
	flush( world );
	world.step( 5 );
	world.ready();
	socket.receive( 0x3369, Uint8Array.of( 0x4f, 0x6b ) );
	socket.receive( 7, entered() );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	world.step( 6 );
	const pending = world.take();
	world.step( 30006 );
	assert.equal( world.status().phase, "entering-world" );
	assert.equal( world.status().error, undefined );
	assert.equal( sockets.length, 1 );
	world.ack( pending.sequence );
	world.step( 30007 );
	world.ready();
	socket.receive( 0x3369, Uint8Array.of( 0x4f, 0x6b ) );
	world.step( 30008 );
	world.step( 40009 );
	assert.equal( world.status().error, "World connection timed out" );
});

/*
================
a fatal packet incident carries its frame journal

B1 ("Unmatched COS transfer result") ended sessions with no evidence of the
frames before it: the report now carries them, the failing frame last.
================
*/
test("a fatal packet incident carries the frames before it", async t => {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered() );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	socket.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	assert.equal( world.status().phase, "world" );
	socket.receive( 0x3314, Uint8Array.of( 1, 2, 3 ) );
	world.step( 6 );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].kind, "packet" );
	const journal = incidents[0].journal;
	assert.ok( journal && journal.length >= 8 && journal.length % 4 === 0, "rows of four numbers" );
	// Sizes are on the wire: the 3-byte payload and its 2-byte opcode.
	assert.deepEqual( journal.slice( -3 ), [ 0, 0x3314, 5 ], "the failing frame, inbound, comes last" );
	assert.ok( journal.some( ( value, at ) => at % 4 === 2 && value === 7 ), "the EnterWorld result before it" );
	for ( let at = 0; at < journal.length; at += 4 ) assert.ok( journal[at] <= 0 );
});

/*
================
a cosmetic failure degrades instead of ending the session

The owner's rule (2026-10-13): an effect the client cannot resolve is
skipped, and reported once per code with the same evidence as a fatal
incident, never silently.
================
*/
test("a cosmetic failure is reported once as degraded and the session stays in the world", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	const sparkle = Buffer.alloc( 8 );
	sparkle.writeUInt32LE( 123 );
	sparkle.writeUInt32LE( 3787, 4 );
	sockets[0].receive( 0x3449, sparkle );
	world.step( 100 );
	sockets[0].receive( 0x3449, sparkle );
	world.step( 200 );
	assert.equal( world.status().phase, "world", "a cosmetic failure keeps the session" );
	assert.equal( incidents.length, 1, "one report per code per session" );
	const report = incidents[0];
	assert.equal( report.kind, "degraded" );
	assert.equal( report.category, "degraded" );
	assert.equal( report.code, "item-use-visual-unknown-ref" );
	assert.equal( report.opcode, 0x3449 );
	assert.equal( report.payload, "7b000000cb0e0000" );
	// The journal carries the inbound sparkle (direction 0, wire size 10); a
	// ping may follow it.
	const journal = report.journal ?? [];
	assert.ok(
		journal.some( ( value, at ) =>
			at % 4 === 2 && value === 0x3449 && journal[at - 1] === 0 && journal[at + 1] === 10
		),
		"the frame journal holds the sparkle"
	);
});

/*
================
a damaged movement receipt degrades instead of ending the session

Prod incident 264354 (2026-12-07): a receipt arrived with its valid JSON
prefix ending mid-object and the next frame's wire bytes in its tail.
The server only emits well-formed receipts, so those bytes are damage in
delivery: the frame is dropped and reported degraded, and the session -
which would have reconciled on the next receipt anyway - stays up.
================
*/
test("a damaged movement receipt is dropped and reported; the session stays in the world", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	const destination = { ...bootstrap.localPlayerEntry.startProfile, x: 10 };
	const good = Buffer.from( JSON.stringify( {
		v: 1,
		id: 1,
		gid: 123,
		accepted: true,
		serverTimeMs: 6,
		world: { spawn: destination }
	} ) );
	const damagedReceipt = Buffer.concat( [
		good.subarray( 0, 24 ),
		Buffer.from( [ 0x82, 0x3f, 0xc1, 0x3f, 6, 0 ] ),
		Buffer.from( "BeastMode" )
	] );
	sockets[0].receive( 10, damagedReceipt );
	world.step( 100 );
	assert.equal( world.status().phase, "world", "a damaged receipt keeps the session" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].kind, "degraded" );
	assert.equal( incidents[0].category, "degraded" );
	assert.equal( incidents[0].code, "movement-receipt-damaged" );
	assert.equal( incidents[0].opcode, 10 );
	// Once per code per session, however many arrive damaged.
	sockets[0].receive( 10, damagedReceipt );
	world.step( 200 );
	assert.equal( incidents.length, 1 );
	// A valid receipt still applies.
	world.command( { kind: "move", destination } );
	sockets[0].receive( 10, good );
	world.step( 300 );
	assert.equal( world.status().phase, "world" );
	assert.equal( incidents.length, 1, "the applied receipt reports nothing" );
	// A well-formed receipt the client refuses is still a packet failure.
	sockets[0].receive(
		10,
		Buffer.from( JSON.stringify( {
			v: 2,
			id: 2,
			gid: 123,
			accepted: true,
			serverTimeMs: 400,
			world: { spawn: destination }
		} ) )
	);
	world.step( 400 );
	assert.equal( incidents.length, 2 );
	assert.equal( incidents[1].kind, "packet" );
	assert.equal( incidents[1].code, "packet_application_failed" );
});

/*
================
damaged commerce references degrade instead of ending the session

The same damage on the other JSON envelope a player met in prod (smaddy,
2026-11): the references are a refresh later frames publish again, so a
damaged one is dropped and reported; a well-formed one of the wrong
version is a contract breach and stays fatal.
================
*/
test("damaged commerce references are dropped and reported; wrong ones stay fatal", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	const good = Buffer.from( JSON.stringify( { version: 1, items: [] } ) );
	const damagedReferences = Buffer.concat( [
		good.subarray( 0, 12 ),
		Buffer.from( [ 0x82, 0x3f, 0xc1, 0x3f, 6, 0 ] ),
		Buffer.from( "BeastMode" )
	] );
	sockets[0].receive( 14, damagedReferences );
	world.step( 100 );
	assert.equal( world.status().phase, "world", "damaged references keep the session" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].kind, "degraded" );
	assert.equal( incidents[0].code, "commerce-references-damaged" );
	assert.equal( incidents[0].opcode, 14 );
	// A valid references frame applies clean.
	sockets[0].receive( 14, good );
	world.step( 200 );
	assert.equal( world.status().phase, "world" );
	assert.equal( incidents.length, 1, "the applied references report nothing" );
	// A well-formed answer of the wrong version is still a packet failure.
	sockets[0].receive( 14, Buffer.from( JSON.stringify( { version: 2, items: [] } ) ) );
	world.step( 300 );
	assert.equal( incidents.length, 2 );
	assert.equal( incidents[1].kind, "packet" );
	assert.equal( incidents[1].code, "packet_application_failed" );
});

for ( const queuedReceipt of [ true, false ] ) {
	test(`movement after a CPU stall: queued receipt ${queuedReceipt}`, async t => {
		const sockets = socketHarness( t ), incidents = [];
		const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
		t.after( () => world.dispose() );
		const entry = { ...bootstrap, simulationProtocolVersion: 1 };
		world.enter( "fixture", "shard", "http://localhost:9000" );
		await settle();
		world.step( 1 );
		const first = sockets[0];
		first.onopen();
		first.receive( 2, welcome() );
		world.step( 2 );
		await settle();
		world.step( 3 );
		first.receive( 7, entered( entry ) );
		for ( const row of rows ) first.receive( row.opcode, row.payload );
		first.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
		world.step( 4 );
		flush( world );
		world.step( 5 );
		world.ready();
		const destination = { ...bootstrap.localPlayerEntry.startProfile, x: 10 };
		world.command( { kind: "move", destination } );
		const sent = first.sent.at( -1 ).slice();
		if ( queuedReceipt ) {
			first.receive(
				10,
				Buffer.from( JSON.stringify( {
					v: 1,
					id: 1,
					gid: 123,
					accepted: true,
					serverTimeMs: 6,
					world: { spawn: destination }
				} ) )
			);
		}
		if ( !queuedReceipt ) {
			world.step( 10005 );
			assert.equal( world.status().phase, "world", "deadline is strictly greater than ten seconds" );
		}
		world.step( 12006 );
		if ( queuedReceipt ) {
			assert.equal( world.status().phase, "world", "drain delivered receipts before checking their deadline" );
			assert.deepEqual( incidents, [] );
			return;
		}
		assert.equal( world.status().phase, "reconnecting" );
		assert.equal( incidents.length, 1 );
		// Nothing at all arrived for 12 s while the move waited: the link
		// stalled (#1418), so the incident names the link and the lane
		// that waited (#2148), not the move's own watchdog.
		assert.equal( incidents[0].code, "transport_stalled" );
		assert.equal( incidents[0].category, "unknown" );
		assert.match(
			incidents[0].message,
			/Transport stalled: the movement lane waited 12001 ms with no frame arriving/
		);
		assert.throws( () => world.command( { kind: "move", destination } ), /not ready/ );
		world.step( 12256 );
		await settle();
		world.step( 12257 );
		const second = sockets[1];
		second.onopen();
		second.receive( 2, welcome( true ) );
		world.step( 12258 );
		await settle();
		world.step( 12259 );
		second.receive( 7, entered( entry ) );
		for ( const row of rows ) second.receive( row.opcode, row.payload );
		second.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
		world.step( 12260 );
		let batch;
		while ( (batch = world.take()) ) world.ack( batch.sequence );
		world.step( 12261 );
		world.ready();
		assert.equal( world.status().phase, "world" );
		assert.equal(
			second.sent.some( packet => Buffer.from( packet ).equals( Buffer.from( sent ) ) ),
			false,
			"resume must never replay the timed-out movement"
		);
		world.step( 30000 );
		assert.equal( world.status().phase, "world", "fresh bootstrap retires the old pending queue" );
		assert.equal( incidents.length, 1 );
	});
}

/*
================
a live link without a receipt is still the movement lane's loss

Frames keep arriving (a pong each second) while one move goes unanswered:
the link is alive, so the stall detector stays quiet and the 10 s receipt
watchdog reports the lost answer, with how recently the last frame came.
================
*/
test("a move unanswered on a live link times out as the movement lane's loss", async t => {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	const entry = { ...bootstrap, simulationProtocolVersion: 1 };
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered( entry ) );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	first.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 10 } } );
	for ( let ms = 1005; ms <= 10005; ms += 1000 ) {
		first.receive( 4, Uint8Array.of( 0, 0, 0, 0 ) );
		world.step( ms );
		assert.equal( world.status().phase, "world", `still live at ${ms} ms: frames keep arriving` );
	}
	first.receive( 4, Uint8Array.of( 0, 0, 0, 0 ) );
	world.step( 11006 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].code, "movement_receipt_timeout" );
	// The inbound age reads the real event clock (#1474), so a loaded machine
	// sees a few milliseconds between the last frame and the step.
	assert.match(
		incidents[0].message,
		/command 1, age 11001 ms, pending 1, gameplay silence 11002 ms; last inbound \d{1,2} ms ago/
	);
});

/*
================
a stalled link resumes before the receipt watchdog

Nothing arrives after the move leaves: at 7 s, confirmed one second later,
the session resumes as a stalled link, three seconds before the movement
lane's watchdog would have fired.
================
*/
test("a stalled link is named and resumed at 8 s, before the receipt watchdog", async t => {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	const entry = { ...bootstrap, simulationProtocolVersion: 1 };
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered( entry ) );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	first.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 10 } } );
	for ( let ms = 505; ms <= 7505; ms += 500 ) {
		world.step( ms );
		assert.equal( world.status().phase, "world", `${ms} ms: not yet confirmed` );
	}
	world.step( 8005 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].code, "transport_stalled" );
	assert.match( incidents[0].message, /the movement lane waited 8000 ms with no frame arriving/ );
});

/*
================
a frozen tab's backlog ages on the event clock

The tab froze and its socket backlog (a pong) is delivered in one go
before the next step; a move leaves after it and nothing more arrives.
The stall incident must age that backlog on the network's event clock
(#1474): the last frame really arrived moments ago, however far the
step clock has since run - the same age the close detail would report.
Dating the frame to the step that sampled it (the old second owner)
would report the whole 8 s wait as the frame's age.
================
*/
test("a frozen tab's backlog ages on the event clock in the stall incident", async t => {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	const entry = { ...bootstrap, simulationProtocolVersion: 1 };
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered( entry ) );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	first.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	// The backlog lands before one step; the move leaves after it.
	first.receive( 4, Uint8Array.of( 0, 0, 0, 0 ) );
	world.step( 500 );
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 10 } } );
	for ( let ms = 1005; ms <= 8005; ms += 500 ) {
		world.step( ms );
		assert.equal( world.status().phase, "world", `${ms} ms: not yet confirmed` );
	}
	world.step( 8505 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].code, "transport_stalled" );
	assert.match( incidents[0].message, /the movement lane waited 8005 ms with no frame arriving/ );
	const age = /last inbound (\d+) ms ago/.exec( incidents[0].message );
	assert.ok( age, "the incident ages the last frame" );
	assert.ok(
		Number( age[1] ) < 5000,
		`the backlog's age is its event-clock age, not the step clock's: ${age[1]} ms`
	);
});

test("a frame landing in the request's own step does not prove the link alive", async t => {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	const entry = { ...bootstrap, simulationProtocolVersion: 1 };
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered( entry ) );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	first.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 4 );
	flush( world );
	world.step( 5 );
	world.ready();
	// The frame lands after the step, before the move leaves: it is the
	// request's own step-mate, not an answer to it, and nothing follows.
	world.step( 500 );
	first.receive( 4, Uint8Array.of( 0, 0, 0, 0 ) );
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 10 } } );
	for ( let ms = 1005; ms <= 8005; ms += 500 ) {
		world.step( ms );
		assert.equal( world.status().phase, "world", `${ms} ms: not yet confirmed` );
	}
	world.step( 8505 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].code, "transport_stalled" );
	assert.match( incidents[0].message, /the movement lane waited 8005 ms with no frame arriving/ );
});

/*
================
an unanswered inventory transaction resumes the session

The transport keeps no frame already written to a dying socket, so an item
request or its answer can be lost across a detach. Prod ended those sessions
("Inventory transaction timed out (0xB06D move 17/20)", "(0xB5BD)") where a
movement receipt in the same loss resumes. Both lanes now resume, and the
fresh bootstrap retires the lost request without replaying it.
================
*/
/*
================
lostAnswerWorld

A world with a bag, entered on its first socket. enter( socket, at, resumed )
admits a socket (the resume uses it again); incidents collects reports.
================
*/
async function lostAnswerWorld( t ) {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	const entry = {
		...bootstrap,
		simulationProtocolVersion: 1,
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [ { refObjId: 1, typeFlags: 0x6c, icon: "item/etc/hp_potion_01.ddj" } ],
		equipItems: [ { slot: 13, refObjId: 1, body: [ 1, 0, 0, 0, 3, 0 ] } ]
	};
	/** @param {any} socket @param {number} at @param {boolean} resumed */
	const enter = async ( socket, at, resumed ) => {
		socket.onopen();
		socket.receive( 2, welcome( resumed ) );
		world.step( at );
		await settle();
		world.step( at + 1 );
		socket.receive( 7, entered( entry ) );
		for ( const row of rows ) socket.receive( row.opcode, row.payload );
		socket.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
		world.step( at + 2 );
		let batch;
		while ( (batch = world.take()) ) world.ack( batch.sequence );
		world.step( at + 3 );
		world.ready();
	};
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	await enter( sockets[0], 2, false );
	assert.equal( world.status().phase, "world" );
	return { world, sockets, incidents, enter };
}

test("an unanswered inventory transaction resumes the session without replaying it", async t => {
	const { world, sockets, incidents, enter } = await lostAnswerWorld( t );
	world.command( { kind: "inventory-move", source: 13, destination: 14, quantity: 1 } );
	const sent = sockets[0].sent.at( -1 ).slice();
	world.step( 10004 );
	assert.equal( world.status().phase, "world", "the answer still has time" );
	world.step( 10010 );
	assert.equal( world.status().phase, "reconnecting", "a lost answer resumes, it does not disconnect" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].code, "inventory_transaction_timeout" );
	assert.equal( incidents[0].category, "unknown" );
	assert.match( incidents[0].message, /Inventory transaction timed out \(0xB06D move 0\); held=0; reconnect/ );
	world.step( 10260 );
	await settle();
	world.step( 10261 );
	await enter( sockets[1], 10262, true );
	assert.equal( world.status().phase, "world" );
	assert.equal(
		sockets[1].sent.some( packet => Buffer.from( packet ).equals( Buffer.from( sent ) ) ),
		false,
		"resume must never replay the timed-out request"
	);
	// The bootstrap retired the lost request: the bag takes a new one.
	world.command( { kind: "inventory-move", source: 13, destination: 15, quantity: 1 } );
	world.step( 12000 );
	assert.equal( world.status().phase, "world" );
	assert.equal( incidents.length, 1 );
});

/*
================
an unanswered mall request resumes the session

The purchase lane's answer is an item result: a lost one resumes as an
inventory transaction does, and the bootstrap's mall reset retires it.
================
*/
test("an unanswered mall request resumes the session without replaying it", async t => {
	const { world, sockets, incidents, enter } = await lostAnswerWorld( t );
	world.command( { kind: "mall-open" } );
	const sent = sockets[0].sent.at( -1 ).slice();
	world.step( 10004 );
	assert.equal( world.status().phase, "world", "the answer still has time" );
	world.step( 10010 );
	assert.equal( world.status().phase, "reconnecting", "a lost answer resumes, it does not disconnect" );
	assert.equal( incidents.length, 1 );
	assert.equal( incidents[0].code, "inventory_transaction_timeout" );
	assert.match( incidents[0].message, /Mall request timed out; held=0; reconnect/ );
	world.step( 10260 );
	await settle();
	world.step( 10261 );
	await enter( sockets[1], 10262, true );
	assert.equal( world.status().phase, "world" );
	assert.equal(
		sockets[1].sent.some( packet => Buffer.from( packet ).equals( Buffer.from( sent ) ) ),
		false,
		"resume must never replay the timed-out request"
	);
	world.step( 30000 );
	assert.equal( world.status().phase, "world", "the bootstrap retired the request" );
	assert.equal( incidents.length, 1 );
});
/*
================
loading screen sends nothing

Between the bootstrap and game-ready (0x3012) the server discards every
action request, so the client sends none: a command is refused, and the
world does not advance, so nothing automatic leaves and no request clock
runs out into a resume. Ready sends 0x3012 and the world advances again.
================
*/
test("the loading screen sends no request and runs no request clock", async t => {
	const sockets = socketHarness( t ), incidents = [];
	const world = createWorldSession( async () => "ticket", undefined, incident => incidents.push( incident ) );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome( false ) );
	world.step( 2 );
	await settle();
	world.step( 3 );
	socket.receive( 7, entered( bootstrap ) );
	for ( const row of rows ) socket.receive( row.opcode, row.payload );
	socket.receive( 0x32a6, Uint8Array.of( 123, 0, 0, 0, 0, 0, 0, 0 ) );
	world.step( 4 );
	let batch;
	while ( (batch = world.take()) ) world.ack( batch.sequence );
	world.step( 5 );
	assert.equal( world.status().phase, "world" );
	assert.throws(
		() => world.command( { kind: "inventory-move", source: 13, destination: 14, quantity: 1 } ),
		/not ready/
	);
	// A party join request lands on the loading screen: its 10 s answer
	// clock is a step-driven sender (the refusal at expiry).
	const join = new Uint8Array( 26 ), view = new DataView( join.buffer );
	view.setUint32( 0, 123, true );
	view.setUint32( 4, 42, true );
	join[21] = 16;
	view.setUint32( 22, 77, true );
	socket.receive( 0x75bf, join );
	world.step( 6 );
	const before = socket.sent.length;
	world.step( 60000 );
	// Transport controls (the keepalive, opcode 3) still flow; no game request does.
	const requests = socket.sent.slice( before ).filter( bytes => (bytes[0] | bytes[1] << 8) > 0xff );
	assert.deepEqual( requests, [], "nothing leaves while loading" );
	assert.equal( world.status().phase, "world" );
	assert.equal( incidents.length, 0 );
	world.ready();
	assert.equal( new DataView( socket.sent.at( -1 ).buffer ).getUint16( 0, true ), 0x3012 );
	const ready = socket.sent.length;
	world.step( 60001 );
	const answers = socket.sent.slice( ready ).filter( bytes => (bytes[0] | bytes[1] << 8) > 0xff );
	assert.equal( answers.length, 1, "the live world answers the expired join request" );
});

/*
================
Stormbrood position feedback
================
*/
test("wind burst is ordered feedback independent of a despawned clone", () => {
	const owner = createEntities();
	const p = Buffer.alloc( 18 );
	p.writeUInt32LE( 0x08000014 );
	p.writeUInt16LE( 257, 4 );
	p.writeFloatLE( 12, 6 );
	p.writeFloatLE( 3, 10 );
	p.writeFloatLE( 34, 14 );
	// Main's most-wanted packet belongs to gameplay, not crow-effect parsing.
	assert.doesNotThrow( () => owner.receive( { opcode: 0x3fba, payload: new Uint8Array( 12 ) } ) );
	assert.equal( flush( owner ).events[0].kind, "native" );
	owner.receive( { opcode: 0x3fbe, payload: p } );
	assert.deepEqual( flush( owner ).events, [ {
		kind: "pet-crow-effect",
		source: { regionId: 257, x: 12, y: 3, z: 34 }
	} ] );
	assert.throws( () => owner.receive( { opcode: 0x3fbe, payload: p.subarray( 1 ) } ) );
	p.writeFloatLE( NaN, 6 );
	assert.throws( () => owner.receive( { opcode: 0x3fbe, payload: p } ) );
});

/*
================
Crow cue admission
================
*/
test("an Enraged unique's debuff area cast is journaled whole or not at all", () => {
	const owner = createEntities(), p = Buffer.alloc( 8 );
	p.writeUInt32LE( 100002 );
	p.writeFloatLE( 130, 4 );
	owner.receive( { opcode: 0x3fe4, payload: p } );
	assert.deepEqual( flush( owner ).events, [ { kind: "enraged-blast", gid: 100002, radius: 130 } ] );
	assert.throws( () => owner.receive( { opcode: 0x3fe4, payload: p.subarray( 1 ) } ) );
	for ( const bad of [ 0, -1, 501, NaN ] ) {
		p.writeFloatLE( bad, 4 );
		assert.throws( () => owner.receive( { opcode: 0x3fe4, payload: p } ) );
	}
});

test("crow skill cues accept bounded books/kinds and reject malformed positions", () => {
	const owner = createEntities(), p = Buffer.alloc( 20 );
	p.writeUInt32LE( 100002 );
	p[4] = 1;
	p[5] = 3;
	p.writeUInt16LE( 257, 6 );
	p.writeFloatLE( 12, 8 );
	p.writeFloatLE( 3, 12 );
	p.writeFloatLE( 34, 16 );
	owner.receive( { opcode: 0x3fbb, payload: p } );
	assert.deepEqual( flush( owner ).events, [ {
		kind: "pet-crow-effect",
		cue: 1,
		book: 3,
		source: { regionId: 257, x: 12, y: 3, z: 34 }
	} ] );
	for ( const cue of [ 9, 10 ] ) {
		p[4] = cue;
		owner.receive( { opcode: 0x3fbb, payload: p } );
		assert.equal( flush( owner ).events[0].cue, cue, "arena position cue admitted" );
	}
	for ( const [offset, bad] of [ [ 4, 0 ], [ 4, 11 ], [ 5, 0 ], [ 5, 4 ] ] ) {
		const invalid = Buffer.from( p );
		invalid[offset] = bad;
		assert.throws( () => owner.receive( { opcode: 0x3fbb, payload: invalid } ) );
	}
	p.writeFloatLE( NaN, 8 );
	assert.throws( () => owner.receive( { opcode: 0x3fbb, payload: p } ) );
});

/*
================
an input dropped before gameplay still advances the input sequence

#1441a: the worker records a gameplay input's sequence where it first takes
the command, before the readiness gate. A click refused while the world is
still loading is an input the main thread must never replay, so the
published movementInputSeq covers it.
================
*/
test("an input refused before the world is ready still advances the published input sequence", async t => {
	const sockets = socketHarness( t ), world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	const presentation = createPresentation();
	const drain = () => {
		let batch;
		while ( (batch = world.take()) ) {
			world.ack( batch.sequence );
			presentation.apply( batch );
		}
	};
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const first = sockets[0];
	first.onopen();
	first.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	first.receive( 7, entered() );
	for ( const row of rows ) first.receive( row.opcode, row.payload );
	world.step( 4 );
	drain();
	world.step( 5 );
	// Bound but still loading: the command is refused, but its sequence is taken.
	const destination = { ...bootstrap.localPlayerEntry.startProfile, x: 10 };
	assert.throws( () => world.command( { kind: "move", destination }, 5, 3 ), /not ready/ );
	world.ready();
	world.step( 6 );
	drain();
	assert.equal( defined( presentation.gameplay() ).movementInputSeq, 3 );
});

/*
================
A scene's reference frames fill the ordered stream ahead of every answer

Prod (#2148): 42 of 44 movement timeouts with a live link had taken up to
2.4 MB of opcode 14 in their last 10 s and no game frame. The frames proved
the link was delivering, yet nothing behind them could arrive, so an answer
outlived its flat deadline and the session resumed into the same references.
================
*/
test("an answer queued behind scene references is not lost while they arrive", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	world.command( { kind: "inventory-move", source: 13, destination: 14, quantity: 1 } );
	const references = Buffer.from( JSON.stringify( { version: 1, items: [] } ) );
	for ( let at = 9000; at <= 25000; at += 4000 ) {
		sockets[0].receive( 14, references );
		world.step( at );
		assert.equal( world.status().phase, "world", `references still arriving at ${at}` );
	}
	assert.equal( incidents.length, 0 );
	// When they stop, the answer has its flat wait and no more.
	world.step( 34999 );
	assert.equal( world.status().phase, "world" );
	world.step( 35001 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents[0].code, "inventory_transaction_timeout" );
	assert.match( incidents[0].message, /held=1 firstHoldAgeMs=26001/ );
});

test("a movement receipt queued behind scene references is not lost while they arrive", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 100 } }, 4 );
	world.step( 5 );
	const references = Buffer.from( JSON.stringify( { version: 1, items: [] } ) );
	for ( let at = 5000; at <= 25000; at += 4000 ) {
		sockets[0].receive( 14, references );
		world.step( at );
		assert.equal( world.status().phase, "world", `references still arriving at ${at}` );
	}
	assert.equal( incidents.length, 0 );
	world.step( 35100 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents[0].code, "movement_receipt_timeout" );
	assert.match( incidents[0].message, /gameplay silence 10100 ms/ );
});

/*
================
a movement receipt behind scene references still trips the backstop

References hold the silence leg open, but the receipt's ninety-second hard
backstop is measured from the send (#1978): past it the answer can only be
missing, however live the reference stream looks.
================
*/
test("a movement receipt behind scene references still trips the ninety-second backstop", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	world.command( { kind: "move", destination: { ...bootstrap.localPlayerEntry.startProfile, x: 100 } }, 4 );
	world.step( 5 );
	const references = Buffer.from( JSON.stringify( { version: 1, items: [] } ) );
	for ( let at = 5000; at <= 89000; at += 4000 ) {
		sockets[0].receive( 14, references );
		world.step( at );
		assert.equal( world.status().phase, "world", `references still arriving at ${at}` );
	}
	assert.equal( incidents.length, 0 );
	sockets[0].receive( 14, references );
	world.step( 93000 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents[0].code, "movement_receipt_timeout" );
	assert.match( incidents[0].message, /gameplay silence 0 ms/ );
});

/*
================
an answer behind endless scene references still has a limit

Each frame restarts the answer's flat wait, so without a limit a stream that
never stops would hold a lost answer open forever. Movement has its ninety
second backstop; the answers take the same bound from the first frame.
================
*/
test("an answer behind endless scene references still reaches its limit", async t => {
	const { world, sockets, incidents } = await lostAnswerWorld( t );
	world.command( { kind: "inventory-move", source: 13, destination: 14, quantity: 1 } );
	const references = Buffer.from( JSON.stringify( { version: 1, items: [] } ) );
	let at = 9000;
	while ( at < 90000 ) {
		sockets[0].receive( 14, references );
		world.step( at );
		assert.equal( world.status().phase, "world", `inside the limit at ${at}` );
		at += 4000;
	}
	while ( at < 120000 && world.status().phase === "world" ) {
		sockets[0].receive( 14, references );
		world.step( at );
		at += 4000;
	}
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( incidents[0].code, "inventory_transaction_timeout" );
	assert.match( incidents[0].message, /held=1 firstHoldAgeMs=92000/ );
});

/*
================
wtRecord

One WebTransport wire record: [u32 byte count][u16 opcode][payload].
================
*/
function wtRecord( opcode, payload ) {
	const framed = new Uint8Array( payload.byteLength + 2 );
	new DataView( framed.buffer ).setUint16( 0, opcode, true );
	framed.set( payload, 2 );
	const record = new Uint8Array( framed.byteLength + 4 );
	new DataView( record.buffer ).setUint32( 0, framed.byteLength, true );
	record.set( framed, 4 );
	return record;
}

/*
================
wtHarness

A WebTransport stand-in whose inbound bytes the test pushes one stream
chunk at a time; the certificate fetch answers "no pin document", so the
attempt proceeds unpinned, as it does against a public certificate.
================
*/
function wtHarness( t ) {
	const transports = [];
	/*
	================
	Transport
	================
	*/
	class Transport {
		ready = Promise.resolve();
		closed = new Promise( () => {} );
		sent = [];
		queued = [];
		waiting = null;
		constructor() {
			transports.push( this );
		}
		/*
		================
		createBidirectionalStream
		================
		*/
		createBidirectionalStream() {
			return {
				writable: {
					getWriter: () => ({
						write: bytes => {
							this.sent.push( bytes.slice() );
							return Promise.resolve();
						},
						close: () => Promise.resolve()
					})
				},
				readable: {
					getReader: () => ({
						read: () =>
							this.queued.length ?
								Promise.resolve( { done: false, value: this.queued.shift() } ) :
								new Promise( resolve => {
									this.waiting = resolve;
								} ),
						cancel: () => Promise.resolve()
					})
				}
			};
		}
		/*
		================
		push
		================
		*/
		push( bytes ) {
			if ( this.waiting ) {
				const wake = this.waiting;
				this.waiting = null;
				wake( { done: false, value: bytes } );
			} else this.queued.push( bytes );
		}
		/*
		================
		close
		================
		*/
		close() {}
	}
	const transportGlobal = Object.getOwnPropertyDescriptor( globalThis, "WebTransport" );
	Object.defineProperty( globalThis, "WebTransport", { value: Transport, configurable: true } );
	const fetchGlobal = Object.getOwnPropertyDescriptor( globalThis, "fetch" );
	Object.defineProperty( globalThis, "fetch", {
		value: async () => ({ ok: false }),
		configurable: true,
		writable: true
	} );
	t.after( () => {
		if ( transportGlobal ) Object.defineProperty( globalThis, "WebTransport", transportGlobal );
		else Reflect.deleteProperty( globalThis, "WebTransport" );
		if ( fetchGlobal ) Object.defineProperty( globalThis, "fetch", fetchGlobal );
		else Reflect.deleteProperty( globalThis, "fetch" );
	} );
	return transports;
}

/*
================
a slow-streaming EnterWorld record holds the entry open

The EnterWorld answer is one record of about a megabyte (0x0007): a
link that delivers it in chunks over more than the 10 s entry window
is streaming, not stalled, so the entry may not demand a finished frame
before the deadline is allowed to fire (#2311).
================
*/
test("a slow-streaming EnterWorld record holds the entry open", async t => {
	const transports = wtHarness( t ), sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.experimental( { webTransport: true } );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	await settle();
	assert.equal( transports.length, 1, "entry starts on WebTransport" );
	assert.equal( sockets.length, 0, "no socket while QUIC is unproven" );
	const transport = transports[0];
	transport.push( wtRecord( 2, welcome() ) );
	await settle();
	world.step( 2 );
	await settle();
	world.step( 3 );
	await settle();
	assert.equal( world.status().phase, "entering-world" );
	// The answer in thirds, the last third riding with the entry rows:
	// twelve seconds of delivery against a ten-second window.
	const answer = wtRecord( 7, entered() );
	const third = Math.ceil( answer.byteLength / 3 );
	transport.push( answer.subarray( 0, third ) );
	await settle();
	world.step( 4000 );
	assert.equal( world.status().phase, "entering-world", "first third: still entering, not rejected" );
	transport.push( answer.subarray( third, third * 2 ) );
	await settle();
	world.step( 9000 );
	assert.equal( world.status().phase, "entering-world", "second third: the deadline slid on bytes" );
	// Past the armed deadline with the record still incomplete: only the
	// bytes already streamed can be keeping this entry alive.
	world.step( 10050 );
	assert.equal( world.status().phase, "entering-world", "past the deadline on bytes alone" );
	const tail = rows.reduce(
		( chunks, row ) => [ ...chunks, wtRecord( row.opcode, row.payload ) ],
		[ answer.subarray( third * 2 ) ]
	);
	const joined = new Uint8Array( tail.reduce( ( total, chunk ) => total + chunk.byteLength, 0 ) );
	tail.reduce( ( offset, chunk ) => {
		joined.set( chunk, offset );
		return offset + chunk.byteLength;
	}, 0 );
	transport.push( joined );
	await settle();
	world.step( 12000 );
	let batch;
	while ( (batch = world.take()) ) world.ack( batch.sequence );
	world.step( 12001 );
	world.ready();
	assert.equal( world.status().phase, "world" );
	assert.equal( world.status().error, undefined );
	assert.equal( transports.length, 1, "the entry never started over" );
	assert.equal( sockets.length, 0, "no socket fallback was needed" );
	world.dispose();
});

/*
================
a silent socket still times out

Byte liveness must not keep a dead wire alive: with the EnterWorld
answer never arriving at all, the entry deadline still fires on the
socket exactly as before (#2311) - at the answer wait's own bound
(#2867), not instantly and not never.
================
*/
test("a silent socket still times out", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	await settle();
	assert.equal( world.status().phase, "entering-world" );
	world.step( 59999 );
	assert.equal( world.status().phase, "entering-world", "inside the window" );
	world.step( 60010 );
	assert.equal( world.status().phase, "reconnecting", "silence still fails the entry" );
	world.dispose();
});

/*
================
a timed-out entry records the bytes and stage it died with

The world_entry_rejected incident names what the wire had done by
the failure (#2311 item 4): a report that shows bytes arriving
exonerates the server, and one that shows none convicts the link.
The counts are the failed attempt's own: the network counters are
lifetime, so a retry the server never answered must still show a
silent wire, and the next attempt starts with no evidence at all.
================
*/
test("a timed-out entry records the bytes and stage it died with", async t => {
	const sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	const socket = sockets[0];
	socket.onopen();
	socket.receive( 2, welcome() );
	world.step( 2 );
	await settle();
	world.step( 3 );
	await settle();
	assert.equal( world.status().phase, "entering-world" );
	assert.equal( world.status().entryFailure, undefined, "no failure is recorded while the entry lives" );
	world.step( 60010 );
	assert.equal( world.status().error, "World connection timed out" );
	const evidence = world.status().entryFailure;
	assert.equal( evidence?.stage, "entering-world" );
	assert.equal( evidence?.framesReceived, 1, "only the WELCOME had landed" );
	assert.ok( (evidence?.bytesReceived ?? 0) > 0, "the WELCOME's bytes are counted" );
	// The scheduled retry receives nothing at all. The network counters
	// are lifetime, so without the per-attempt baseline this attempt
	// would inherit the first WELCOME and report a streaming wire for a
	// server that never answered.
	assert.equal( world.status().phase, "reconnecting" );
	world.step( 60300 );
	await settle();
	world.step( 60301 );
	await settle();
	assert.equal( world.status().phase, "connecting", "the retry is under way" );
	assert.equal( sockets.length, 2, "the retry opened its own socket" );
	world.step( 71000 );
	assert.equal( world.status().error, "World connection timed out" );
	const silent = world.status().entryFailure;
	assert.equal( silent?.stage, "connecting" );
	assert.equal( silent?.framesReceived, 0, "nothing arrived on the retry" );
	assert.equal( silent?.bytesReceived, 0, "nothing arrived on the retry" );
	// The next attempt starts clean, and a world that binds keeps no
	// failure evidence.
	world.step( 71600 );
	await settle();
	assert.equal( world.status().entryFailure, undefined, "a fresh attempt carries no evidence" );
	world.step( 71601 );
	await settle();
	const third = sockets[2];
	third.onopen();
	third.receive( 2, welcome() );
	world.step( 71602 );
	await settle();
	world.step( 71603 );
	await settle();
	third.receive( 7, entered() );
	for ( const row of rows ) third.receive( row.opcode, row.payload );
	world.step( 71604 );
	const batch = world.take();
	world.ack( batch.sequence );
	world.step( 71605 );
	assert.equal( world.status().phase, "world" );
	assert.equal( world.status().entryFailure, undefined, "a bound world carries no failure evidence" );
	world.dispose();
});

/*
================
a record that stops streaming still times out

Bytes buy time only while they keep coming: one third of the answer
and then silence leaves the deadline nothing to slide on (#2311).
================
*/
test("a record that stops streaming still times out", async t => {
	const transports = wtHarness( t ), sockets = socketHarness( t );
	const world = createWorldSession( async () => "ticket", undefined, ignoreIncident );
	world.experimental( { webTransport: true } );
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	await settle();
	const transport = transports[0];
	transport.push( wtRecord( 2, welcome() ) );
	await settle();
	world.step( 2 );
	await settle();
	world.step( 3 );
	await settle();
	const answer = wtRecord( 7, entered() );
	transport.push( answer.subarray( 0, Math.ceil( answer.byteLength / 3 ) ) );
	await settle();
	world.step( 4000 );
	assert.equal( world.status().phase, "entering-world", "the third bought its window" );
	world.step( 63999 );
	assert.equal( world.status().phase, "entering-world", "window from the last byte still open" );
	world.step( 64010 );
	assert.equal( world.status().phase, "reconnecting", "silence after the bytes still fails" );
	assert.equal( sockets.length, 0, "the retry has not run yet" );
	world.dispose();
});

test("a lost fresh ticket backs off, redacts the browser error and opens one transport", async t => {
	const sockets = socketHarness( t );
	let attempts = 0;
	const world = createWorldSession(
		async () => {
			if ( ++attempts === 1 ) throw new TypeError( "fetch failed: private URL" );
			return "ticket";
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	assert.equal( world.status().phase, "reconnecting" );
	assert.equal( world.status().error, "Transport connection failed" );
	assert.equal( sockets.length, 0 );
	world.step( 251 );
	await settle();
	world.step( 252 );
	assert.equal( sockets.length, 1 );
	assert.equal( attempts, 2 );
});

/*
================
expiredTicket

A session whose first transport the server refuses at HELLO: an expired
admission ticket (BYE 8, ByeReasonUnauthorized), before any WELCOME.
================
*/
async function expiredTicket( t ) {
	const sockets = socketHarness( t ), mints = [];
	const world = createWorldSession(
		async kind => {
			mints.push( kind );
			return "ticket";
		},
		undefined,
		ignoreIncident
	);
	t.after( () => world.dispose() );
	world.enter( "fixture", "shard", "http://localhost:9000" );
	await settle();
	world.step( 1 );
	sockets[0].onopen();
	sockets[0].receive( 5, Uint8Array.of( 8 ) );
	world.step( 2 );
	return { world, sockets, mints };
}

test("a fresh entry whose ticket expired before the server read it mints another and enters", async t => {
	const { world, sockets, mints } = await expiredTicket( t );
	assert.equal( world.status().phase, "reconnecting" );
	world.step( 252 );
	await settle();
	world.step( 253 );
	assert.equal( sockets.length, 2, "a second transport opened" );
	sockets[1].onopen();
	sockets[1].receive( 2, welcome() );
	world.step( 254 );
	await settle();
	world.step( 255 );
	assert.deepEqual( mints, [ "transport", "transport", "enterworld" ] );
});

test("an account put out after the WELCOME is not entered again", async t => {
	const { world, sockets, mints } = await expiredTicket( t );
	world.step( 252 );
	await settle();
	world.step( 253 );
	sockets[1].onopen();
	sockets[1].receive( 2, welcome() );
	world.step( 254 );
	sockets[1].receive( 5, Uint8Array.of( 8 ) );
	world.step( 255 );
	assert.equal( world.status().phase, "disconnected" );
	world.step( 60000 );
	await settle();
	assert.equal( sockets.length, 2 );
	assert.equal( mints.filter( kind => kind === "transport" ).length, 2 );
});
