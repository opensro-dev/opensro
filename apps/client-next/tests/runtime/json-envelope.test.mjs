/*
===========================================================================

json-envelope.test.mjs - tests for json-envelope.ts and its two decoders

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

The damaged payloads copy prod incident 264354's shape (2026-12-07): a
movement receipt whose valid JSON prefix ended mid-object and whose tail
was the following frame's wire bytes. The server only emits well-formed
JSON envelopes, so bytes like those are damage in delivery: marked
DAMAGED_FRAME, never a contract refusal.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { decodeJsonEnvelope, isDamagedFrame } = await import(
	sourceFileUrl( "src/engine/foundation/gameplay/json-envelope.ts" ).href
);
const { DAMAGED_FRAME } = await import( sourceFileUrl( "src/engine/contracts/network.ts" ).href );
const { decodeMovementReceipt } = await import(
	sourceFileUrl( "src/engine/foundation/gameplay/movement-wire.ts" ).href
);
const { commerceJson, commerceReferences } = await import(
	sourceFileUrl( "src/engine/foundation/gameplay/commerce.ts" ).href
);

const encode = value => new TextEncoder().encode( JSON.stringify( value ) );
// A valid envelope's first bytes, then the next frame's wire bytes where
// the rest of the JSON belongs.
function damaged( value ) {
	const bytes = encode( value );
	return Uint8Array.from( [
		...bytes.subarray( 0, 16 ),
		0x82,
		0x3f,
		0xc1,
		0x3f,
		6,
		0,
		...new TextEncoder().encode( "BeastMode" )
	] );
}

test("a JSON envelope decodes to its value", () => {
	assert.deepEqual( decodeJsonEnvelope( encode( { v: 1, items: [ 1, 2 ] } ) ), { v: 1, items: [ 1, 2 ] } );
	assert.equal( isDamagedFrame( new Error( "plain" ) ), false );
	assert.equal( isDamagedFrame( "not an error" ), false );
});

test("bytes that are not the server's JSON are marked damaged, never refused", () => {
	for (
		const payload of [
			damaged( { v: 1, id: 35, gid: 101689 } ),
			new TextEncoder().encode( '{"v":1,"id":' ),
			Uint8Array.of( 0xc1, 0x3f, 0x06, 0x00 )
		]
	) {
		assert.throws( () => decodeJsonEnvelope( payload ), /** @param {Error} error */ error => {
			assert.equal( error.cause, DAMAGED_FRAME );
			assert.equal( isDamagedFrame( error ), true );
			return true;
		} );
	}
});

test("a movement receipt decodes; damage is marked, a wrong envelope is not", () => {
	const receipt = { v: 1, id: 7, gid: 123, accepted: true, serverTimeMs: 6, world: { spawn: null } };
	const decoded = decodeMovementReceipt( encode( receipt ), 123 );
	assert.equal( decoded.id, 7 );
	assert.equal( decoded.gid, 123 );
	assert.throws( () => decodeMovementReceipt( damaged( receipt ), 123 ), error => isDamagedFrame( error ) );
	for ( const wrong of [ { ...receipt, v: 2 }, { ...receipt, id: 1.5 }, { ...receipt, accepted: "yes" } ] ) {
		assert.throws( () => decodeMovementReceipt( encode( wrong ), 123 ), /** @param {Error} error */ error => {
			assert.equal( isDamagedFrame( error ), false );
			assert.match( error.message, /Invalid movement receipt/ );
			return true;
		} );
	}
	assert.throws( () => decodeMovementReceipt( encode( receipt ), 999 ), error => !isDamagedFrame( error ) );
});

test("commerce envelopes mark damage and keep their refusals plain", () => {
	assert.deepEqual( commerceJson( encode( { version: 1, items: [] } ) ), { version: 1, items: [] } );
	assert.throws( () => commerceJson( damaged( { version: 1 } ) ), error => isDamagedFrame( error ) );
	assert.throws( () => commerceJson( encode( { version: 2 } ) ), /** @param {Error} error */ error => {
		assert.equal( isDamagedFrame( error ), false );
		assert.match( error.message, /Unsupported commerce response/ );
		return true;
	} );
	const row = { refObjId: 1, typeFlags: 2, name: "item" };
	assert.equal( commerceReferences( encode( { version: 1, items: [ row ] } ) )[0].refObjId, 1 );
	assert.throws(
		() => commerceReferences( encode( { version: 1, items: [ row, row ] } ) ),
		error => !isDamagedFrame( error )
	);
	assert.throws(
		() => commerceReferences( damaged( { version: 1, items: [ row ] } ) ),
		error => isDamagedFrame( error )
	);
});
