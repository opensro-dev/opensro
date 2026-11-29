/*
===========================================================================

bmsSections.mjs - where a JMXVBMS 0110 mesh's sections really start

Both mesh readers (build/char/formats.mjs parseSkinnedBms, the skinned
path, and build/world/objects/formats.mjs parseJmxBmsStaticMesh) take
their section offsets from here, so a mesh is located one way.

The header holds twelve u32 section offsets. Native meshes are laid out
in order - vertices @[0], skin @[1] (bone count, counted bone names, six
bytes per vertex), triangles @[2], cloth @[3]/[4], bounds @[5], ... - and
every offset is exact. A later writer (v2.355 export: 425 of its meshes)
computed every offset after the skin section short by one constant
(9 to 16 bytes), so its triangles do not start at [2]. Reading the skin
section in order finds where they do start; the triangle list must then
end exactly at the shifted [3], and every later offset moves by the same
amount. All 34,560 native meshes read with a shift of zero (scan
2026-11-29), so native meshes are unchanged.

===========================================================================
*/
import { readUInt32Array } from "./jmxBinaryReader.mjs";

const BMS_HEADER_OFFSET = 0x0c;
const BMS_SECTION_COUNT = 12;
const BMS_SKIN_BYTES_PER_VERTEX = 6;
const BMS_TRIANGLE_BYTES = 6;
// The first offset a later writer's shift applies to: the triangle list.
const BMS_TRIANGLE_SECTION = 2;

/*
================
skinSectionEnd

The byte after the skin section read in order from ptr[1], or null when
the section does not fit the buffer.
================
*/
function skinSectionEnd( buffer, offsets ) {
	if ( offsets[0] + 4 > buffer.length || offsets[1] + 4 > buffer.length ) return null;
	const vertexCount = buffer.readUInt32LE( offsets[0] );
	let at = offsets[1];
	const boneCount = buffer.readUInt32LE( at );
	at += 4;
	for ( let bone = 0; bone < boneCount; bone += 1 ) {
		if ( at + 4 > buffer.length ) return null;
		at += 4 + buffer.readUInt32LE( at );
	}
	return boneCount ? at + vertexCount * BMS_SKIN_BYTES_PER_VERTEX : at;
}

/*
================
readBmsSectionOffsets

The twelve section offsets as the data lays them out. Throws when the
header and the in-order reading disagree in any way other than the later
writer's constant shift.
================
*/
export function readBmsSectionOffsets( buffer, sourcePath = "<bms>" ) {
	const offsets = readUInt32Array( buffer, BMS_HEADER_OFFSET, BMS_SECTION_COUNT, sourcePath );
	const skinEnd = skinSectionEnd( buffer, offsets );
	if ( skinEnd === null || skinEnd === offsets[BMS_TRIANGLE_SECTION] ) return offsets;

	const shift = skinEnd - offsets[BMS_TRIANGLE_SECTION];
	const triangles = skinEnd + 4 <= buffer.length ? buffer.readUInt32LE( skinEnd ) : -1;
	const trianglesEnd = skinEnd + 4 + triangles * BMS_TRIANGLE_BYTES;
	if ( shift < 0 || triangles < 0 || trianglesEnd !== offsets[BMS_TRIANGLE_SECTION + 1] + shift ) {
		throw new Error( `${sourcePath}: BMS section offsets disagree with the skin section (shift ${shift})` );
	}
	return offsets.map( ( offset, index ) => index >= BMS_TRIANGLE_SECTION && offset ? offset + shift : offset );
}
