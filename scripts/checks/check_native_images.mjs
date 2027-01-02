/*
===========================================================================

check_native_images.mjs - an archive image ships as its NTX container

A client archive's DDJ, DDS, TGA or BMP image is published as the NTX
container (.texture) its one owner makes (textures/gameImages.mjs
gameImageTexture, Python core/native_texture.py write_texture), never as a
PNG decoded from it (#5301, #5302): a PNG of an archive image is a second,
larger copy that the build used to turn back into blocks. Images the build
draws itself (portraits, stitched pages, masks, the water bump, the
character GLBs' embedded images) stay PNG; the modules that decode an
archive image to pixels for that are listed in DECODERS with the reason.

The gate refuses, outside tests:
	a name mapping from an archive image type to .png (".ddj" -> ".png");
	the retired Python PNG writers (write_png, png_bytes);
	a call of gameImagePng / gameImagePngSync outside DECODERS.

It also refuses, in the pipeline and in the client's source, tests and
tools, code that assumes an image's bytes or name are PNG, outside the
files PNG_READERS lists with the reason. The flip to .texture (#5302) broke
on each kind: bytes read as PNG (a "image/png" label, decode "png", the
PNG signature or IHDR offsets, PIL Image.open), a branch on ".png" with no
.texture arm, and a ".png"-sized slice (length - 4) on an image name.

===========================================================================
*/

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const SCAN_ROOT = "scripts";
const SOURCE_SUFFIXES = [ ".mjs", ".py" ];
// Test trees and fixtures may name PNGs freely.
const SKIPPED_FOLDERS = [ "test", "tests", "fixtures", "node_modules", "__pycache__" ];
// This gate names the patterns it refuses.
const SELF = "scripts/checks/check_native_images.mjs";
// An archive image type mapped to a PNG name: .replace( /\.ddj$/i, ".png" ),
// .replace( ".ddj", ".png" ), [:-4] + ".png" after a .ddj test and the like.
const ARCHIVE_TO_PNG = /\.(?:ddj|dds|tga|bmp)\b[^\n]{0,24}["'`]\.png["'`]/i;
const PYTHON_PNG_WRITERS = /\b(?:write_png|png_bytes)\s*\(|import[^\n]*\b(?:write_png|png_bytes)\b/;
const PIXEL_DECODE = /\bgameImagePng(?:Sync)?\s*\(/;
// The modules that decode an archive image to pixels, and why.
const DECODERS = new Map( [
	[ "scripts/build/textures/gameImages.mjs", "the owner: defines the decoders" ],
	[ "scripts/build/world/assets/copyWaterImages.mjs", "the water bump is drawn from the archive image (PNG out)" ],
	[ "scripts/build/shared/nativeCharacterTextures.mjs", "a GLB embeds image/png for non-block textures" ],
	[ "scripts/build/shared/bootImages.mjs", "index.html and loading.css draw the boot art before scripts (PNG out)" ]
] );

// Where code may assume PNG bytes or names: the pipeline and the client.
const ASSUMPTION_ROOTS = [ "scripts", "apps/client-next/src", "apps/client-next/tests", "apps/client-next/tools" ];
const ASSUMPTION_SUFFIXES = [ ".mjs", ".js", ".ts", ".py" ];
// Recorded scenes and captures name what they recorded.
const ASSUMPTION_SKIPPED_FOLDERS = [ "node_modules", "__pycache__", "goldens", "fixtures" ];
// Bytes read as PNG: the MIME label, the loader's decode mode, the PNG
// signature, the IHDR size offsets, PIL's file opener.
const PNG_BYTES = new RegExp( [
	"[\"']image/png[\"']",
	"\\bdecode\\s*(?::|===|!==)\\s*[\"']png[\"']",
	"readUInt32BE\\(\\s*(?:16|20)\\s*\\)",
	"0x89,\\s*0x50,\\s*0x4e,\\s*0x47",
	"\\bIHDR\\b",
	"\\bImage\\.open\\("
].join( "|" ) );
// A branch on the .png extension; refused when the line has no .texture arm.
const PNG_BRANCH = /endsWith\(\s*["']\.png["']\s*\)|\/\\\.png\$\/|\.replace\(\s*["']\.png["']/;
// A slice sized for a four-character extension, on a line about an image name.
const FOUR_CHARACTER_SLICE = /\blength\s*-\s*4\b|slice\(\s*0,\s*-4\s*\)|\[:-4\]/;
const IMAGE_NAME_WORDS = /png|ddj|texture|extension/i;
// The files that read or name real PNGs, and why: images the build or
// the browser draws (portraits, crests, cursors, atlases, masks, the water
// bump, screenshots), GLB-embedded images, and the decoders and tests of
// both formats. A new entry names what its PNG is.
const PNG_READERS = new Map( [
	// Client source.
	[
		"apps/client-next/src/engine/runtime/kali-scene.ts",
		"kali_material.py embeds two Blender-rendered PNGs in black-gull-kali-v3.bin"
	],
	[
		"apps/client-next/src/engine/foundation/ui/pet-skill-icons.ts",
		"the pet-skill atlas is drawn by the build (PNG)"
	],
	[
		"apps/client-next/src/engine/runtime/assets/worker/image-load.ts",
		"decodes build-drawn PNGs"
	],
	[
		"apps/client-next/src/engine/runtime/assets/worker/model-load.ts",
		"an effect reads build-drawn PNGs beside native containers"
	],
	[
		"apps/client-next/src/engine/runtime/assets/worker/model/character/character.ts",
		"a GLB embeds image/png or the native MIME"
	],
	[ "apps/client-next/src/engine/runtime/viewer/viewer.ts", "a screenshot is a PNG" ],
	// Client tests and tools.
	[ "apps/client-next/tests/browser/cursor.test.mjs", "the CSS cursor is a PNG" ],
	[ "apps/client-next/tests/browser/world-cursor.test.mjs", "the CSS cursor is a PNG" ],
	[ "apps/client-next/tests/browser/monster-portrait-publisher.test.mjs", "portraits are drawn by the build (PNG)" ],
	[
		"apps/client-next/tests/browser/native-menu-windows.test.mjs",
		"compares screenshots (PNG); its fetched footer art is open, #5302"
	],
	[ "apps/client-next/tests/browser/native-service-windows.test.mjs", "writes screenshots (PNG)" ],
	[ "apps/client-next/tests/browser/pick-alpha.test.mjs", "reads back a canvas as PNG" ],
	[ "apps/client-next/tests/browser/popup-response.test.mjs", "serves a fixture PNG to the worker" ],
	[ "apps/client-next/tests/browser/stretch-raster.mjs", "decodes fetched frame art as a bitmap: open, #5302" ],
	[ "apps/client-next/tests/helpers/ui-fixture.mjs", "serves build-drawn PNGs beside native containers" ],
	[ "apps/client-next/tests/runtime/application-release.test.mjs", "the release's boot images are PNG" ],
	[ "apps/client-next/tests/runtime/assets.test.mjs", "tests the loader's PNG decode mode" ],
	[
		"apps/client-next/tests/runtime/beta-ui-regressions.test.mjs",
		"its fixture serves build-drawn PNGs beside containers"
	],
	[ "apps/client-next/tests/runtime/character-resources.test.mjs", "GLB fixtures embed image/png" ],
	[ "apps/client-next/tests/runtime/crest-register-box.test.mjs", "crests are PNG" ],
	[ "apps/client-next/tests/runtime/crest-register.test.mjs", "crests are PNG" ],
	[ "apps/client-next/tests/runtime/packs.test.mjs", "pack fixtures carry a PNG member" ],
	[ "apps/client-next/tests/runtime/title-resource-lifetime.test.mjs", "its fixture answers the font atlas as PNG" ],
	[ "apps/client-next/tests/runtime/viewer-startup.test.mjs", "a screenshot is a PNG" ],
	[ "apps/client-next/tests/runtime/world-map-open.test.mjs", "guide masks are drawn by the build (PNG)" ],
	[ "apps/client-next/tests/runtime/world-stream.test.mjs", "tests the loader's PNG decode mode" ],
	[ "apps/client-next/tools/native/compare-system-window.py", "compares screenshots (PNG)" ],
	[ "apps/client-next/tools/perf/bench/crowd-timedemo.mjs", "writes screenshots (PNG)" ],
	[ "apps/client-next/tools/perf/bench/image-parity.mjs", "compares screenshots (PNG)" ],
	[ "apps/client-next/tools/perf/core/crowd-models.mjs", "decodes GLB images and build-drawn PNGs" ],
	[ "apps/client-next/tools/perf/core/scene-evidence.mjs", "reads screenshots (PNG)" ],
	[ "apps/client-next/tools/perf/presentation/harness.mjs", "decodes build-drawn PNGs beside native containers" ],
	[ "apps/client-next/tools/published-assets.mjs", "serves PNG with its MIME" ],
	// Pipeline.
	[ "scripts/build/assetPackPublication.mjs", "checks the font atlas PNG's size" ],
	[ "scripts/build/assetPackMembers.mjs", "the pack MIME table" ],
	[ "scripts/build/catalogue/encode_icons.py", "reads a container or a build-drawn PNG" ],
	[ "scripts/build/catalogue/encode_tiles.py", "reads a container or a build-drawn PNG" ],
	[ "scripts/build/char/buildMonsterPortraitAssets.mjs", "portraits are drawn by the build (PNG)" ],
	[ "scripts/build/char/build_penguin_blizzard_atlas.py", "the penguin atlas is drawn by the build (PNG)" ],
	[ "scripts/build/char/exportGlb.mjs", "a GLB embeds image/png" ],
	[ "scripts/build/char/petLootAtlas.mjs", "the pet loot atlas is drawn by the build (PNG)" ],
	[ "scripts/build/families/looseFamilies.mjs", "pet icons and portraits are drawn by the build (PNG)" ],
	[ "scripts/build/shared/cifResources.mjs", "reads a sprite's size from a container or a port-drawn PNG" ],
	[ "scripts/build/shared/nativeCharacterTextures.mjs", "a GLB embeds image/png for non-block textures" ],
	[ "scripts/build/shared/pet_item_icons.py", "pet item icons are drawn by the port (PNG)" ],
	[ "scripts/build/shared/port_icon_textures.py", "port-drawn icon art is painted as PNG; it ships as .texture" ],
	[ "scripts/build/shared/skillPaneImageReferences.mjs", "slices a .ddj name" ],
	[ "scripts/build/textures/gameImages.mjs", "the owner: writes the PNGs the build draws" ],
	[ "scripts/build/world/assets/water_bump.py", "the water bump is drawn by the build (PNG)" ],
	[ "scripts/core/extract_client_cursors.py", "the CSS cursor is a PNG" ],
	[ "scripts/core/native_texture.py", "the owner: decodes containers through PIL" ],
	[ "scripts/vsro/import_vsro_event_interface.py", "slices a .ddj name" ],
	[ "scripts/vsro/import_vsro_renewal_mall.py", "slices a .ddj name" ],
	// Pipeline tests.
	[ "scripts/test/assets/cifSpriteCatalog.test.mjs", "sprite fixtures are PNG" ],
	[ "scripts/test/assets/jsonAssetCompression.test.mjs", "pack fixtures carry a PNG member" ],
	[ "scripts/test/assets/meshCloth.test.mjs", "GLB fixtures embed image/png" ],
	[ "scripts/test/assets/survivalBuffIcons.test.mjs", "survival icons are drawn by the build (PNG)" ],
	[ "scripts/test/assets/nativeImageAssumptions.test.mjs", "this gate's test names the lines it refuses" ],
	[ "scripts/test/lib/pngRgba.mjs", "the tests' PNG reader" ],
	[ "scripts/test/pipeline/cacheRetention.test.mjs", "cache fixtures name PNG files" ],
	[ "scripts/test/pipeline/characterMultiTexture.test.mjs", "GLB fixtures embed image/png" ],
	[ "scripts/test/pipeline/probeFailureCapture.test.mjs", "probe fixtures are PNG" ],
	[ "scripts/test/pipeline/resourceBuildOrder.test.mjs", "build-order fixtures name PNG files" ],
	[ "scripts/test/python/test_import_v1696_worldmap_guide.py", "guide masks are drawn by the build (PNG)" ],
	[ "scripts/test/python/test_webp_pool.py", "WebP pool fixtures start from PNG" ]
] );

/*
================
sourceFiles

Every scanned source below root, as repository-relative slash paths.
================
*/
function sourceFiles( root ) {
	const out = [];
	for ( const entry of readdirSync( root, { withFileTypes: true } ) ) {
		const file = path.join( root, entry.name );
		if ( entry.isDirectory() && !SKIPPED_FOLDERS.includes( entry.name ) ) out.push( ...sourceFiles( file ) );
		if ( entry.isFile() && SOURCE_SUFFIXES.includes( path.extname( entry.name ) ) ) {
			out.push( file.split( path.sep ).join( "/" ) );
		}
	}
	return out;
}

/*
================
fileProblems

The refused lines of one file, as "file:line: reason".
================
*/
function fileProblems( file ) {
	const problems = [];
	const lines = readFileSync( file, "utf8" ).split( "\n" );
	for ( const [index, line] of lines.entries() ) {
		const at = `${file}:${index + 1}: `;
		if ( ARCHIVE_TO_PNG.test( line ) ) {
			problems.push( at + "maps an archive image to a .png name" );
		}
		if ( file.endsWith( ".py" ) && PYTHON_PNG_WRITERS.test( line ) ) {
			problems.push( at + "uses a retired PNG writer" );
		}
		if ( PIXEL_DECODE.test( line ) && !DECODERS.has( file ) ) {
			problems.push( at + "decodes an archive image to PNG" );
		}
	}
	return problems;
}

/*
================
pngAssumption

The PNG assumption one line makes, or "" for none (see the header).
================
*/
export function pngAssumption( line ) {
	if ( PNG_BYTES.test( line ) ) return "reads image bytes as PNG";
	if ( PNG_BRANCH.test( line ) && !line.includes( ".texture" ) ) return "branches on .png with no .texture arm";
	if ( FOUR_CHARACTER_SLICE.test( line ) && IMAGE_NAME_WORDS.test( line ) ) return "slices an image name as if .png";
	return "";
}

/*
================
assumptionFiles

Every file below root the PNG-assumption scan reads, as slash paths.
================
*/
function assumptionFiles( root ) {
	const out = [];
	for ( const entry of readdirSync( root, { withFileTypes: true } ) ) {
		const file = path.join( root, entry.name );
		if ( entry.isDirectory() && !ASSUMPTION_SKIPPED_FOLDERS.includes( entry.name ) ) {
			out.push( ...assumptionFiles( file ) );
		}
		if ( entry.isFile() && ASSUMPTION_SUFFIXES.includes( path.extname( entry.name ) ) ) {
			out.push( file.split( path.sep ).join( "/" ) );
		}
	}
	return out;
}

/*
================
assumptionProblems

The PNG assumptions of one file not listed in PNG_READERS.
================
*/
function assumptionProblems( file ) {
	if ( file === SELF || PNG_READERS.has( file ) ) return [];
	const problems = [];
	for ( const [index, line] of readFileSync( file, "utf8" ).split( "\n" ).entries() ) {
		const reason = pngAssumption( line );
		if ( reason ) problems.push( `${file}:${index + 1}: ${reason}` );
	}
	return problems;
}

/*
================
main
================
*/
export function main() {
	const files = sourceFiles( SCAN_ROOT ).filter( file =>
		file !== SELF && !/(?:^|\/)test_|_test\.py$|\.test\.mjs$/.test( file )
	);
	const problems = files.flatMap( fileProblems );
	if ( problems.length ) {
		console.error( "native-images: these publish an archive image as PNG; ship its .texture instead." );
		for ( const problem of problems ) console.error( "  " + problem );
		process.exitCode = 1;
	}
	const scanned = ASSUMPTION_ROOTS.flatMap( assumptionFiles );
	const assumptions = scanned.flatMap( assumptionProblems );
	const stale = [ ...PNG_READERS.keys() ].filter( file => !scanned.includes( file ) );
	if ( assumptions.length || stale.length ) {
		console.error(
			"native-images: these assume an image is PNG; archive images are .texture (native-image-path.ts" +
				" isNativeImageUrl, native-texture.ts). A real PNG reader joins PNG_READERS with its reason."
		);
		for ( const problem of assumptions ) console.error( "  " + problem );
		for ( const file of stale ) console.error( `  ${file}: listed in PNG_READERS but gone` );
		process.exitCode = 1;
	}
	if ( process.exitCode ) return;
	console.log(
		`native-images: ${files.length} pipeline sources ship archive images as .texture;` +
			` ${scanned.length} sources assume PNG only where PNG_READERS says why.`
	);
}
