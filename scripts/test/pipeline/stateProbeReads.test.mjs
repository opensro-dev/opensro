/*
===========================================================================

stateProbeReads.test.mjs - asking whether a build-state file exists is no read

lib/stateLayout.mjs statePath probes an entry's role folder and its old
flat place to say where it lives. Inside a complete read scope (build/
graph/reads.mjs) those probes made three state caches inputs of the
outdoor lane, which then reran its 105 s pass whenever one was saved
(ops #625). A probe of a .state path is left out; reading a state file's
bytes, and probing anywhere else, are still recorded.

===========================================================================
*/
import assert from "node:assert/strict";
import fs from "node:fs";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { trackReads } from "../../build/graph/reads.mjs";
import { statePath } from "../../lib/stateLayout.mjs";

test("a probe of a build-state file is no read; its bytes and other probes are", async ( t ) => {
	const root = await mkdtemp( path.join( os.tmpdir(), "sro-state-probe-" ) );
	t.after( () => rm( root, { recursive: true, force: true } ) );
	const stateRoot = path.join( root, ".state" );
	const cache = path.join( stateRoot, "cache", "named-paths-hash-cache.json" );
	const input = path.join( root, "extracted", "table.txt" );
	for ( const file of [ cache, input ] ) {
		await mkdir( path.dirname( file ), { recursive: true } );
		await writeFile( file, "x" );
	}

	const probes = await trackReads( async () => {
		assert.equal( statePath( stateRoot, "named-paths-hash-cache.json" ), cache );
		fs.existsSync( cache );
		await access( cache );
	}, { complete: true } );
	assert.deepEqual( [ ...probes.reads ], [], "where state lives is no input" );

	const reads = await trackReads( async () => {
		fs.readFileSync( cache );
		fs.existsSync( input );
	}, { complete: true } );
	assert.deepEqual( [ ...reads.reads ].sort(), [ cache, input ].sort() );
});
