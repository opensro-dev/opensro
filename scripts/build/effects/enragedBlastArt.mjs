/*
===========================================================================

enragedBlastArt.mjs - the azure debuff area of the INT Enraged uniques

Port-only, custom (SRO_SERVER_MISSIONS, docs/features/SERVER_MISSIONS.md;
chosen in #6718, 2026-12-23). An Enraged unique's debuff area is the burst
of the Warlock's Vampire Kiss: the native red program for STR, the same one
turned azure for INT. Red is in both the program's diffuse colours and its
textures, so both are recoloured here at build time; no recoloured pixel
lives in the repository. The derived names carry port_, so no reader
mistakes them for retail resources.

===========================================================================
*/
import { NATIVE_IMAGE_SUFFIX, normalizeAssetPath } from "../shared/assetPaths.mjs";
import { NTX_HEADER_BYTES } from "../textures/textureContainers.mjs";
import { mapEffectColours } from "./questMarkerArt.mjs";

// The names enraged-berserk.ts plays.
export const ENRAGED_BLAST_SOURCE = "skill/europe/warlock_blood_touch_b.efp";
export const ENRAGED_BLAST_EFFECT = "skill/europe/port_blood_touch_azure.efp";
const TEXTURE_PREFIX = "port_azure_";

// How much of the red-over-green excess the green keeps: azure, not navy.
const GREEN_SHARE = 0.45;
const CHANNEL_MAX = 255;
// The .texture container's fields (textureContainers.mjs).
const NTX_WIDTH_OFFSET = 4;
const NTX_HEIGHT_OFFSET = 8;
const NTX_FORMAT_OFFSET = 12;
const BGRA_BYTES = 4;
// A DXT3 block: 8 alpha bytes, two RGB565 endpoints, 4 index bytes. Its
// colours are always the four-colour ramp, whatever the endpoints' order.
const DXT3_BLOCK_BYTES = 16;
const DXT3_ENDPOINT_OFFSETS = [ 8, 10 ];
const RGB565_RED_SHIFT = 11;
const RGB565_GREEN_SHIFT = 5;
const MAX_5 = 31;
const MAX_6 = 63;

/*
================
azure

An [r, g, b, ...] colour with its red turned azure; a grey stays grey. The
map is linear, so a DXT ramp may be turned by its two endpoints.
================
*/
export function azure( [r, g, b, ...rest] ) {
	return [
		...[ Math.min( r, g ), g + GREEN_SHARE * (r - g), Math.max( r, b ) ]
			.map( v => Math.max( 0, Math.min( CHANNEL_MAX, Math.round( v ) ) ) ),
		...rest
	];
}

/*
================
azureDXT3

Turn the two RGB565 endpoints in each block. Keep the alpha and indices.
================
*/
function azureDXT3( out ) {
	for ( let block = NTX_HEADER_BYTES; block + DXT3_BLOCK_BYTES <= out.length; block += DXT3_BLOCK_BYTES ) {
		for ( const offset of DXT3_ENDPOINT_OFFSETS ) {
			const word = out.readUInt16LE( block + offset );
			const [r, g, b] = azure( [
				(word >> RGB565_RED_SHIFT) * CHANNEL_MAX / MAX_5,
				(word >> RGB565_GREEN_SHIFT & MAX_6) * CHANNEL_MAX / MAX_6,
				(word & MAX_5) * CHANNEL_MAX / MAX_5
			] );
			out.writeUInt16LE(
				Math.round( r * MAX_5 / CHANNEL_MAX ) << RGB565_RED_SHIFT |
					Math.round( g * MAX_6 / CHANNEL_MAX ) << RGB565_GREEN_SHIFT |
					Math.round( b * MAX_5 / CHANNEL_MAX ),
				block + offset
			);
		}
	}
	return out;
}

/*
================
azureTexture

A copy of a published texture, recoloured; its alpha is untouched.
================
*/
export function azureTexture( texture, name ) {
	const out = Buffer.from( texture );
	const pixels = out.readUInt32LE( NTX_WIDTH_OFFSET ) * out.readUInt32LE( NTX_HEIGHT_OFFSET );
	const format = out.toString( "latin1", NTX_FORMAT_OFFSET, NTX_FORMAT_OFFSET + 4 );
	if ( format === "DXT3" ) {
		return azureDXT3( out );
	}
	if ( out.length !== NTX_HEADER_BYTES + pixels * BGRA_BYTES ) {
		throw Error( `[enraged-blast] ${name} is neither DXT3 nor one uncompressed level` );
	}
	for ( let at = NTX_HEADER_BYTES; at < out.length; at += BGRA_BYTES ) {
		const [r, g, b] = azure( [ out[at + 2], out[at + 1], out[at] ] );
		out[at] = b;
		out[at + 1] = g;
		out[at + 2] = r;
	}
	return out;
}

/*
================
azureName

The derived name of a texture path, its folders and separators kept.
================
*/
function azureName( texturePath ) {
	return texturePath.replace( /[^\\/]+$/, base => TEXTURE_PREFIX + base );
}

/*
================
enragedBlastProgram

The derived program from its parsed source, and its textures: derived
published name to source published name.
================
*/
export function enragedBlastProgram( source ) {
	const textures = {};
	const rename = ( emitter ) => ({
		...emitter,
		resource: {
			...emitter.resource,
			meshes: emitter.resource.meshes.map( mesh => ({
				...mesh,
				textures: mesh.textures.map( texture => {
					const published = normalizeAssetPath( texture ).replace( /\.ddj$/, NATIVE_IMAGE_SUFFIX );
					textures[azureName( published )] = published;
					return azureName( texture );
				} )
			}) )
		},
		children: emitter.children.map( rename )
	});
	const effect = mapEffectColours( source, azure );
	return { effect: { ...effect, root: rename( effect.root ) }, textures };
}
