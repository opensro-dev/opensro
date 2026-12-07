/*
===========================================================================

outdoorRegionWorkers.test.mjs - the region pool starts with the first region that generates

A pass that keeps every region must start no worker: a started worker
makes the read scope opaque (graph/reads.mjs), and the outdoor pass memo
(outdoorBuildRun.mjs) then cannot record the pass. Until 2026-12-04 the
pool started before the first region was looked at. With one job the
pool stays null and regions generate in-process.

===========================================================================
*/
import assert from "node:assert/strict";
import { test } from "node:test";

import { trackReads } from "../../build/graph/reads.mjs";
import { lazyRegionWorkers } from "../../build/world/outdoorRegionWorkers.mjs";

// Enough jobs for a pool: the pool's own threshold is two.
const POOL_JOBS = 4;
// One job: the pool stays null.
const ONE_JOB = 1;

test("a pool nobody asks to generate starts no worker, so the pass's scope stays whole", async () => {
	const { opaque } = await trackReads( async () => {
		const workers = lazyRegionWorkers( {}, POOL_JOBS, () => assert.fail( "nothing generates" ) );
		await workers.close();
	}, { complete: true } );
	assert.equal( opaque, undefined );
});

test("with one job a region generates in-process and starts no worker", async () => {
	const generated = [];
	const { result, opaque } = await trackReads( async () => {
		const workers = lazyRegionWorkers( {}, ONE_JOB, sector => {
			generated.push( sector.id );
			return { bytes: Buffer.alloc( 0 ), fields: { id: sector.id } };
		} );
		const bundle = await workers.generate( { id: 7 } );
		await workers.close();
		return bundle;
	}, { complete: true } );
	assert.deepEqual( generated, [ 7 ] );
	assert.deepEqual( result.fields, { id: 7 } );
	assert.equal( opaque, undefined );
});
