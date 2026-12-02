/*
===========================================================================

bmsSections.test.mjs - where a mesh's sections start, native and later

A synthetic JMXVBMS 0110 skinned mesh, once with native offsets and once
with the later writer's offsets that leave a constant out after the skin
section; both readers must find the same triangles.

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { readBmsSectionOffsets } from "../../build/shared/bmsSections.mjs";
import { parseSkinnedBms } from "../../build/char/formats.mjs";

const VERTEX_BYTES = 44;

/*
================
counted
================
*/
function counted( text ) {
	const bytes = Buffer.alloc( 4 + text.length );
	bytes.writeUInt32LE( text.length, 0 );
	bytes.write( text, 4, "latin1" );
	return bytes;
}

/*
================
u32
================
*/
function u32( value ) {
	const bytes = Buffer.alloc( 4 );
	bytes.writeUInt32LE( value, 0 );
	return bytes;
}

/*
================
skinnedMesh

One triangle skinned to one bone. shortBy is how many bytes the header's
offsets from the triangle section on fall short (0 = native).
================
*/
function skinnedMesh( shortBy ) {
	const meta = Buffer.concat( [ Buffer.alloc( 12 ), counted( "mesh" ), counted( "mtrl" ), u32( 0 ) ] );
	const vertices = Buffer.concat( [ u32( 3 ), Buffer.alloc( 3 * VERTEX_BYTES ) ] );
	// One bone, then six bytes per vertex (bone 0 at full weight).
	const skin = Buffer.concat( [ u32( 1 ), counted( "Group" ), Buffer.alloc( 3 * 6 ) ] );
	const triangles = Buffer.concat( [ u32( 1 ), Buffer.from( [ 0, 0, 1, 0, 2, 0 ] ) ] );
	const empty = u32( 0 );
	const bounds = Buffer.alloc( 24 );
	const header = 12 + 12 * 4;
	const at = [];
	let offset = header + meta.length;
	for ( const section of [ vertices, skin, triangles, empty, empty, bounds ] ) {
		at.push( offset );
		offset += section.length;
	}
	const offsets = [ at[0], at[1], at[2], at[3], at[4], at[5], 0, 0, 0, 0, 0, 0 ]
		.map( ( value, index ) => index >= 2 && value ? value - shortBy : value );
	const head = Buffer.alloc( header );
	head.write( "JMXVBMS 0110", 0, "latin1" );
	offsets.forEach( ( value, index ) => head.writeUInt32LE( value, 12 + index * 4 ) );
	return Buffer.concat( [ head, meta, vertices, skin, triangles, empty, empty, bounds ] );
}

test("a native mesh keeps its header offsets", () => {
	const mesh = skinnedMesh( 0 );
	const header = [];
	for ( let index = 0; index < 12; index += 1 ) header.push( mesh.readUInt32LE( 12 + index * 4 ) );
	assert.deepEqual( readBmsSectionOffsets( mesh ), header );
});

test("a later mesh whose offsets fall short after the skin reads the same triangles", () => {
	const native = parseSkinnedBms( skinnedMesh( 0 ) );
	const later = parseSkinnedBms( skinnedMesh( 9 ) );
	assert.equal( later.triangleCount, 1 );
	assert.deepEqual( [ ...later.indices ], [ ...native.indices ] );
	assert.deepEqual( later.boneNames, [ "Group" ] );
});

test("offsets that disagree with the skin section in any other way are refused", () => {
	const mesh = skinnedMesh( 0 );
	// Point the triangle section past where the skin section ends.
	mesh.writeUInt32LE( mesh.readUInt32LE( 12 + 2 * 4 ) + 1, 12 + 2 * 4 );
	assert.throws( () => readBmsSectionOffsets( mesh, "bad.bms" ), /disagree/ );
});
