/*
===========================================================================

bsrMeshSection.mjs - the JMXVRES render-mesh list

One reader for the BSR render-mesh section, shared by the character parser
(char/formats.mjs parseCharacterBsr) and the world-object parser
(world/objects/formats.mjs parseJmxResourceBsr). The section's layout depends
on a header flag, so a second copy that forgets the flag misreads every
flagged resource (#5370).

===========================================================================
*/
import { normalizeAssetPath } from "./assetPaths.mjs";
import { ensureAvailable, readCountedString } from "./jmxBinaryReader.mjs";

// Header dword slot holding the render-mesh section offset (file +0x10).
const BSR_MESH_SECTION_SLOT = 1;
// Header dword slot holding the mesh flags (file +0x2C).
const BSR_MESH_FLAGS_SLOT = 8;
// BSR header dword +0x2C bit 0: render-mesh entries carry a collision dword
// (CResObject_LoadFromArchive A4FF00 -> CPrimMesh_ReadSegmentCollisionFlag A7CAB0).
const BSR_MESH_COLLISION_FLAGS = 1;
// Sanity cap on the mesh count; a larger value is a misread offset.
const MAX_BSR_MESHES = 512;

/*
================
readBsrMeshSection

The render-mesh list: a count, then each counted path. headerOffsets are the
13 dwords from file +0x0C. When the header sets BSR_MESH_COLLISION_FLAGS, each
path is followed by a dword that CPrimMesh_ReadSegmentCollisionFlag (A7CAB0)
stores at +0x1E8: zero excludes the mesh from camera and segment rays
(CPrimGroup_IntersectSegment A40044). Without the flag no dword exists and
every mesh keeps the constructor's default, 1 (CPrimMesh_Constructor A859B0);
cameraCollision is then omitted.
================
*/
export function readBsrMeshSection( buffer, headerOffsets, sourcePath ) {
	let offset = headerOffsets[BSR_MESH_SECTION_SLOT];
	const collisionFlags = (headerOffsets[BSR_MESH_FLAGS_SLOT] & BSR_MESH_COLLISION_FLAGS) !== 0;
	ensureAvailable( buffer, offset, 4, sourcePath );
	const count = buffer.readUInt32LE( offset );
	offset += 4;

	if ( count > MAX_BSR_MESHES ) {
		throw new Error( `${sourcePath}: suspicious BSR mesh count ${count}` );
	}

	const paths = [];
	/** @type {boolean[] | undefined} */
	const cameraCollision = collisionFlags ? [] : undefined;
	for ( let index = 0; index < count; index += 1 ) {
		const item = readCountedString( buffer, offset, sourcePath );
		if ( !isBmsPath( item.value ) ) {
			throw new Error(
				`${sourcePath}: BSR mesh entry ${index} at ${offset} is not a BMS path: ${JSON.stringify( item.value )}`
			);
		}
		paths.push( item.value );
		offset = item.nextOffset;
		if ( cameraCollision ) {
			ensureAvailable( buffer, offset, 4, sourcePath );
			cameraCollision.push( buffer.readUInt32LE( offset ) !== 0 );
			offset += 4;
		}
	}

	return { count, paths, cameraCollision, consumedBytes: offset };
}

/*
================
isBmsPath

A misread offset shows up as a path that is not a .bms file. The folder is
not checked: the client loads whatever path the list names, and two shipped
test avatars (res/avatar_m_nasrun_test.bsr) list prim/*.bms outside
prim/mesh, which the character parser has always read.
================
*/
function isBmsPath( value ) {
	return /\.bms$/i.test( normalizeAssetPath( value ) );
}
