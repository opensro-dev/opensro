/*
===========================================================================

received-file.test.mjs - a finished buffer is given back at once

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { freeBytes } = await import( "@/engine/foundation/binary/free-bytes" );
const { receivedJson, receivedNativeTexture } = await import( "@/engine/foundation/assets/received-file" );

const NTX_MAGIC = 0x3158544e;
const D3DFMT_BGRA = 21;

/*
================
encoded

@param {string} text
@returns {ArrayBuffer} text as a received file
================
*/
function encoded( text ) {
	return new Uint8Array( new TextEncoder().encode( text ) ).buffer;
}

test("a finished buffer is empty afterwards, whichever whole view names it", () => {
	const buffer = new ArrayBuffer( 8 ), viewed = new Float32Array( 4 );
	freeBytes( buffer );
	freeBytes( viewed );
	assert.equal( buffer.byteLength, 0 );
	assert.equal( viewed.length, 0 );
});

test("a view of a part leaves the buffer to its other readers", () => {
	const whole = new Uint8Array( [ 1, 2, 3, 4 ] );
	freeBytes( whole.subarray( 0, 2 ) );
	assert.deepEqual( [ ...whole ], [ 1, 2, 3, 4 ] );
});

test("a received JSON file is freed, also when it is broken", () => {
	const file = encoded( '{"rows":[1,2]}' ), broken = encoded( "{" );
	assert.deepEqual( receivedJson( file ), { rows: [ 1, 2 ] } );
	assert.throws( () => receivedJson( broken ), SyntaxError );
	assert.equal( file.byteLength, 0 );
	assert.equal( broken.byteLength, 0 );
});

test("a received texture keeps its pixels after its file is freed", () => {
	const words = new Uint32Array( [ NTX_MAGIC, 1, 1, D3DFMT_BGRA, 1, 0x11223344 ] );
	const texture = receivedNativeTexture( words.buffer );
	assert.equal( words.length, 0 );
	assert.deepEqual( [ ...texture.levels[0] ?? [] ], [ 0x44, 0x33, 0x22, 0x11 ] );
});
