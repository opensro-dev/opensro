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

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertKeptRegionsRegenerate, byteCodeSample } from "../../build/world/buildOutdoorWorldRegionResources.mjs";
import { sha256Hex } from "../../build/shared/hash.mjs";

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
