/*
===========================================================================

published-bitmap.mjs - a published image as an ImageBitmap, in the page

Browser tests compare screenshots against the build's own art. An archive
image publishes as the native .texture container (#5302), which
createImageBitmap cannot read, so the page decodes it with the client's
CPU decoder (the path a device without BC takes). Any other URL (a PNG the
build draws, a data: screenshot) decodes as the browser's own image.

A page loads this module with
	const { publishedBitmap } = await import( PUBLISHED_BITMAP_MODULE );
where PUBLISHED_BITMAP_MODULE is the served URL exported below.

===========================================================================
*/

// The URL the dev server serves this module at, for page.evaluate.
export const PUBLISHED_BITMAP_MODULE = "/tests/browser/published-bitmap.mjs";
// The client's owners, as the dev server serves them. Held in constants so
// the Node typecheck does not resolve a page-only URL.
const NATIVE_TEXTURE_MODULE = "/src/engine/foundation/assets/native-texture.ts";
const NATIVE_IMAGE_PATH_MODULE = "/src/engine/foundation/assets/native-image-path.ts";
// The full-size level of a container.
const BASE_LEVEL = 0;

/*
================
publishedBitmap

The image at url as an ImageBitmap, created with options.
================
*/
export async function publishedBitmap( url, options = {} ) {
	const response = await fetch( url );
	if ( !response.ok ) throw Error( "Missing published image " + url );
	const { isNativeImageUrl } = await import( NATIVE_IMAGE_PATH_MODULE );
	if ( !isNativeImageUrl( url ) ) return createImageBitmap( await response.blob(), options );
	const { decodeNativeTexture, decodeNativeTextureLevel } = await import( NATIVE_TEXTURE_MODULE );
	const texture = decodeNativeTexture( new Uint8Array( await response.arrayBuffer() ) );
	const rgba = decodeNativeTextureLevel( texture, BASE_LEVEL );
	const pixels = new Uint8ClampedArray( rgba.buffer, rgba.byteOffset, rgba.byteLength );
	return createImageBitmap( new ImageData( pixels, texture.width, texture.height ), options );
}
