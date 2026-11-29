/*
===========================================================================

formats.mjs - native asset compilation

===========================================================================
*/
import { readMeshCloth } from "../../shared/meshCloth.mjs";
import { readBmsSectionOffsets } from "../../shared/bmsSections.mjs";
import { parseModDataSection } from "../../shared/bsrModifiers.mjs";
import path from "node:path";
import { sha256Hex } from "../../shared/hash.mjs";
import { readCountedString } from "../../shared/jmxBinaryReader.mjs";
import { SIGNATURE_BYTES } from "../constants.mjs";
import { cleanFloat, ensureAvailable, readSignature } from "../jmx/common.mjs";
import { normalizeAssetPath } from "../paths.mjs";

export const BSR_SIGNATURE = "JMXVRES 0109";
export const BMS_SIGNATURE = "JMXVBMS 0110";
// BSR header dword +0x2C bit 0: render-mesh entries carry a collision dword.
const BSR_MESH_COLLISION_FLAGS = 1;
export const BMT_SIGNATURE = "JMXVBMT 0102";
export const BMS_STATIC_VERTEX_BYTES = 44;
export const BMS_STATIC_VERTEX_BYTES_WITH_SECONDARY_UV = 52;

const BMS_VERTEX_FLAG_SECONDARY_UV = 0x400;

const MAX_BSR_MATERIALS = 256;
const MAX_BSR_MESHES = 512;
const MAX_BMS_VERTICES = 1_000_000;
const MAX_BMS_TRIANGLES = 1_000_000;
const MAX_BMT_MATERIALS = 1024;

/*
================
parseJmxResourceBsr
================
*/
export function parseJmxResourceBsr( buffer, sourcePath = "<memory>" ) {
	const signature = readSignature( buffer, BSR_SIGNATURE, sourcePath );
	ensureAvailable( buffer, 0, 0x40, sourcePath );

	const headerOffsets = readUInt32Array( buffer, 0x0c, 13 );
	const metadata = readBsrMetadata( buffer, sourcePath );
	const primaryMeshPath = readOptionalCountedPath( buffer, headerOffsets[7], sourcePath );
	const authoredBoxes = readBsrAuthoredBoxes( buffer, headerOffsets[7] );
	const materials = readBsrMaterialSection( buffer, headerOffsets[0], sourcePath );
	// Header dword +0x2C (headerOffsets[8]) bit 0: every render-mesh path is
	// followed by its camera-collision dword (CResObject_LoadFromArchive A4FF00
	// -> CPrimMesh_ReadSegmentCollisionFlag A7CAB0).
	const renderMeshes = readBsrMeshSection(
		buffer,
		headerOffsets[1],
		sourcePath,
		(headerOffsets[8] & BSR_MESH_COLLISION_FLAGS) !== 0
	);
	const meshPaths = uniqueNormalizedPaths( [ primaryMeshPath, ...renderMeshes.paths ].filter( Boolean ) );

	return {
		sourcePath: normalizeAssetPath( sourcePath ),
		signature,
		byteLength: buffer.length,
		headerOffsets,
		metadata,
		modifiers: headerOffsets[6] ? parseModDataSection( buffer, headerOffsets[6] ) : undefined,
		primaryMeshPath: primaryMeshPath ? normalizeAssetPath( primaryMeshPath ) : null,
		// CResObject_LoadFromArchive (client A4FF00): box1 -> +0x280 is the box a
		// compound unions into its aggregate pick box; box2 -> +0x298.
		aggregateBox: authoredBoxes?.box1 ?? null,
		secondaryBox: authoredBoxes?.box2 ?? null,
		materialSection: {
			byteOffset: headerOffsets[0],
			count: materials.count,
			setIds: materials.setIds,
			paths: materials.paths.map( normalizeAssetPath ),
			consumedBytes: materials.consumedBytes
		},
		renderMeshSection: {
			byteOffset: headerOffsets[1],
			count: renderMeshes.count,
			paths: renderMeshes.paths.map( normalizeAssetPath ),
			...(renderMeshes.cameraCollision ? { cameraCollision: renderMeshes.cameraCollision } : {}),
			consumedBytes: renderMeshes.consumedBytes
		},
		meshPaths,
		materialPaths: materials.paths.map( normalizeAssetPath )
	};
}

/*
================
parseJmxBmsStaticMesh
================
*/
export function parseJmxBmsStaticMesh( buffer, sourcePath = "<memory>" ) {
	const signature = readSignature( buffer, BMS_SIGNATURE, sourcePath );
	ensureAvailable( buffer, 0, 0x3c, sourcePath );

	const headerOffsets = readBmsSectionOffsets( buffer, sourcePath );
	const metadata = readBmsMetadata( buffer, sourcePath );
	const vertices = readBmsStaticVertices( buffer, headerOffsets[0], headerOffsets[1], metadata, sourcePath );
	const triangles = readBmsTriangleIndices( buffer, headerOffsets[2], headerOffsets[3], sourcePath );
	// headerOffsets[4] holds the cloth constraints; the 24-byte AABB lives at
	// headerOffsets[5]. Reading at [4] shifts the box by one float and yields invalid boxes
	// (max < min), which broke the native visibility radius (CVisibility_ComputeRadius parity).
	const bounds = readBmsBounds( buffer, headerOffsets[5], sourcePath );
	const nativePayloads = readBmsNativePayloads( buffer, headerOffsets, sourcePath );

	return {
		sourcePath: normalizeAssetPath( sourcePath ),
		signature,
		byteLength: buffer.length,
		headerOffsets,
		metadata,
		vertexLayout: {
			byteStride: vertices.byteStride,
			attributes: vertices.attributes
		},
		cloth: readMeshCloth( buffer, headerOffsets, vertices.vertexCount, false ),
		vertexCount: vertices.vertexCount,
		triangleCount: triangles.triangleCount,
		positions: vertices.positions,
		normals: vertices.normals,
		uvs: vertices.uvs,
		...(vertices.lightmap ? { lightmap: vertices.lightmap } : {}),
		vertexUnknowns: vertices.unknowns,
		indices: triangles.indices,
		bounds,
		...(nativePayloads.length > 0 ? { nativePayloads } : {})
	};
}

// Later clients (v1.696 avatars) set this material flag and append a
// normal-map texture path and one 32-bit word after the render-state tail.
// The v1.150 writer (CPrimMtrl_Serialize @00a62d90 -> 00a62cc0) has no such
// field, and none of the 2374 v1.150 BMTs sets the bit; all 214 v1.696 BMTs
// parse to their exact length with it (scan 2026-11-12, the word always 0).
//
// The v2.355 export also holds sets whose writer raised the flag WITHOUT
// writing the field (25 of 4620 sets, every flagged material in the file;
// 4 sets carry the field). No flag or tail byte tells them apart, and no
// file mixes the two, so the layout is a per-file fact: read the set with
// the field, and only when that reading does not land exactly at the end,
// read it without. A set neither reading consumes exactly is refused.
// Inference (no later reader was available to disassemble); scan
// 2026-11-29, 0 sets where both readings fit.
const BMT_NORMAL_MAP_FLAG = 0x2000;

/*
================
parseJmxBmtMaterialSet

The port renders no normal maps, so a later material's normal-map path is
kept as data only and is not a texture dependency.
================
*/
export function parseJmxBmtMaterialSet( buffer, sourcePath = "<memory>" ) {
	const signature = readSignature( buffer, BMT_SIGNATURE, sourcePath );
	ensureAvailable( buffer, SIGNATURE_BYTES, 4, sourcePath );
	const materialCount = buffer.readUInt32LE( SIGNATURE_BYTES );
	if ( materialCount > MAX_BMT_MATERIALS ) {
		throw new Error( `${sourcePath}: suspicious BMT material count ${materialCount}` );
	}

	let materials;
	try {
		materials = readBmtMaterials( buffer, materialCount, true, sourcePath );
	} catch ( withField ) {
		try {
			materials = readBmtMaterials( buffer, materialCount, false, sourcePath );
		} catch {
			throw withField;
		}
	}

	return {
		sourcePath: normalizeAssetPath( sourcePath ),
		signature,
		byteLength: buffer.length,
		materialCount,
		materials
	};
}

/*
================
readBmtMaterials

One reading of the material list: normalMapField says whether a flagged
material carries the later normal-map field. Throws unless the reading
consumes the buffer exactly.
================
*/
function readBmtMaterials( buffer, materialCount, normalMapField, sourcePath ) {
	let offset = SIGNATURE_BYTES + 4;
	const materials = [];
	for ( let materialIndex = 0; materialIndex < materialCount; materialIndex += 1 ) {
		const byteOffset = offset;
		const name = readCountedString( buffer, offset, sourcePath );
		offset = name.nextOffset;

		const colorGroups = [];
		for ( let groupIndex = 0; groupIndex < 4; groupIndex += 1 ) {
			ensureAvailable( buffer, offset, 16, sourcePath );
			colorGroups.push( [
				cleanFloat( buffer.readFloatLE( offset ) ),
				cleanFloat( buffer.readFloatLE( offset + 4 ) ),
				cleanFloat( buffer.readFloatLE( offset + 8 ) ),
				cleanFloat( buffer.readFloatLE( offset + 12 ) )
			] );
			offset += 16;
		}

		ensureAvailable( buffer, offset, 8, sourcePath );
		// Native CPrimMtrl serializer (CPrimMtrl_Serialize @00a62e94) writes this slot as a FLOAT
		// (struct +0x50, init default 0.5 in CPrimMtrl_Construct): the material alpha reference.
		const field0 = buffer.readUInt32LE( offset );
		const alphaRef = cleanFloat( buffer.readFloatLE( offset ) );
		offset += 4;
		const flags = buffer.readUInt32LE( offset );
		offset += 4;

		const textureName = readCountedString( buffer, offset, sourcePath );
		offset = textureName.nextOffset;

		ensureAvailable( buffer, offset, 7, sourcePath );
		const textureScale = cleanFloat( buffer.readFloatLE( offset ) );
		offset += 4;
		const renderStateTail = [ buffer[offset], buffer[offset + 1], buffer[offset + 2] ];
		offset += 3;

		let normalMap = null;
		if ( normalMapField && (flags & BMT_NORMAL_MAP_FLAG) ) {
			const normalMapName = readCountedString( buffer, offset, sourcePath );
			offset = normalMapName.nextOffset;
			ensureAvailable( buffer, offset, 4, sourcePath );
			normalMap = { textureName: normalizeAssetPath( normalMapName.value ), word: buffer.readUInt32LE( offset ) };
			offset += 4;
		}

		materials.push( {
			materialIndex,
			byteOffset,
			name: name.value,
			colors: {
				ambient: colorGroups[0],
				diffuse: colorGroups[1],
				specular: colorGroups[2],
				emissive: colorGroups[3]
			},
			field0,
			alphaRef,
			flags,
			textureName: normalizeAssetPath( textureName.value ),
			textureScale,
			renderStateTailHex: renderStateTail.map( ( value ) => value.toString( 16 ).padStart( 2, "0" ) ).join( " " ),
			...(normalMap ? { normalMap } : {})
		} );
	}

	if ( offset !== buffer.length ) {
		throw new Error( `${sourcePath}: consumed ${offset} bytes but file has ${buffer.length}` );
	}
	return materials;
}

/*
================
resolveBmtTexturePath
================
*/
export function resolveBmtTexturePath( materialSetPath, textureName ) {
	const normalizedTexture = normalizeAssetPath( textureName );
	if ( !normalizedTexture ) {
		return null;
	}

	if ( normalizedTexture.includes( "/" ) ) {
		return normalizedTexture;
	}

	return normalizeAssetPath(
		path.posix.join( path.posix.dirname( normalizeAssetPath( materialSetPath ) ), normalizedTexture )
	);
}

/*
================
readBsrMetadata
================
*/
function readBsrMetadata( buffer, sourcePath ) {
	ensureAvailable( buffer, 0x40, 8, sourcePath );
	const kind0 = buffer.readUInt16LE( 0x40 );
	const kind1 = buffer.readUInt16LE( 0x42 );
	const name = readCountedString( buffer, 0x44, sourcePath );

	return {
		kind0,
		kind1,
		name: name.value
	};
}

/*
================
readBmsMetadata
================
*/
function readBmsMetadata( buffer, sourcePath ) {
	ensureAvailable( buffer, 0x3c, 12, sourcePath );
	let offset = 0x3c;
	const unknown0 = buffer.readUInt32LE( offset );
	offset += 4;
	const unknown1 = buffer.readUInt32LE( offset );
	offset += 4;
	const unknown2 = buffer.readUInt32LE( offset );
	offset += 4;

	const meshName = readCountedString( buffer, offset, sourcePath );
	offset = meshName.nextOffset;
	const materialName = readCountedString( buffer, offset, sourcePath );
	offset = materialName.nextOffset;

	return {
		unknown0,
		unknown1,
		unknown2,
		meshName: meshName.value,
		materialName: materialName.value,
		consumedBytes: offset
	};
}

// Section @ptr[0]: u32 count, then count x { u32 setId, string bmtPath }.
// The per-entry LEADING u32 is a material-set id, not a section-level field:
// the old {count, unknown0, strings...} read treated entry 1's id as
// "unknown0" (so entry 1 parsed by luck) and then consumed every later
// entry's id as a tiny junk string - the long-standing benign-looking
// "could not load material set '\x00'" bake warnings. Files with 3+ sets
// (chakji/bandit/whitetiger/gyo/waterghost/movoi .bsr, MONSTER-LIVE bake
// wave) walked into string bytes and threw. Geometry verified byte-exact:
// tiger.bsr 2 entries end exactly at ptr[1]=265, chakji.bsr 3 entries
// (base/clone/champ) end exactly at ptr[1]=312.
/*
================
readBsrMaterialSection
================
*/
function readBsrMaterialSection( buffer, offset, sourcePath ) {
	ensureAvailable( buffer, offset, 4, sourcePath );
	const count = buffer.readUInt32LE( offset );
	offset += 4;

	if ( count > MAX_BSR_MATERIALS ) {
		throw new Error( `${sourcePath}: suspicious BSR material count ${count}` );
	}

	const paths = [];
	const setIds = [];
	for ( let index = 0; index < count; index += 1 ) {
		ensureAvailable( buffer, offset, 4, sourcePath );
		setIds.push( buffer.readUInt32LE( offset ) );
		offset += 4;
		const item = readCountedString( buffer, offset, sourcePath );
		paths.push( item.value );
		offset = item.nextOffset;
	}

	return { count, setIds, paths, consumedBytes: offset };
}

/*
================
readBsrMeshSection

The render-mesh list: a count, then each counted path. When the resource
header sets BSR_MESH_COLLISION_FLAGS, each path is followed by a dword that
CPrimMesh_ReadSegmentCollisionFlag (A7CAB0) stores at +0x1E8: zero excludes
the mesh from camera and segment rays (CPrimGroup_IntersectSegment A40044).
Without the flag no dword exists and every mesh keeps the constructor's
default, 1 (CPrimMesh_Constructor A859B0); cameraCollision is then omitted.
================
*/
function readBsrMeshSection( buffer, offset, sourcePath, collisionFlags ) {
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
================
*/
function isBmsPath( value ) {
	return /(?:^|[\\/])prim[\\/]mesh[\\/].+\.bms$/i.test( normalizeAssetPath( value ) );
}

/*
================
readBmsStaticVertices
================
*/
function readBmsStaticVertices( buffer, vertexOffset, nextOffset, metadata, sourcePath ) {
	ensureAvailable( buffer, vertexOffset, 4, sourcePath );
	const vertexCount = buffer.readUInt32LE( vertexOffset );
	if ( vertexCount > MAX_BMS_VERTICES ) {
		throw new Error( `${sourcePath}: suspicious BMS vertex count ${vertexCount}` );
	}

	const layout = selectBmsVertexLayout( metadata );
	const verticesOffset = vertexOffset + 4;
	const vertexEnd = verticesOffset + vertexCount * layout.byteStride;
	ensureAvailable( buffer, verticesOffset, vertexCount * layout.byteStride, sourcePath );
	if ( nextOffset && vertexEnd > nextOffset ) {
		throw new Error(
			`${sourcePath}: BMS vertex section ends at ${vertexEnd}, past next header offset ${nextOffset}`
		);
	}

	const positions = [];
	const normals = [];
	const uvs = [];
	const unknowns = [];
	const secondaryUv = layout.byteStride === BMS_STATIC_VERTEX_BYTES_WITH_SECONDARY_UV;
	const lightmapUvs = [];

	for ( let vertexIndex = 0; vertexIndex < vertexCount; vertexIndex += 1 ) {
		const offset = verticesOffset + vertexIndex * layout.byteStride;
		positions.push(
			cleanFloat( buffer.readFloatLE( offset ) ),
			cleanFloat( buffer.readFloatLE( offset + 4 ) ),
			cleanFloat( buffer.readFloatLE( offset + 8 ) )
		);
		normals.push(
			cleanFloat( buffer.readFloatLE( offset + 12 ) ),
			cleanFloat( buffer.readFloatLE( offset + 16 ) ),
			cleanFloat( buffer.readFloatLE( offset + 20 ) )
		);
		uvs.push( cleanFloat( buffer.readFloatLE( offset + 24 ) ), cleanFloat( buffer.readFloatLE( offset + 28 ) ) );
		if ( secondaryUv ) {
			lightmapUvs.push(
				cleanFloat( buffer.readFloatLE( offset + 32 ) ),
				cleanFloat( buffer.readFloatLE( offset + 36 ) )
			);
		}
		const unknownOffset = offset + layout.unknownOffset;
		unknowns.push(
			buffer.readUInt32LE( unknownOffset ),
			buffer.readUInt32LE( unknownOffset + 4 ),
			buffer.readUInt32LE( unknownOffset + 8 )
		);
	}

	return {
		vertexCount,
		byteStride: layout.byteStride,
		attributes: layout.attributes,
		positions,
		normals,
		uvs,
		unknowns,
		lightmap: secondaryUv ? readBmsLightmap( buffer, vertexEnd, nextOffset, lightmapUvs, sourcePath ) : null
	};
}

/*
================
selectBmsVertexLayout
================
*/
function selectBmsVertexLayout( metadata ) {
	if ( metadata.unknown1 & BMS_VERTEX_FLAG_SECONDARY_UV ) {
		// CRITICAL: China/Jangan BMS meshes use flag 0x400 for a 52-byte static
		// vertex: pos3 + normal3 + uv0 + uv1 + u32x3. The title-sector-only
		// 44-byte assumption desynchronizes after vertex 0 and renders UVs/0xffffffff
		// as positions, producing the large "exploding mesh" sheets in China create.
		return {
			byteStride: BMS_STATIC_VERTEX_BYTES_WITH_SECONDARY_UV,
			unknownOffset: 40,
			attributes: [ "position:f32x3", "normal:f32x3", "uv0:f32x2", "uv1:f32x2", "unknown:u32x3" ]
		};
	}

	return {
		byteStride: BMS_STATIC_VERTEX_BYTES,
		unknownOffset: 32,
		attributes: [ "position:f32x3", "normal:f32x3", "uv:f32x2", "unknown:u32x3" ]
	};
}

/*
================
readBmsLightmap

A 0x400 mesh (52-byte vertex) follows its vertices with a counted lightmap
path (CPrimMesh_ReadBmsBody A85F80 into body +0x13C). CPrimMesh_LoadLightmapTexture
(A7DCC0) loads it as a type-4 texture, whose resource prefix is empty, so the
stored path is used as-is. Retail draws such meshes with the NOLIGHT shader
and the lightmap on stage 1 (RenderCompound_DrawMeshesA A5BF90): the second
UV set (vss0.c VS_UV_*_LIGHTMAP, oT1 = v4.zw) addresses it. An empty path
leaves no lightmap.
================
*/
function readBmsLightmap( buffer, offset, nextOffset, uvs, sourcePath ) {
	const item = readCountedString( buffer, offset, sourcePath );
	if ( nextOffset && item.nextOffset > nextOffset ) {
		throw new Error( `${sourcePath}: BMS lightmap path ends at ${item.nextOffset}, past ${nextOffset}` );
	}
	if ( !item.value ) return null;
	return { sourcePath: normalizeAssetPath( item.value ), uvs };
}

/*
================
readBmsTriangleIndices
================
*/
function readBmsTriangleIndices( buffer, indexOffset, nextOffset, sourcePath ) {
	ensureAvailable( buffer, indexOffset, 4, sourcePath );
	const triangleCount = buffer.readUInt32LE( indexOffset );
	if ( triangleCount > MAX_BMS_TRIANGLES ) {
		throw new Error( `${sourcePath}: suspicious BMS triangle count ${triangleCount}` );
	}

	const indexCount = triangleCount * 3;
	const indicesOffset = indexOffset + 4;
	const indexEnd = indicesOffset + indexCount * 2;
	ensureAvailable( buffer, indicesOffset, indexCount * 2, sourcePath );
	if ( nextOffset && indexEnd > nextOffset ) {
		throw new Error(
			`${sourcePath}: BMS index section ends at ${indexEnd}, past next header offset ${nextOffset}`
		);
	}

	const indices = [];
	for ( let index = 0; index < indexCount; index += 1 ) {
		indices.push( buffer.readUInt16LE( indicesOffset + index * 2 ) );
	}

	return { triangleCount, indices };
}

/*
================
readBmsBounds
================
*/
function readBmsBounds( buffer, boundsOffset, sourcePath ) {
	if ( !boundsOffset || boundsOffset + 24 > buffer.length ) {
		return null;
	}

	ensureAvailable( buffer, boundsOffset, 24, sourcePath );
	return {
		min: [
			cleanFloat( buffer.readFloatLE( boundsOffset ) ),
			cleanFloat( buffer.readFloatLE( boundsOffset + 4 ) ),
			cleanFloat( buffer.readFloatLE( boundsOffset + 8 ) )
		],
		max: [
			cleanFloat( buffer.readFloatLE( boundsOffset + 12 ) ),
			cleanFloat( buffer.readFloatLE( boundsOffset + 16 ) ),
			cleanFloat( buffer.readFloatLE( boundsOffset + 20 ) )
		]
	};
}

/*
================
readBmsNativePayloads
================
*/
function readBmsNativePayloads( buffer, headerOffsets, sourcePath ) {
	const offset = headerOffsets[7];
	if ( !offset || offset >= buffer.length ) {
		return [];
	}

	ensureAvailable( buffer, offset, buffer.length - offset, sourcePath );
	const raw = buffer.subarray( offset );
	return [
		{
			kind: "bms-offset7-post-payload-tail",
			headerOffsetIndex: 7,
			byteOffset: offset,
			byteLength: raw.length,
			countHint: raw.length >= 4 ? buffer.readUInt32LE( offset ) : null,
			sha256: sha256Hex( raw ),
			rawBase64: raw.toString( "base64" ),
			evidenceSource: "JMXVBMS0110_BMS_static_mesh_layout"
		}
	];
}

// A4FF00 seeks to header offset[7], reads the counted primary-mesh path,
// then two boxes of six floats (min xyz, max xyz).
/*
================
readBsrAuthoredBoxes
================
*/
function readBsrAuthoredBoxes( buffer, offset ) {
	if ( !offset || offset + 4 > buffer.length ) {
		return null;
	}
	const start = offset + 4 + buffer.readUInt32LE( offset );
	if ( start + 48 > buffer.length ) {
		return null;
	}
	const box = at => Array.from( { length: 6 }, ( _, i ) => cleanFloat( buffer.readFloatLE( at + i * 4 ) ) );
	return { box1: box( start ), box2: box( start + 24 ) };
}

/*
================
readOptionalCountedPath
================
*/
function readOptionalCountedPath( buffer, offset, sourcePath ) {
	if ( !offset || offset + 4 > buffer.length ) {
		return null;
	}

	const item = readCountedString( buffer, offset, sourcePath );
	if ( item.nextOffset > buffer.length || !item.value ) {
		return null;
	}

	return item.value;
}

/*
================
readUInt32Array
================
*/
function readUInt32Array( buffer, offset, count ) {
	return Array.from( { length: count }, ( _, index ) => buffer.readUInt32LE( offset + index * 4 ) );
}

/*
================
uniqueNormalizedPaths
================
*/
function uniqueNormalizedPaths( paths ) {
	return [ ...new Set( paths.map( normalizeAssetPath ) ) ];
}
