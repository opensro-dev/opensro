/*
===========================================================================

cos-journal.test.mjs - the bug report's record of owned-companion records

Port-only diagnostics (foundation/gameplay/cos-journal.ts): every 0x3158
the client kept or dropped, every 0x3508 removal and every bootstrap clear
leaves a row, and the records held at capture are listed, numbers only.
BR-261216-1532-01A8: a trade horse alive and owned had no record and the
report could not say why.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const journal = await import( "../../src/engine/foundation/gameplay/cos-journal.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

const LOCAL = {
	gid: 1,
	refObjId: 1,
	kind: "local-player",
	regionId: 0x6b4f,
	x: 0,
	y: 0,
	z: 0,
	heading: 0,
	name: "Owner"
};
// A transport reference (band 2) and its 0x3158: gid, ref, hp, mp, an
// empty bag, a live flag (cos-clean.test.mjs's band-2 layout).
const TRANSPORT_REF = 9, TRANSPORT_TID = 0x11c6, TRANSPORT_RECORD_BYTES = 21;

/*
================
record
================
*/
function record( gid, refObjId ) {
	const payload = new Uint8Array( TRANSPORT_RECORD_BYTES ), view = new DataView( payload.buffer );
	view.setUint32( 0, gid, true );
	view.setUint32( 4, refObjId, true );
	view.setUint32( 8, 100, true );
	return { opcode: 0x3158, payload };
}

/*
================
rows
================
*/
function rows( flat, fields ) {
	const out = [];
	for ( let i = 0; i < flat.length; i += fields ) out.push( flat.slice( i, i + fields ) );
	return out;
}

test("the journal keeps the newest rows and the held records keep their identity until they change", () => {
	const owner = journal.createCosJournal();
	for ( let i = 0; i < journal.COS_JOURNAL_ROWS + 3; i++ ) owner.note( i, journal.COS_JOURNAL_CREATED, i, 9, 2 );
	const first = owner.state( [ { gid: 5, refObjId: 9, band: 2 } ] );
	assert.equal( first.cosJournal.length, journal.COS_JOURNAL_ROWS * journal.COS_JOURNAL_FIELDS );
	assert.deepEqual( first.cosJournal.slice( 0, journal.COS_JOURNAL_FIELDS ), [ 3, 1, 3, 9, 2 ] );
	assert.equal( owner.state( [ { gid: 5, refObjId: 9, band: 2 } ] ).cosHeld, first.cosHeld );
	assert.deepEqual( owner.state( [] ).cosHeld, [] );
	assert.deepEqual( journal.cosRecordIdentity( Uint8Array.of( 1, 2 ) ), [ 0, 0 ] );
});

test("gameplay journals kept, dropped and removed records and every bootstrap clear", () => {
	const gameplay = createGameplay( () => {} );
	gameplay.bootstrap(
		{ refObjSnapshot: [ { kind: "cos", refObjId: TRANSPORT_REF, tidWord: TRANSPORT_TID } ] },
		false,
		10
	);
	gameplay.seed( LOCAL );
	gameplay.receive( record( 2, TRANSPORT_REF ), 20 );
	// A record whose reference the client does not hold is dropped, as
	// before; the journal now names it.
	gameplay.receive( record( 3, 77 ), 30 );
	let state = gameplay.take();
	assert.ok( state );
	assert.deepEqual( state.cosHeld, [ 2, TRANSPORT_REF, 2 ] );
	gameplay.receive( { opcode: 0x3508, payload: Uint8Array.of( 2, 0, 0, 0, 1 ) }, 40 );
	state = gameplay.take();
	assert.ok( state );
	assert.deepEqual( rows( state.cosJournal, journal.COS_JOURNAL_FIELDS ), [
		[ 10, journal.COS_JOURNAL_CLEARED, 0, 0, 0 ],
		[ 20, journal.COS_JOURNAL_CREATED, 2, TRANSPORT_REF, 2 ],
		[ 30, journal.COS_JOURNAL_DROPPED, 3, 77, 0 ],
		[ 40, journal.COS_JOURNAL_REMOVED, 2, TRANSPORT_REF, 2 ]
	] );
	assert.deepEqual( state.cosHeld, [] );
});
