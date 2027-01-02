/*
===========================================================================

received-file.ts - a received file as its value

Each function takes a whole file the caller received and gives up, and
frees it, so a file's bytes do not wait for the collector beside the value
made from them (free-bytes.ts). freeNativeTexture gives the value back too.

===========================================================================
*/

import type { NativeTexture } from "@/engine/contracts/texture";
import { decodeNativeTexture } from "@/engine/foundation/assets/native-texture";
import { freeBytes } from "@/engine/foundation/binary/free-bytes";

/*
================
receivedJson

The value of a UTF-8 JSON file, freed before it is parsed. Throws on
broken UTF-8 or JSON.
================
*/
export function receivedJson( file: ArrayBuffer | Uint8Array ): ReturnType<typeof JSON.parse> {
	const text = new TextDecoder( "utf-8", { fatal: true } ).decode( file );
	freeBytes( file );
	return JSON.parse( text );
}

/*
================
receivedNativeTexture

decodeNativeTexture of a file; its levels are copies.
================
*/
export function receivedNativeTexture( file: ArrayBuffer ): NativeTexture {
	const texture = decodeNativeTexture( new Uint8Array( file ) );
	freeBytes( file );
	return texture;
}

/*
================
freeNativeTexture

Gives back a texture's levels, which its owner alone holds: nobody draws
or uploads from them again.
================
*/
export function freeNativeTexture( texture: NativeTexture ): void {
	for ( const level of texture.levels ) freeBytes( level );
}
