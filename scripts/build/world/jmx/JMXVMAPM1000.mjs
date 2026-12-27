/*
===========================================================================

JMXVMAPM1000.mjs - the map's terrain mesh: heights, textures and water

Reads a MAPM (JMXVMAPM1000) file: the signature and one block per cell of
the axis grid, each with its flag, environment, per-vertex heights, texture
ids and scales, brightness, water settings, tile flags and height range.

===========================================================================
*/
import {
	MAP_BLOCKS_PER_AXIS,
	MAPM_BLOCK_BYTES,
	MAPM_SIGNATURE,
	MAPM_TEXTURE_ATTRIBUTE_SHIFT,
	MAPM_TEXTURE_ID_MASK,
	MAPM_TILES_PER_AXIS,
	MAPM_VERTICES_PER_AXIS,
	SIGNATURE_BYTES
} from "../constants.mjs";
import { cleanFloat, readSignature } from "./common.mjs";

// One block is a square of vertices and a square of tiles.
const VERTICES_PER_BLOCK = MAPM_VERTICES_PER_AXIS * MAPM_VERTICES_PER_AXIS;
const TILES_PER_BLOCK = MAPM_TILES_PER_AXIS * MAPM_TILES_PER_AXIS;
// The block's field widths in bytes.
const UINT32_BYTES = 4;
const UINT16_BYTES = 2;
const UINT8_BYTES = 1;
const RESERVED_BYTES = 20;

/*
================
parseJmxMapTerrain

The file's blocks: each block's heights, texture data, water settings and
height range, in file order. A file whose length is not the grid's, or a
block that overruns it, is a broken file.
================
*/
export function parseJmxMapTerrain( buffer, sourcePath = "<memory>" ) {
	const signature = readSignature( buffer, MAPM_SIGNATURE, sourcePath );
	const expectedLength = SIGNATURE_BYTES + MAP_BLOCKS_PER_AXIS * MAP_BLOCKS_PER_AXIS * MAPM_BLOCK_BYTES;

	if ( buffer.length !== expectedLength ) {
		throw new Error(
			`${sourcePath}: expected ${expectedLength} bytes for ${MAPM_SIGNATURE}, got ${buffer.length}`
		);
	}

	let offset = SIGNATURE_BYTES;
	const blocks = [];

	for ( let blockZ = 0; blockZ < MAP_BLOCKS_PER_AXIS; blockZ += 1 ) {
		for ( let blockX = 0; blockX < MAP_BLOCKS_PER_AXIS; blockX += 1 ) {
			const blockOffset = offset;
			const flag = buffer.readUInt32LE( offset );
			offset += UINT32_BYTES;
			const environmentId = buffer.readUInt16LE( offset );
			offset += UINT16_BYTES;

			const heights = [];
			const textureData = [];
			const textureIds = [];
			const textureScales = [];
			const brightness = [];

			for ( let vertexIndex = 0; vertexIndex < VERTICES_PER_BLOCK; vertexIndex += 1 ) {
				heights.push( cleanFloat( buffer.readFloatLE( offset ) ) );
				offset += UINT32_BYTES;

				const textureValue = buffer.readUInt16LE( offset );
				offset += UINT16_BYTES;
				textureData.push( textureValue );
				textureIds.push( textureValue & MAPM_TEXTURE_ID_MASK );
				textureScales.push( textureValue >>> MAPM_TEXTURE_ATTRIBUTE_SHIFT );

				brightness.push( buffer.readUInt8( offset ) );
				offset += UINT8_BYTES;
			}

			const waterType = buffer.readInt8( offset );
			offset += UINT8_BYTES;
			const waterWaveType = buffer.readUInt8( offset );
			offset += UINT8_BYTES;
			const waterHeight = cleanFloat( buffer.readFloatLE( offset ) );
			offset += UINT32_BYTES;

			const tileFlags = [];
			for ( let tileIndex = 0; tileIndex < TILES_PER_BLOCK; tileIndex += 1 ) {
				tileFlags.push( buffer.readUInt16LE( offset ) );
				offset += UINT16_BYTES;
			}

			const heightMax = cleanFloat( buffer.readFloatLE( offset ) );
			offset += UINT32_BYTES;
			const heightMin = cleanFloat( buffer.readFloatLE( offset ) );
			offset += UINT32_BYTES;
			const reservedHex = buffer.subarray( offset, offset + RESERVED_BYTES ).toString( "hex" );
			offset += RESERVED_BYTES;

			blocks.push( {
				blockX,
				blockZ,
				byteOffset: blockOffset,
				flag,
				environmentId,
				heights,
				textureData,
				textureIds,
				textureScales,
				brightness,
				water: {
					type: waterType,
					waveType: waterWaveType,
					height: waterHeight
				},
				tileFlags,
				heightMax,
				heightMin,
				reservedHex
			} );
		}
	}

	if ( offset !== buffer.length ) {
		throw new Error( `${sourcePath}: consumed ${offset} bytes but file has ${buffer.length}` );
	}

	return {
		sourcePath,
		signature,
		byteLength: buffer.length,
		consumedBytes: offset,
		blockGrid: {
			width: MAP_BLOCKS_PER_AXIS,
			height: MAP_BLOCKS_PER_AXIS
		},
		blockSizeBytes: MAPM_BLOCK_BYTES,
		blocks
	};
}
