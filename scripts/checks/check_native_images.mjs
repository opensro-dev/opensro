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
// The modules that name a port-drawn image after its archive source, and why.
const DRAWN_NAMES = new Map( [
	[ "scripts/build/shared/petItemIcons.mjs", "pet item icons are drawn by the port, named after the DDJ slot" ]
] );
// The modules that decode an archive image to pixels, and why.
const DECODERS = new Map( [
	[ "scripts/build/textures/gameImages.mjs", "the owner: defines the decoders" ],
	[ "scripts/build/world/assets/copyWaterImages.mjs", "the water bump is drawn from the archive image (PNG out)" ],
	[ "scripts/build/shared/nativeCharacterTextures.mjs", "a GLB embeds image/png for non-block textures" ],
	[ "scripts/build/shared/bootImages.mjs", "index.html and loading.css draw the boot art before scripts (PNG out)" ]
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
		if ( ARCHIVE_TO_PNG.test( line ) && !DRAWN_NAMES.has( file ) ) {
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
		return;
	}
	console.log( `native-images: ${files.length} pipeline sources ship archive images as .texture.` );
}
