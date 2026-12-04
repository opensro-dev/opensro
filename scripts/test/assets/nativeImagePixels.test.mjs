/*
===========================================================================

nativeImagePixels.test.mjs - every archive DDJ decodes to its PNG pixels

The done-when of #5301: the NTX the build publishes for each of the
client's DDJ images, decoded with the client's own decoder
(apps/client-next's native-texture.ts), is bit-exact against the pixels
the retired PNG lane wrote for the same image. The lane's decode
survives as core/native_texture.py's decoded_image, and the reference
child (scripts/test/python/image_pixel_reference.py) hashes its pixels
for the whole corpus in one run. Both sides read through their game
trees; the DDJ byte hash must agree before pixels are compared, so a
tree disagreement fails by name instead of comparing different images.

The corpus is retail data: with no client archives configured the
test skips itself, having nothing to prove.

===========================================================================
*/
import "../../../apps/client-next/tests/helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { GAME_ARCHIVES, buildGameTree } from "../../lib/gameTree.mjs";
import { gameImageTexture } from "../../build/textures/gameImages.mjs";

const { decodeNativeTexture, decodeNativeTextureLevel } = await import(
	pathToFileURL( path.resolve( "apps/client-next/src/engine/foundation/assets/native-texture.ts" ) ).href
);
// The Python twin of the reference decode, spawned once per sweep.
const REFERENCE_SCRIPT = path.resolve( "scripts/test/python/image_pixel_reference.py" );
// A corpus that enumerated only a handful of images proves nothing.
const MIN_CORPUS = 1000;
// How many mismatches the failure names before it counts the rest.
const REPORTED_MISMATCHES = 10;
// The whole sweep (both decoders, ~18k images) took about 4 minutes on
// the workstation that measured it; the bound is headroom, not a target.
const SWEEP_TIMEOUT_MS = 900_000;

/*
================
sha256Hex

The hash a corpus row is compared by.
================
*/
function sha256Hex( bytes ) {
	return createHash( "sha256" ).update( bytes ).digest( "hex" );
}

/*
================
corpusPaths

Every DDJ the game tree holds, archive by archive in the tree's own
(archive, folded path) order: the set the publishers read.
================
*/
function corpusPaths( tree ) {
	return GAME_ARCHIVES.flatMap( archive =>
		tree.files( archive ).filter( name => name.toLowerCase().endsWith( ".ddj" ) )
	);
}

/*
================
runChild

One interpreter's run of the reference child, as its outcome: whether
it launched at all, its exit code, and the tail of its stderr.
================
*/
function runChild( command, args ) {
	return new Promise( resolve => {
		const child = spawn( command, args, { stdio: [ "ignore", "ignore", "pipe" ] } );
		let heard = "";
		child.stderr.on( "data", chunk => {
			heard = (heard + chunk).slice( -2000 );
		} );
		child.on( "error", () => resolve( { launched: false, code: null, heard } ) );
		child.on( "close", code => resolve( { launched: true, code, heard } ) );
	} );
}

/*
================
runReference

The reference child's run over the corpus: py -3 first, plain python
second, the fallback only when the first interpreter never launches
(pythonRun.mjs's rule). Resolves once the output file is written.
================
*/
async function runReference( pathsFile, outFile ) {
	let outcome = await runChild( "py", [ "-3", REFERENCE_SCRIPT, pathsFile, outFile ] );
	if ( !outcome.launched ) outcome = await runChild( "python", [ REFERENCE_SCRIPT, pathsFile, outFile ] );
	if ( !outcome.launched ) throw new Error( "the reference child never launched (py -3, then python)" );
	if ( outcome.code !== 0 ) throw new Error( `the reference child exited ${outcome.code}: ${outcome.heard}` );
}

/*
================
referenceRows

The reference output as game path -> its line's fields.
================
*/
function referenceRows( outFile ) {
	const rows = new Map();
	for ( const line of readFileSync( outFile, "utf8" ).split( "\n" ) ) {
		if ( !line ) continue;
		const [gamePath, ...fields] = line.replace( /\r$/, "" ).split( "\t" );
		rows.set( gamePath, fields );
	}
	return rows;
}

/*
================
problemOf

Why one image fails the proof, or null: the reference could not read
it, the trees read different bytes, or the published NTX's client
decode is not the PNG lane's pixels. The NTX format is tallied either
way.
================
*/
function problemOf( tree, gamePath, fields, formats ) {
	let native;
	try {
		native = decodeNativeTexture( new Uint8Array( gameImageTexture( gamePath, tree ) ) );
	} catch ( error ) {
		return `the published NTX refuses it: ${error.message}`;
	}
	formats[native.format] = (formats[native.format] ?? 0) + 1;
	if ( !fields ) return "the reference child never reported it";
	if ( fields[0] === "ERROR" ) return `the reference decode refuses it: ${fields[1]}`;
	const [byteHash, pixelHash, extent] = fields;
	if ( sha256Hex( tree.read( gamePath ) ) !== byteHash ) return "the two game trees read different bytes";
	if ( `${native.width}x${native.height}` !== extent ) {
		return `extent ${native.width}x${native.height}, reference ${extent}`;
	}
	if ( sha256Hex( decodeNativeTextureLevel( native, 0 ) ) !== pixelHash ) return "pixels differ from the PNG lane's";
	return null;
}

test(
	"every archive DDJ's published NTX decodes to the PNG lane's pixels",
	{ timeout: SWEEP_TIMEOUT_MS },
	async ( t ) => {
		const tree = buildGameTree();
		const archiveRoot = tree.roots().archiveRoot;
		if ( !archiveRoot || !existsSync( path.join( archiveRoot, "Media.pk2" ) ) ) {
			tree.close();
			t.skip( "no client archives configured: the DDJ corpus is retail data" );
			return;
		}
		const scratch = mkdtempSync( path.join( tmpdir(), "native-image-pixels-" ) );
		try {
			const paths = corpusPaths( tree );
			assert.ok( paths.length >= MIN_CORPUS, `corpus enumerated ${paths.length} DDJ images, expected thousands` );
			const pathsFile = path.join( scratch, "paths.txt" );
			const outFile = path.join( scratch, "reference.tsv" );
			writeFileSync( pathsFile, paths.join( "\n" ) + "\n" );
			await runReference( pathsFile, outFile );
			const rows = referenceRows( outFile );
			const formats = {};
			const problems = [];
			for ( const gamePath of paths ) {
				const problem = problemOf( tree, gamePath, rows.get( gamePath ), formats );
				if ( problem ) problems.push( `${gamePath}: ${problem}` );
			}
			t.diagnostic( `${paths.length} DDJ images by NTX format: ${JSON.stringify( formats )}` );
			assert.equal(
				problems.length,
				0,
				`${problems.length} of ${paths.length} images fail the pixel proof:\n${
					problems.slice( 0, REPORTED_MISMATCHES ).join( "\n" )
				}`
			);
		} finally {
			rmSync( scratch, { recursive: true, force: true } );
			tree.close();
		}
	}
);
