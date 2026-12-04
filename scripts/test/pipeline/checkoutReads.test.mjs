/*
===========================================================================

checkoutReads.test.mjs - a read inside the checkout is recorded by its path from the root

Every release builds from its own freeze checkout. A lane record that
named its reads by absolute path missed once the checkout it was taken in
was removed, though every byte was the same (the 2026-12-04 staging reran
all eight lanes). These tests pin that readDigests records a read inside
the running checkout, and a listing of one, by its path from the checkout
root, that such a record holds against the running checkout, and that a
read outside the checkout and a named read keep their spelling.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CHECKOUT_READ, movedRead, readDigests, recordedEntry } from "../../build/graph/readDigests.mjs";
import { LISTED } from "../../build/graph/reads.mjs";
import { openFileHashCache } from "../../build/shared/fileHashCache.mjs";
import { rebuildRoot } from "../../build/world/paths.mjs";

// This file, a read inside the checkout, by its path from the root.
const SELF = fileURLToPath( import.meta.url );
const SELF_FROM_ROOT = "scripts/test/pipeline/checkoutReads.test.mjs";

/*
================
withHashCache

A file hash cache in a temp folder, and the folder for files outside the
checkout; both go when the test ends.
================
*/
async function withHashCache( t ) {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-checkout-reads-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	return { root, hashCache: await openFileHashCache( path.join( root, "hash-cache.json" ) ) };
}

test("a read inside the checkout is recorded by its path from the checkout root, and holds there", async t => {
	const { hashCache } = await withHashCache( t );
	const listing = LISTED + path.dirname( SELF );
	const recorded = await readDigests( new Set( [ SELF, listing ] ), hashCache );
	assert.deepEqual(
		recorded.map( ( [entry] ) => entry ).sort(),
		[
			`${CHECKOUT_READ}${SELF_FROM_ROOT}`,
			`${LISTED}${CHECKOUT_READ}scripts/test/pipeline`
		].sort()
	);
	assert.equal( await movedRead( recorded, hashCache ), undefined );
	assert.equal( path.join( rebuildRoot, ...SELF_FROM_ROOT.split( "/" ) ), SELF );
});

test("a read outside the checkout and a named read keep their spelling; an edited outside file moves", async t => {
	const { root, hashCache } = await withHashCache( t );
	const outside = path.join( root, "outside.json" );
	await writeFile( outside, "{}" );
	assert.equal( recordedEntry( "setting:flag SRO_PETS" ), "setting:flag SRO_PETS" );
	const recorded = await readDigests( new Set( [ outside ] ), hashCache );
	assert.equal( recorded[0][0], outside );
	await writeFile( outside, '{"moved":true}' );
	assert.equal( await movedRead( recorded, hashCache ), outside );
});
