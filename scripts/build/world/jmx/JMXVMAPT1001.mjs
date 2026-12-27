/*
===========================================================================

JMXVMAPT1001.mjs - the map's terrain lightmap and its embedded texture

Reads a MAPT (JMXVMAPT1001) file: the signature, the native per-tile light
bytes of every block on the axis grid, then an embedded DDS texture record
with its byte length and type.

===========================================================================
*/
import {
	MAP_BLOCKS_PER_AXIS,
	MAPT_NATIVE_LIGHT_BYTES,
	MAPT_SIGNATURE,
	MAPM_TILES_PER_AXIS,
	SIGNATURE_BYTES
} from "../constants.mjs";
import { ensureAvailable, parseDdsMetadata, readSignature } from "./common.mjs";

// The light bytes of one block: a square of tiles on the axis grid.
const TILES_PER_BLOCK = MAPM_TILES_PER_AXIS * MAPM_TILES_PER_AXIS;
// The embedded texture record: a length word and a type word, and the
// smallest record the length allows.
const RECORD_HEADER_BYTES = 8;
const WORD_BYTES = 4;

/*
================
parseJmxMapTerrainTexture

The file's blocks (each with its light bytes and their range) and its
embedded texture metadata. A light section of the wrong length, a record
shorter than its header or a payload past the end is a broken file.
================
*/
export function parseJmxMapTerrainTexture( buffer, sourcePath = "<memory>" ) {
	const signature = readSignature( buffer, MAPT_SIGNATURE, sourcePath );
	const lightBytesEnd = SIGNATURE_BYTES + MAPT_NATIVE_LIGHT_BYTES;
	ensureAvailable( buffer, SIGNATURE_BYTES, MAPT_NATIVE_LIGHT_BYTES, sourcePath );

	let offset = SIGNATURE_BYTES;
	const blocks = [];

	for ( let blockZ = 0; blockZ < MAP_BLOCKS_PER_AXIS; blockZ += 1 ) {
		for ( let blockX = 0; blockX < MAP_BLOCKS_PER_AXIS; blockX += 1 ) {
			const blockOffset = offset;
			const tileLight = [];
			let lightMin = 0xff;
			let lightMax = 0;

			for ( let tileIndex = 0; tileIndex < TILES_PER_BLOCK; tileIndex += 1 ) {
				const light = buffer.readUInt8( offset );
				offset += 1;
				tileLight.push( light );
				lightMin = Math.min( lightMin, light );
				lightMax = Math.max( lightMax, light );
			}

			blocks.push( {
				blockX,
				blockZ,
				byteOffset: blockOffset,
				tileLight,
				lightMin,
				lightMax
			} );
		}
	}

	if ( offset !== lightBytesEnd ) {
		throw new Error(
			`${sourcePath}: consumed ${offset} bytes but expected ${lightBytesEnd} MAPT light bytes`
		);
	}

	ensureAvailable( buffer, offset, RECORD_HEADER_BYTES, sourcePath );
	const embeddedTextureOffset = offset;
	const embeddedTextureByteLength = buffer.readUInt32LE( offset );
	if ( embeddedTextureByteLength < RECORD_HEADER_BYTES ) {
		throw new Error(
			`${sourcePath}: embedded MAPT texture record at ${offset} is smaller than its header`
		);
	}
	offset += WORD_BYTES;
	const embeddedTextureType = buffer.readUInt32LE( offset );
	offset += WORD_BYTES;
	const ddsPayloadOffset = offset;
	const embeddedTexturePayloadByteLength = embeddedTextureByteLength - RECORD_HEADER_BYTES;
	ensureAvailable( buffer, ddsPayloadOffset, embeddedTexturePayloadByteLength, sourcePath );
	const dds = parseDdsMetadata( buffer, ddsPayloadOffset, embeddedTexturePayloadByteLength, sourcePath );
	offset += embeddedTexturePayloadByteLength;

	const parsed = {
		sourcePath,
		signature,
		byteLength: buffer.length,
		consumedBytes: offset,
		trailingByteLength: buffer.length - offset,
		blockGrid: {
			width: MAP_BLOCKS_PER_AXIS,
			height: MAP_BLOCKS_PER_AXIS
		},
		nativeLightByteCount: MAPT_NATIVE_LIGHT_BYTES,
		embeddedTexture: {
			byteOffset: embeddedTextureOffset,
			byteLength: embeddedTextureByteLength,
			textureType: embeddedTextureType,
			payloadOffset: ddsPayloadOffset,
			payloadByteLength: embeddedTexturePayloadByteLength,
			dds
		},
		blocks
	};
	Object.defineProperty( parsed, "embeddedTexturePayload", {
		value: buffer.subarray( ddsPayloadOffset, ddsPayloadOffset + embeddedTexturePayloadByteLength ),
		enumerable: false
	} );

	return parsed;
}
