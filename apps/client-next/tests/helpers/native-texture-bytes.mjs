/*
===========================================================================

native-texture-bytes.mjs - a native texture container a fixture can serve

The asset build publishes every archive image as an NTX container
(foundation/assets/native-texture.ts). A fixture that serves an archive
image serves this: a valid header and one BGRA level of zeros.

===========================================================================
*/

// The container header: "NTX1", width, height, format code, level count.
const NTX_MAGIC = 0x3158544e;
const NTX_HEADER_BYTES = 20;
const MAGIC_OFFSET = 0;
const WIDTH_OFFSET = 4;
const HEIGHT_OFFSET = 8;
const FORMAT_OFFSET = 12;
const LEVELS_OFFSET = 16;
// D3DFMT_A8R8G8B8: four bytes a texel, stored BGRA.
const D3DFMT_A8R8G8B8 = 21;
const BGRA_BYTES = 4;

/*
================
nativeTextureBytes

A width x height BGRA container with one level, as an ArrayBuffer.
================
*/
export function nativeTextureBytes( width, height ) {
	const bytes = new Uint8Array( NTX_HEADER_BYTES + width * height * BGRA_BYTES );
	const view = new DataView( bytes.buffer );
	view.setUint32( MAGIC_OFFSET, NTX_MAGIC, true );
	view.setUint32( WIDTH_OFFSET, width, true );
	view.setUint32( HEIGHT_OFFSET, height, true );
	view.setUint32( FORMAT_OFFSET, D3DFMT_A8R8G8B8, true );
	view.setUint32( LEVELS_OFFSET, 1, true );
	return bytes.buffer;
}
