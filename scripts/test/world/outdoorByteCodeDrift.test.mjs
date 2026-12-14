/*
===========================================================================

outdoorByteCodeDrift.test.mjs - a kept region must be what the code makes

The outdoor builder reuses a region bundle on its record's word that this
code would make the same bytes. The record names a builder hash over a
list of functions people maintain (outdoorRegionLedger.mjs
OUTDOOR_BYTE_CODE); a byte-deciding function left out of that list would
keep every record. assertKeptRegionsRegenerate is what catches it: a
sample of the kept regions is generated again and compared. These tests
pin the sample (even steps through the map, the same for the same set)
and the verdict (silent on a match, a named failure on any difference).
The stop list beside the seeds (OUTDOOR_BYTE_CODE_STOPS, the modules
that decide no byte) is pinned too: real files, none a seed, each with
its reason, and the real reach honours it.

===========================================================================
*/
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import {
	assertKeptRegionsRegenerate,
	byteCodeSample,
	passLines
} from "../../build/world/buildOutdoorWorldRegionResources.mjs";
import { exportsReach } from "../../build/shared/codeStamp.mjs";
import { sha256Hex } from "../../build/shared/hash.mjs";
import { OUTDOOR_BYTE_CODE, OUTDOOR_BYTE_CODE_STOPS } from "../../build/world/outdoorRegionLedger.mjs";
import { rebuildRoot } from "../../build/world/paths.mjs";

// A map wider than the sample: SECTOR_ROWS rows of SECTOR_COLUMNS sectors.
const SECTOR_ROWS = 5;
const SECTOR_COLUMNS = 8;
const SAMPLE_SIZE = 8;
const CHECK_JOBS = 2;

/*
================
sectorGrid

Sectors in map order, ids as the builder writes them.
================
*/
function sectorGrid() {
	const sectors = [];
	for ( let sectorY = 0; sectorY < SECTOR_ROWS; sectorY += 1 ) {
		for ( let sectorX = 0; sectorX < SECTOR_COLUMNS; sectorX += 1 ) {
			sectors.push( { id: `0x${(sectorY << 8 | sectorX).toString( 16 ).padStart( 4, "0" )}`, sectorX, sectorY } );
		}
	}
	return sectors;
}

/*
================
bundleBytes

A stand-in for a region's published bytes: a function of the sector and
the context, as the real generator's are.
================
*/
function bundleBytes( sector, context ) {
	return Buffer.from( `${sector.id}:${context.revision}`, "utf8" );
}

/*
================
recordsBuiltAt

getRecord for a world whose every bundle was built under one revision.
================
*/
function recordsBuiltAt( revision ) {
	return ( regionId ) => ({ outputSha256: sha256Hex( bundleBytes( { id: regionId }, { revision } ) ) });
}

test("the sample spans the map at even steps and does not depend on the order regions were kept in", () => {
	const sectors = sectorGrid();
	const sample = byteCodeSample( sectors, SAMPLE_SIZE );
	assert.equal( sample.length, SAMPLE_SIZE );
	const step = sectors.length / SAMPLE_SIZE;
	assert.deepEqual(
		sample.map( ( sector ) => sector.id ),
		sectors.filter( ( _, index ) => index % step === 0 ).map( ( s ) => s.id )
	);
	assert.deepEqual( byteCodeSample( [ ...sectors ].reverse(), SAMPLE_SIZE ), sample );
	// Fewer kept regions than the sample: all of them.
	assert.deepEqual( byteCodeSample( sectors.slice( 0, 3 ), SAMPLE_SIZE ), sectors.slice( 0, 3 ) );
	assert.deepEqual( byteCodeSample( [], SAMPLE_SIZE ), [] );
});

test("kept regions that regenerate to their records pass in silence", async () => {
	const generated = [];
	await assertKeptRegionsRegenerate( byteCodeSample( sectorGrid(), SAMPLE_SIZE ), {
		context: { revision: 1 },
		getRecord: recordsBuiltAt( 1 ),
		jobs: CHECK_JOBS,
		generate: async ( sector, context ) => {
			generated.push( sector.id );
			return { bytes: bundleBytes( sector, context ) };
		}
	} );
	assert.equal( generated.length, SAMPLE_SIZE );
});

test("a kept region the code no longer makes fails the build, naming the region and the seed list", async () => {
	// The records were made at revision 1; something outside the byte code
	// now feeds the generator revision 2, and the builder hash did not move.
	await assert.rejects(
		assertKeptRegionsRegenerate( byteCodeSample( sectorGrid(), SAMPLE_SIZE ), {
			context: { revision: 2 },
			getRecord: recordsBuiltAt( 1 ),
			jobs: CHECK_JOBS,
			generate: async ( sector, context ) => ({ bytes: bundleBytes( sector, context ) })
		} ),
		/outdoor 0x[0-9a-f]{4}: its kept bundle is not what this code generates.*OUTDOOR_BYTE_CODE/s
	);
});

test("a kept region with no record fails too", async () => {
	await assert.rejects(
		assertKeptRegionsRegenerate( sectorGrid().slice( 0, 1 ), {
			context: { revision: 1 },
			getRecord: () => undefined,
			jobs: CHECK_JOBS,
			generate: async ( sector, context ) => ({ bytes: bundleBytes( sector, context ) })
		} ),
		/kept bundle is not what this code generates/
	);
});

test("the pass ends by saying why it generated regions and what each phase cost", () => {
	// 2026-12-03: 3,865 regions rebuilt and the log held no reason; the
	// builder hash had moved in a change that altered no output.
	const lines = passLines(
		[
			{ reason: "builder 4af6f52146 is now 2a6c68ed85", count: 3865, example: "0x424c" },
			{ reason: "its map files changed", count: 2, example: "0x6a48" }
		],
		{ "shared stores": 12.34, regions: 380.06 }
	);
	assert.deepEqual( lines, [
		"generated because: builder 4af6f52146 is now 2a6c68ed85 (3865, first 0x424c); " +
		"its map files changed (2, first 0x6a48)",
		"phases: shared stores 12.3 s, regions 380.1 s"
	] );
	assert.deepEqual(
		passLines( [], { regions: 1 } ),
		[ "phases: regions 1.0 s" ],
		"nothing generated, nothing to explain"
	);
});

test("the byte-code stop list names real modules that decide no byte, and the reach honours it", async () => {
	const world = path.join( rebuildRoot, "scripts", "build", "world" );
	const seedFiles = new Set( OUTDOOR_BYTE_CODE.map( ( { file } ) => path.resolve( world, file ) ) );
	const named = new Set();
	for ( const { file, reason } of OUTDOOR_BYTE_CODE_STOPS ) {
		const absolute = path.join( rebuildRoot, file );
		assert.ok( existsSync( absolute ), `${file} exists` );
		assert.ok( reason.trim().length > 0, `${file} states why it decides no byte` );
		assert.ok( !seedFiles.has( absolute ), `${file} is not also a byte-code seed` );
		assert.ok( !named.has( absolute ), `${file} is named once` );
		named.add( absolute );
	}
	const seeds = OUTDOOR_BYTE_CODE.map( ( { file, names } ) => ({ file: path.join( world, file ), names }) );
	const reached = new Set(
		(await exportsReach( seeds, rebuildRoot, [ ...named ] )).map( ( file ) => path.resolve( file ) )
	);
	for ( const stop of named ) {
		assert.ok( !reached.has( stop ), `${path.relative( rebuildRoot, stop )} is stopped` );
	}
	// A new settings consumer must key its answer before it can share
	// this stop. These two uses choose the mip policy and filter the
	// settings document out of the tracked reads, respectively.
	const consumers = [ ...reached ].filter( file => file.endsWith( ".mjs" ) ).flatMap( file => {
		const source = readFileSync( file, "utf8" );
		const imports = source.match( /import[^;]*?["'][^"']*\/buildSettings\.mjs["']/g ) ?? [];
		return imports.map( line => [ path.basename( file ), line.split( " from " )[0] ] );
	} );
	assert.deepEqual( consumers.sort(), [
		[ "nativeMipGenerator.mjs", "import { switchOn }" ],
		[ "outdoorSharedStores.mjs", "import { isSettingsDocument }" ]
	] );
	for ( const name of [ "build-settings.json", "build_env.py", "settingsResolution.mjs" ] ) {
		assert.ok( ![ ...reached ].some( file => path.basename( file ) === name ), name );
	}
	// The reach still holds the byte code, including the two asset modules
	// whose launcher plumbing once moved the hash (#5204 item 5).
	for (
		const name of [
			"buildOutdoorWorldRegionResources.mjs",
			"blockTextures.mjs",
			"copyWaterImages.mjs",
			"nativeMipGenerator.mjs",
			"native_texture_mips.py",
			"buildSettings.mjs"
		]
	) {
		assert.ok( [ ...reached ].some( ( file ) => file.endsWith( name ) ), `${name} stays in the reach` );
	}
});
