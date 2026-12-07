/*
===========================================================================

nativeImageAssumptions.test.mjs - the PNG-assumption rule of check:native-images

Each refused line is one the .texture flip (#5302) broke on; each allowed
line is the form its fix took. A pattern that stops matching one of them
lets that bug back in.

===========================================================================
*/

import assert from "node:assert/strict";
import test from "node:test";
import { pngAssumption } from "../../checks/check_native_images.mjs";

// The lines the flip broke on, by bug.
const REFUSED = [
	// The effect loader labelled every fetched image a PNG.
	'raw.push( { bytes: pixels, mime: "image/png" } );',
	// A sprite's size read from the PNG header of a .texture.
	"const size = [ png.readUInt32BE( 16 ), png.readUInt32BE( 20 ) ];",
	// A fixture faked PNG bytes for archive art.
	"Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] ).copy( bytes, 0 );",
	// The catalogue encoder opened a container with PIL.
	"image = Image.open( io.BytesIO( payload ) )",
	// A fixture answered a missing image as absent only for .png.
	'else if ( path.endsWith( ".png" ) ) pending.set( id, { path, absent: true } );',
	// A test sliced a .texture name as if it were .png.
	't.indexOf( ".texture" ) !== t.length - 4'
];
// The forms the fixes took.
const ALLOWED = [
	"raw.push( { bytes: pixels, mime: isNativeImageUrl( path ) ? NATIVE_TEXTURE_MIME : mime } );",
	"const size = [ texture.readUInt32LE( 4 ), texture.readUInt32LE( 8 ) ];",
	'else if ( path.endsWith( ".png" ) || path.endsWith( ".texture" ) ) pending.set( id, { path, absent: true } );',
	't.indexOf( ".texture" ) !== t.length - ".texture".length',
	// A packet length is not an image name.
	"assert.equal( narrow.frames[0].payload.length, p.length - 4 );"
];

test("each line the flip broke on is refused", () => {
	for ( const line of REFUSED ) assert.notEqual( pngAssumption( line ), "", line );
});

test("the fixed forms and unrelated arithmetic pass", () => {
	for ( const line of ALLOWED ) assert.equal( pngAssumption( line ), "", line );
});
