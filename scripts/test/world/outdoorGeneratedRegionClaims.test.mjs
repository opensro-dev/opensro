/*
===========================================================================

outdoorGeneratedRegionClaims.test.mjs - a generated region claims its lightmaps

A region generated on a worker thread publishes its sectors' terrain
lightmaps, but the claims stay in that worker's ledger. The main thread
must claim them, or the claim audit refuses the build with every lightmap
"named by a manifest but produced by no current build step" (3,865 in
the 12-04 variant staging). The test plays the worker's part by writing
the files with no claim, runs the main thread's step, and commits the
owner's record.

===========================================================================
*/
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = await mkdtemp( path.join( os.tmpdir(), "sro-outdoor-claims-" ) );
process.env.SRO_GENERATED_ROOT = root;
const ledger = await import( "../../build/shared/publicationLedger.mjs" );
const { claimGeneratedRegion } = await import( "../../build/world/buildOutdoorWorldRegionResources.mjs" );

// The outdoor pass's publication owner.
const OUTDOOR_OWNER = "outdoor-world";
// A sector lightmap and the bundle naming it, as a worker publishes them.
const LIGHTMAP = "/assets/world/outdoor/terrain-lightmaps/97-168.texture";
const BUNDLE = "/assets/world/outdoor/regions/0x6297.json";

test.after( () => rm( root, { recursive: true, force: true } ) );

/*
================
publicFile

Writes a public file as a worker does: on disk, with no claim on this
thread.
================
*/
async function publicFile( publicPath, bytes ) {
	const file = path.join( root, "client-public", publicPath.slice( 1 ) );
	await mkdir( path.dirname( file ), { recursive: true } );
	await writeFile( file, bytes );
	return file;
}

test("a region generated off this thread claims its bundle and the lightmaps it names", async () => {
	ledger.beginPublication( OUTDOOR_OWNER );
	await publicFile( LIGHTMAP, "lightmap" );
	const bundlePath = await publicFile( BUNDLE, JSON.stringify( { terrainLightmap: LIGHTMAP } ) );
	assert.equal(
		(await ledger.currentClaims()).has( LIGHTMAP.toLowerCase() ),
		false,
		"the worker's publish left no claim on this thread"
	);

	await claimGeneratedRegion( bundlePath, { tiles: [], references: [ LIGHTMAP ] } );
	await ledger.commitPublication();

	const claims = (await ledger.readClaims()).owners.get( OUTDOOR_OWNER );
	assert.ok( claims.has( LIGHTMAP.toLowerCase() ), "the lightmap is claimed by the outdoor owner" );
	assert.ok( claims.has( BUNDLE.toLowerCase() ), "the bundle is claimed by the outdoor owner" );
});
