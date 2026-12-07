/*
===========================================================================

nativeLensResources.mjs - own lens mip generation and atomic publication

Full and standalone world builds share this prerequisite. A process generates
the eight resources once, in a private staging directory, before any sky copy.
The build entry point owns the generated-asset lock. nativeMipGenerator.mjs
picks the generator: the 32-bit D3DX runtime reproduces the original
native-lens-resources.cpp output byte for byte where it can create its
device; elsewhere native_texture_mips.py generates equivalent mips.

===========================================================================
*/
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildGameTree } from "../../lib/gameTree.mjs";
import { untracked } from "../graph/reads.mjs";
import { runMipGenerator, selectMipGenerator } from "./nativeMipGenerator.mjs";

const LENS_COUNT = 8;
// The lenses' archive folder; the generator reads lens1..8.ddj from a copy of it.
const LENS_GAME_FOLDER = "Map/sun";
const NTX_MAGIC = 0x3158544e;
const NTX_HEADER_BYTES = 20;
const D3DFMT_A8R8G8B8 = 21;
const D3DFMT_DXT3 = 0x33545844;
let buildPromise;

/*
================
compileLensResources

The host's mip generator (nativeMipGenerator.mjs) over the eight lenses.
================
*/
async function compileLensResources( sourceRoot, outputRoot ) {
	const kind = await selectMipGenerator();
	await runMipGenerator( kind, { sourceRoot, outputRoot }, "native lens mip generation" );
}

/*
================
validateLensResource

Reject incomplete output before publishing any file.
================
*/
export function validateLensResource( data ) {
	if ( data.length < NTX_HEADER_BYTES || data.readUInt32LE( 0 ) !== NTX_MAGIC ) {
		throw new Error( "Invalid native lens resource header" );
	}
	let width = data.readUInt32LE( 4 );
	let height = data.readUInt32LE( 8 );
	const format = data.readUInt32LE( 12 );
	const levels = data.readUInt32LE( 16 );
	if (
		!width || !height || ![ D3DFMT_A8R8G8B8, D3DFMT_DXT3 ].includes( format ) ||
		levels !== Math.floor( Math.log2( Math.max( width, height ) ) ) + 1
	) {
		throw new Error( "Invalid native lens dimensions, format or mip count" );
	}
	let expectedBytes = NTX_HEADER_BYTES;
	for ( let level = 0; level < levels; level++ ) {
		expectedBytes += format === D3DFMT_DXT3 ?
			Math.ceil( width / 4 ) * Math.ceil( height / 4 ) * 16 :
			width * height * 4;
		width = Math.max( 1, Math.floor( width / 2 ) );
		height = Math.max( 1, Math.floor( height / 2 ) );
	}
	if ( data.length !== expectedBytes ) {
		throw new Error( `Incomplete native lens mip chain: expected ${expectedBytes} bytes, got ${data.length}` );
	}
}

/*
================
generateNativeLensResources

The eight validated containers by name (lens1..lens8), held in memory:
the sky publisher writes the ones it ships. An explicit source folder and
an injected compiler permit isolated tests. The staging folder is this
run's own scratch: reading its output back (and removing it) runs
untracked, because the generator and the archive lenses it read already
decide those bytes - a recorded scratch path keyed the outdoor stores by
where this run happened to stage them (#5569, #5958).
================
*/
export async function generateNativeLensResources( options = {} ) {
	const compile = options.compile ?? compileLensResources;
	const stagingRoot = await mkdtemp( path.join( os.tmpdir(), "sro-lens-out-" ) );
	const sourceRoot = options.sourceRoot ?? await layLensSources();
	try {
		await compile( sourceRoot, stagingRoot );
		return await untracked( async () => {
			const lenses = new Map();
			for ( let index = 1; index <= LENS_COUNT; index++ ) {
				const data = await readFile( path.join( stagingRoot, `lens${index}.texture` ) );
				validateLensResource( data );
				lenses.set( `lens${index}`, data );
			}
			return lenses;
		} );
	} finally {
		await untracked( () => rm( stagingRoot, { recursive: true, force: true } ) );
		if ( !options.sourceRoot ) await untracked( () => rm( sourceRoot, { recursive: true, force: true } ) );
	}
}

/*
================
layLensSources

The lens folder's archive files in a temporary folder for the generator,
which reads a folder; the caller removes it.
================
*/
async function layLensSources() {
	const tree = buildGameTree();
	const folder = await mkdtemp( path.join( os.tmpdir(), "sro-lens-" ) );
	for ( const gamePath of await tree.files( LENS_GAME_FOLDER ) ) {
		await writeFile(
			path.join( folder, gamePath.slice( gamePath.lastIndexOf( "/" ) + 1 ) ),
			await tree.read( gamePath )
		);
	}
	return folder;
}

/*
================
buildNativeLensResources

Concurrent world consumers share one prerequisite.
================
*/
export function buildNativeLensResources() {
	buildPromise ??= generateNativeLensResources().catch( ( error ) => {
		buildPromise = undefined;
		throw error;
	} );
	return buildPromise;
}
