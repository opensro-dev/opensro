/*
===========================================================================

ui-assets-corrupt.test.mjs - a texture the decoder refuses never stops the UI

One malformed icon (#5856: the male avatar filter reached one) threw out
of the UI frame and took the whole runtime with it. A refused texture is
now an absent one: an icon falls back to icon_default, and the step
returns normally.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const { createUiAssets } = await import( sourceFileUrl( "src/engine/runtime/ui/resources/resources.ts" ).href );
const { nativeImage } = await import( sourceFileUrl( "src/engine/foundation/assets/native-image-path.ts" ).href );

// An NTX header whose mip count (9) exceeds a 4x4 surface's three levels.
const NTX_MAGIC = 0x3158544e, DXT1 = 0x31545844, BAD_LEVELS = 9;

/*
================
refusedTexture
================
*/
function refusedTexture() {
	const bytes = new Uint8Array( 20 + 8 );
	const header = new DataView( bytes.buffer );
	[ NTX_MAGIC, 4, 4, DXT1, BAD_LEVELS ].forEach( ( value, index ) => header.setUint32( index * 4, value, true ) );
	return bytes.buffer;
}

test("a refused icon texture falls back to the default icon instead of throwing", () => {
	let id = 0;
	const requests = [], jobs = new Map();
	const resources = createUiAssets(
		{
			available: () => 32,
			request( url ) {
				requests.push( url );
				jobs.set( ++id, { kind: "bytes", buffer: refusedTexture() } );
				return id;
			},
			take: i => jobs.get( i ),
			cancel: i => jobs.delete( i )
		},
		() => {},
		"http://localhost"
	);
	const icon = nativeImage( "Media/icon/item/avatar/mall_avatar_m_broken.ddj" );
	assert.doesNotThrow( () => resources.step( [ icon ], 0 ) );
	assert.doesNotThrow( () => resources.step( [ icon ], 1 ) );
	assert.doesNotThrow( () => resources.step( [ icon ], 2 ) );
	assert.ok( requests.some( url => url.includes( "icon_default" ) ), "the default icon is asked for" );
	resources.dispose();
});
