/*
===========================================================================

session-constants.test.mjs - entry answers after the first one (#4421)

The entry answer's constant sections (the reference snapshot and the
magic-option snapshot) ship once per session: a re-entry that stated
the digest it holds answers with refObjSnapshot nulled, and the worker
keeps the installed reference tables and commerce-seed item rows
instead of rebuilding them. Answers of the retired contract word are
refused outright.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createEntities } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/entities.ts"
);

const localPlayerEntry = { modelRef: 1933, startProfile: { regionId: 0x6b4f, x: 1, y: 2, z: 3, angle: 0 } };

const { createWorldInbound } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/world-inbound.ts"
);
const { createAttemptEvidence } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/attempt-evidence.ts"
);
const { createEntryDeadline } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/link-watch.ts"
);
const { createWorldState } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/world-state.ts"
);
const { ENTER_WORLD_RESULT_OPCODE } = await import( "../../src/engine/contracts/opcodes.ts" );
const DIGEST = "c0ffee";
const SUCCESS = 1;
const REFERENCED = 2;
const BLOB_OFFSET = 9;
const LENGTH_OFFSET = 5;

// --- Reject callbacks outside the entry protocol under test. ---
/** @returns {never} */
function unexpected() {
	throw Error( "Unexpected callback while entering the world" );
}

// --- Supply a real entry frame while controlling when its references finish. ---
function pendingEntry( bind ) {
	const state = createWorldState(), failures = [];
	state.phase = "entering-world";
	let pending;
	const dispatch = createWorldInbound( {
		state,
		core: { bootstrap: bind, receive: unexpected },
		departure: { receive: unexpected },
		send: unexpected,
		request: unexpected,
		departed: unexpected,
		referenceLoad: {
			busy: () => false,
			forget: unexpected,
			cancel: unexpected,
			held: () => undefined,
			start: request => {
				pending = request;
			},
			take: () => ({ ...pending, kind: "ready" })
		},
		replay: { recording: () => false, frame: unexpected, begin: unexpected },
		entryDeadline: createEntryDeadline(),
		attemptEvidence: createAttemptEvidence(),
		failed: error => failures.push( error )
	} );
	const wrapper = { v: REFERENCED, bootstrap: { sessionConstants: DIGEST }, references: {} };
	const blob = Buffer.from( JSON.stringify( wrapper ) ), payload = Buffer.alloc( BLOB_OFFSET + blob.length );
	payload[0] = SUCCESS;
	payload.writeUInt32LE( blob.length, LENGTH_OFFSET );
	blob.copy( payload, BLOB_OFFSET );
	dispatch.receive( { opcode: ENTER_WORLD_RESULT_OPCODE, payload } );
	return { state, dispatch, failures };
}

// --- Install a full snapshot for re-entry tests. ---
function bootstrapFull( e ) {
	e.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: [ { refObjId: 3914, tidWord: 0x11c6, kind: "cos", name: "Guardian" } ],
		refItemSnapshot: [ { refObjId: 3810, typeFlags: 0x2ec, codename: "Gold" } ],
		localPlayerEntry
	} );
}

test("a digest-held answer keeps the reference tables and commerce rows", () => {
	const e = createEntities();
	bootstrapFull( e );
	// The commerce seed lands outside the entry answer (opcode 14).
	e.references( [ { refObjId: 7777, typeFlags: 0x8ac, name: "ShopSword" } ] );
	e.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		// The server nulls the constant snapshot when the entry stated
		// the digest this worker already holds.
		refObjSnapshot: null,
		sessionConstants: "54c6f4af",
		refItemSnapshot: [ { refObjId: 3810, typeFlags: 0x2ec, codename: "Gold" } ],
		localPlayerEntry
	} );
	// The held catalogues still answer through the reference lookups:
	// the entry's own item row and the commerce-seed row both resolve.
	assert.deepEqual( e.itemReference( 3810 ), { typeFlags: 0x2ec, name: "Gold" } );
	assert.deepEqual( e.itemReference( 7777 ), { typeFlags: 0x8ac, name: "ShopSword" } );
	// A conflicting type for a held commerce ref is refused, the same
	// rule references() keeps.
	assert.throws(
		() => e.references( [ { refObjId: 7777, typeFlags: 0x2ec, name: "Other" } ] ),
		/Conflicting public item reference/
	);
	// The same type repeated is idempotent, as before.
	e.references( [ { refObjId: 7777, typeFlags: 0x8ac, name: "ShopSword" } ] );
});

test("the retired bootstrap contract word is refused", () => {
	const e = createEntities();
	assert.throws(
		() =>
			e.bootstrap( {
				protocolVersion: 2,
				nativeResult: 1,
				refObjSnapshot: [],
				localPlayerEntry
			} ),
		/Invalid world bootstrap/
	);
});

test("a malformed constant snapshot is refused on the new contract", () => {
	const e = createEntities();
	assert.throws(
		() =>
			e.bootstrap( {
				protocolVersion: 3,
				nativeResult: 1,
				refObjSnapshot: 42,
				localPlayerEntry
			} ),
		/Invalid world bootstrap/
	);
});

test("a retry during reference download must still request the magic options", () => {
	const { state, dispatch } = pendingEntry( () => {} );
	assert.equal( state.heldConstants, "" );
	dispatch.takeReferences();
	assert.equal( state.heldConstants, DIGEST );
});

test("a rejected world cannot advertise partially installed constants", () => {
	const { state, dispatch, failures } = pendingEntry( () => {
		throw Error( "bad inventory" );
	} );
	dispatch.takeReferences();
	assert.match( failures[0], /bad inventory/ );
	assert.equal( state.heldConstants, "" );
});
