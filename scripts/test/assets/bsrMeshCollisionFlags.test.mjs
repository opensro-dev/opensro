/*
===========================================================================

bsrMeshCollisionFlags.test.mjs - the character BSR parser honours the mesh flag

BSR header dword +0x2C bit 0 makes every render-mesh path carry a
camera-collision dword (client CResObject_LoadFromArchive A4FF00 ->
CPrimMesh_ReadSegmentCollisionFlag A7CAB0). parseCharacterBsr read that dword
as the next path's length and threw on res/nature/common/tree/tre_frie01.bsr,
so the swaying tree never became an animated world object (#5370).

Synthetic resources only; no client data needed.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCharacterBsr } from "../../build/char/formats.mjs";

const BSR_SIGNATURE = "JMXVRES 0109";
const HEADER_OFFSET = 0x0c; // 13 section dwords start here
const NAME_OFFSET = 0x44; // counted resource name
const MESH_SLOT = 1;
const SKELETON_SLOT = 2;
const ANIMATION_SLOT = 3;
const MESH_FLAGS_SLOT = 8; // file +0x2C
const MESH_COLLISION_FLAG = 1;

const MESHES = [ "prim\\mesh\\nature\\tree_body.bms", "prim\\mesh\\nature\\tree_leaf.bms" ];
const SKELETON = "prim\\skel\\nature\\tree.bsk";
const CLIP = "prim\\ani\\nature\\tree.ban";

/*
================
u32
================
*/
function u32( value ) {
	const out = Buffer.alloc( 4 );
	out.writeUInt32LE( value );
	return out;
}

/*
================
counted
================
*/
function counted( text ) {
	return Buffer.concat( [ u32( text.length ), Buffer.from( text, "latin1" ) ] );
}

/*
================
syntheticBsr

A minimal JMXVRES 0109 with a mesh list, one skeleton and one clip. With
collisionFlags, each mesh path is followed by its collision dword, as the
retail tree's is.
================
*/
function syntheticBsr( collisionFlags ) {
	const head = Buffer.alloc( NAME_OFFSET );
	head.write( BSR_SIGNATURE, 0, "latin1" );
	const name = counted( "tree" );
	const meshes = Buffer.concat( [
		u32( MESHES.length ),
		...MESHES.flatMap( ( path, index ) => collisionFlags ? [ counted( path ), u32( index ) ] : [ counted( path ) ] )
	] );
	const skeleton = Buffer.concat( [ u32( 1 ), counted( SKELETON ), counted( "" ) ] );
	const animation = Buffer.concat( [ u32( 0 ), u32( 0 ), u32( 1 ), counted( CLIP ) ] );

	const meshOffset = NAME_OFFSET + name.length;
	const skeletonOffset = meshOffset + meshes.length;
	const animationOffset = skeletonOffset + skeleton.length;
	head.writeUInt32LE( meshOffset, HEADER_OFFSET + MESH_SLOT * 4 );
	head.writeUInt32LE( skeletonOffset, HEADER_OFFSET + SKELETON_SLOT * 4 );
	head.writeUInt32LE( animationOffset, HEADER_OFFSET + ANIMATION_SLOT * 4 );
	head.writeUInt32LE( collisionFlags ? MESH_COLLISION_FLAG : 0, HEADER_OFFSET + MESH_FLAGS_SLOT * 4 );
	return Buffer.concat( [ head, name, meshes, skeleton, animation ] );
}

test("a flagged BSR skips the collision dword after each mesh path", () => {
	const bsr = parseCharacterBsr( syntheticBsr( true ), "flagged.bsr" );
	assert.deepEqual( bsr.meshPaths, MESHES );
	assert.equal( bsr.skeletonPath, SKELETON );
	assert.deepEqual( bsr.animationPaths, [ CLIP ] );
});

test("an unflagged BSR reads the mesh paths back to back", () => {
	const bsr = parseCharacterBsr( syntheticBsr( false ), "plain.bsr" );
	assert.deepEqual( bsr.meshPaths, MESHES );
	assert.equal( bsr.skeletonPath, SKELETON );
	assert.deepEqual( bsr.animationPaths, [ CLIP ] );
});
