/*
===========================================================================

bmsIndexSection.test.mjs - a BMS whose pointer table misses its index section

Builds a minimal skinned BMS (one triangle, one bone) and parses it with
its pointer table right, with the table 16 bytes short from ptr[2] on (as
two archive tops ship it), and with an index section that fits nowhere.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { parseSkinnedBms } from "../../build/char/formats.mjs";

const VERTEX_STRIDE = 44;
const TABLE_SHIFT = 16;

/*
================
bms

A one-triangle mesh; shift moves ptr[2] and every later pointer back.
================
*/
function bms( { shift = 0, triangles = 1 } = {} ) {
	const name = ( text ) => {
		const b = Buffer.alloc( 4 + text.length );
		b.writeUInt32LE( text.length );
		b.write( text, 4, "latin1" );
		return b;
	};
	const head = Buffer.alloc( 0x3c + 12 );
	head.write( "JMXVBMS 0110", 0, "latin1" );
	const meta = Buffer.concat( [ head, name( "m" ), name( "m" ), Buffer.alloc( 4 ) ] );
	const vertices = Buffer.alloc( 4 + 3 * VERTEX_STRIDE );
	vertices.writeUInt32LE( 3 );
	const skin = Buffer.concat( [ Buffer.from( [ 1, 0, 0, 0 ] ), name( "Bip01" ), Buffer.alloc( 3 * 6, 0 ) ] );
	for ( let i = 0; i < 3; i += 1 ) skin.writeUInt8( 0xff, 4 + 9 + i * 6 + 3 );
	const indices = Buffer.alloc( 4 + 3 * 2 );
	indices.writeUInt32LE( triangles );
	[ 0, 1, 2 ].forEach( ( v, i ) => indices.writeUInt16LE( v, 4 + i * 2 ) );
	const tail = Buffer.alloc( 8 );
	const file = Buffer.concat( [ meta, vertices, skin, indices, tail ] );
	const vOff = meta.length, sOff = vOff + vertices.length, iOff = sOff + skin.length;
	const ptr = [ vOff, sOff, iOff - shift, iOff + indices.length - shift ];
	ptr.forEach( ( offset, i ) => file.writeUInt32LE( offset, 0x0c + i * 4 ) );
	return file;
}

test("a right pointer table reads its triangle", () => {
	const mesh = parseSkinnedBms( bms() );
	assert.equal( mesh.triangleCount, 1 );
	assert.deepEqual( [ ...mesh.indices ], [ 0, 1, 2 ] );
});

test("a table short from ptr[2] on reads the section where the skin ends", () => {
	const mesh = parseSkinnedBms( bms( { shift: TABLE_SHIFT } ) );
	assert.equal( mesh.triangleCount, 1 );
	assert.deepEqual( [ ...mesh.indices ], [ 0, 1, 2 ] );
});

test("an index section that fits nowhere names the file", () => {
	assert.throws( () => parseSkinnedBms( bms( { triangles: 9 } ), "broken.bms" ), /broken\.bms: BMS index section/ );
});
