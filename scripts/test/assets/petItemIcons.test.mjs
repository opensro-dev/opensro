/*
===========================================================================

petItemIcons.test.mjs - every pet slot/degree exports distinct native-size art

===========================================================================
*/
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { runPython } from "../../build/shared/pythonRun.mjs";
import { decodePngRgba } from "../lib/pngRgba.mjs";

test("all 30 pet icons are distinct 32x32 RGBA images with visible object detail", async () => {
	const script = fileURLToPath( new URL( "../../build/shared/pet_item_icons.py", import.meta.url ) );
	const { stdout } = await runPython( [ script ], { task: "Pet icon asset test" } );
	const icons = JSON.parse( stdout );
	assert.equal( icons.length, 30 );
	const hashes = new Set();
	for ( const icon of icons ) {
		const bytes = Buffer.from( icon.rgba, "base64" );
		const rgba = bytes;
		assert.equal( bytes.length, 32 * 32 * 4 );
		assert.ok( rgba.some( ( value, index ) => index % 4 !== 3 && value > 100 ), "not a blank background" );
		hashes.add( createHash( "sha256" ).update( bytes ).digest( "hex" ) );
	}
	assert.equal( hashes.size, 30, "every slot and degree has different artwork" );
});

test("pet gear icons publish as .texture under the name the item icon column asks for", async () => {
	const { PORT_ITEMS } = await import( "../../build/shared/portItemRows.mjs" );
	const { toPublicImagePath } = await import( "../../build/shared/assetPaths.mjs" );
	const { bgraOf } = await import( "../../build/textures/gameImages.mjs" );
	const { ntxContainer } = await import( "../../build/textures/textureContainers.mjs" );
	const { D3DFMT_A8R8G8B8 } = await import( "../../build/textures/nativeTextureSource.mjs" );
	const { decodeNativeTexture } = await import(
		"../../../apps/client-next/src/engine/foundation/assets/native-texture.ts"
	);
	for ( const item of PORT_ITEMS.filter( row => row.seal === 0 ) ) {
		const publicPath = toPublicImagePath( "Media_extracted", `icon\\${item.icon}` );
		assert.match( publicPath, /\/icon\/item\/pet\/(collar|harness|charm)_\d\d\.texture$/ );
	}
	const pixel = Buffer.from( [ 10, 20, 30, 255 ] );
	const level = bgraOf( Buffer.concat( Array( 32 * 32 ).fill( pixel ) ) );
	const texture = decodeNativeTexture( ntxContainer( 32, 32, D3DFMT_A8R8G8B8, [ level ] ) );
	assert.equal( texture.width, 32 );
	assert.equal( texture.height, 32 );
});

test("all source pet skill and gear atlases are compact native-cell sheets", async () => {
	const { readFile } = await import( "node:fs/promises" );
	for ( const name of [ "pet-skills.png", "pet-skills-1.png", "pet-skills-2.png" ] ) {
		const bytes = await readFile( new URL( `../../../docs/pet-expansion/assets/${name}`, import.meta.url ) );
		const { width, height } = decodePngRgba( bytes );
		assert.equal( width, 160 );
		assert.equal( height, 128 );
		assert.ok( bytes.length < 100_000, `${name} should be a compact 160x128 sheet` );
	}
	for ( const name of [ "pet-gear-collar.png", "pet-gear-harness.png", "pet-gear-charm.png" ] ) {
		const bytes = await readFile( new URL( `../../../docs/pet-expansion/assets/${name}`, import.meta.url ) );
		const { width, height } = decodePngRgba( bytes );
		assert.equal( width, 96 );
		assert.equal( height, 96 );
		assert.ok( bytes.length < 50_000, `${name} should be a compact 96x96 sheet` );
	}
});
